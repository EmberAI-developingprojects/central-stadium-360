import { randomUUID } from "node:crypto";
import type pg from "pg";
import type {
  AdminRink,
  AdminRinkExport,
  AdminRinkExportRow,
  AdminRinkInput,
  AdminRinkLive,
  AdminRinkRefund,
  AdminRinkSession,
  PaymentMethod,
  RinkBoard,
  RinkPayKind,
  RinkCashierLive,
  RinkOvertimeInvoice,
  RinkRefundBlock,
  RinkRefundTicket,
  RinkScanResult,
  RinkScanVerdict,
  RinkTicketView,
  VenueTicketStatus,
} from "@cs360/shared";
import { RINK_PACKAGE } from "@cs360/shared";
import { getDb, type Db } from "./db";
import {
  cancelInvoice,
  checkInvoicePayment,
  createInvoice,
  isPaid,
  isQPayConfigured,
} from "./qpay";
import { getCallbackSecret, signTicket } from "./qpay-signature";
import { sendSms } from "./sms";
import type { VenueResult } from "./venue";

// A ticket is scanned on the way in and on the way out. A second scan this
// soon after the first is the same buyer being scanned twice, not a return.
export const RINK_MIN_SESSION_SECONDS = 120;
export const RINK_REMIND_BEFORE_MINUTES = 10;
export const RINK_WARNING_MINUTES = 5;
const UB = "Asia/Ulaanbaatar";

type Queryable = {
  query<R extends pg.QueryResultRow = any>(sql: string, params?: unknown[]): Promise<pg.QueryResult<R>>;
};

type TicketRow = {
  id: string;
  code: string;
  status: VenueTicketStatus;
  zone_id: string;
  day_no: number | null;
  payment_method: PaymentMethod | null;
  pay_kind: RinkPayKind | null;
  cash_amount: number;
  started_at: string | null;
  ends_at: string | null;
  ended_at: string | null;
  sled_minutes: number | null;
  sled_ends_at: string | null;
  sled_returned_at: string | null;
  overtime_minutes: number | null;
  overtime_amount: number | null;
  overtime_paid_via: "qpay" | "cash" | "card" | null;
  overtime_paid_at: string | null;
  overtime_invoice_id: string | null;
  overtime_qr_text: string | null;
  buyer_phone: string | null;
  paid_at: string | null;
  kind: string;
  title: string;
  duration_minutes: number | null;
  overtime_per_minute: number | null;
  size: string;
  bought_today: boolean;
  since_start_s: number | null;
  started_by_name: string | null;
  ended_by_name: string | null;
  settled_by_name: string | null;
  order_id: string;
  channel: "kiosk" | "cashier";
  price: number;
  refunded_at: string | null;
  refund_amount: number;
  refund_cash: number;
  refunded_by_name: string | null;
  db_now: string;
};

/** How staff are named in the admin: their name, else how they sign in. */
export const staffNameSql = (alias: string) =>
  `coalesce(nullif(trim(${alias}.full_name), ''), nullif(${alias}.phone, ''), ${alias}.email)`;

/**
 * How the admin sees a sale's payment: a card at the Касс is its POS terminal,
 * kept apart from the kiosk's card reader.
 */
const PAY_KIND_SQL = (o: string) =>
  `CASE WHEN ${o}.channel = 'cashier' AND ${o}.payment_method = 'card' THEN 'pos' ELSE ${o}.payment_method END`;

/**
 * What one ticket cost: its order line, matched by size, package and hours (a
 * kiosk cart can hold one size for different hours, and as a package), else by size.
 */
const TICKET_PRICE_SQL = `coalesce(
  (SELECT (it->>'unit_price')::int FROM jsonb_array_elements(o.items) it
    WHERE it->>'zone_id' = t.zone_id::text
    ORDER BY ((it->>'sled_hours' IS NOT NULL) = (t.sled_minutes IS NOT NULL)) DESC,
             ((it->>'hours')::int * 60 = t.duration_minutes) DESC NULLS LAST LIMIT 1),
  (o.total / greatest(1, (SELECT count(*) FROM public.venue_tickets x WHERE x.order_id = o.id)))::int)`;

const TICKET_SQL = `
  SELECT t.id, t.code, t.status, t.zone_id, t.day_no, o.payment_method, ${PAY_KIND_SQL("o")} AS pay_kind, o.cash_amount, t.started_at, t.ends_at, t.ended_at,
         t.sled_minutes, t.sled_ends_at, t.sled_returned_at,
         t.overtime_minutes, t.overtime_amount, t.overtime_paid_via, t.overtime_paid_at,
         t.overtime_invoice_id, t.overtime_qr_text,
         o.buyer_phone, o.paid_at,
         e.kind, e.title, coalesce(t.duration_minutes, e.rink_duration_minutes) AS duration_minutes,
         e.rink_overtime_per_minute AS overtime_per_minute,
         z.name_mn AS size,
         coalesce((o.paid_at AT TIME ZONE '${UB}')::date = (now() AT TIME ZONE '${UB}')::date, false) AS bought_today,
         extract(epoch FROM now() - t.started_at)::float8 AS since_start_s,
         ${staffNameSql("us")} AS started_by_name,
         ${staffNameSql("ue")} AS ended_by_name,
         ${staffNameSql("up")} AS settled_by_name,
         o.id AS order_id, o.channel, ${TICKET_PRICE_SQL} AS price,
         t.refunded_at, t.refund_amount, t.refund_cash, ${staffNameSql("ur")} AS refunded_by_name,
         now() AS db_now
    FROM public.venue_tickets t
    JOIN public.venue_orders o ON o.id = t.order_id
    JOIN public.events e ON e.id = o.event_id
    JOIN public.zones z ON z.id = t.zone_id
    LEFT JOIN public.users us ON us.id = t.started_by
    LEFT JOIN public.users ue ON ue.id = t.ended_by
    LEFT JOIN public.users up ON up.id = t.overtime_settled_by
    LEFT JOIN public.users ur ON ur.id = t.refunded_by`;

function iso(v: string | Date | null): string | null {
  if (v == null) return null;
  return (v instanceof Date ? v : new Date(v)).toISOString();
}

/** Whole minutes from `now` to `endsAt`; negative (rounded away from zero) once past. */
export function remainingMinutes(endsAt: string | Date, now: string | Date): number {
  const diff = new Date(endsAt).getTime() - new Date(now).getTime();
  return diff >= 0 ? Math.ceil(diff / 60_000) : -Math.ceil(-diff / 60_000);
}

/** Mongolian mobile as 8 digits, or null. Accepts +976 / spaces / dashes. */
export function normalizeRinkPhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let d = raw.replace(/\D+/g, "");
  if (d.length === 11 && d.startsWith("976")) d = d.slice(3);
  return /^[6-9]\d{7}$/.test(d) ? d : null;
}

/** 99112234 → "99***234": enough for a skater to spot their own number. */
export function maskPhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const d = raw.replace(/\D+/g, "").replace(/^976(?=\d{8}$)/, "");
  if (d.length === 8) return `${d.slice(0, 2)}***${d.slice(5)}`;
  if (d.length < 6) return "*".repeat(d.length);
  return `${d.slice(0, 2)}${"*".repeat(d.length - 6)}${d.slice(-4)}`;
}

/** 7 → "007": the day's ticket number as printed and shown on the board. */
export function dayNumberLabel(n: number | null | undefined): string | null {
  if (n == null || !Number.isInteger(n) || n < 1) return null;
  return String(n).padStart(3, "0");
}

/** The rink's set time when an event has none: one hour. */
const RINK_DEFAULT_MINUTES = 60;

export interface StartedRinkTicket {
  day_no: number;
  /** Null for a package: its time has not started. */
  ends_at: string | null;
}

/**
 * A paid rink order: each ticket gets the day's next number (1, 2, 3… from
 * the start of each Ulaanbaatar day; the kiosk and the cashier share the one
 * counter, so two skaters never get the same number) and its clock starts
 * now. Hours bought at the cashier set the time; the kiosk sells the rink's
 * set time. Not a rink order: nothing happens. Runs again harmlessly.
 * Cashier sales also get an SMS with the number and the end time.
 * A package only gets its number here: each half starts when it is scanned.
 */
export async function activateRinkOrder(orderId: string): Promise<Map<string, StartedRinkTicket>> {
  const d = db();
  const out = new Map<string, StartedRinkTicket>();
  if (!d) return out;
  const sms = await d.transaction(async (c) => {
    const { rows } = await c.query<{
      id: string;
      code: string;
      day_no: number | null;
      status: VenueTicketStatus;
      ends_at: string | null;
      sled_minutes: number | null;
      minutes: number;
      sold_by: string | null;
      channel: string;
      buyer_phone: string | null;
    }>(
      `SELECT t.id, t.code, t.day_no, t.status, t.ends_at, t.sled_minutes, o.sold_by, o.channel, o.buyer_phone,
              coalesce(
                t.duration_minutes,
                (SELECT (it->>'hours')::int * 60 FROM jsonb_array_elements(o.items) it
                  WHERE it->>'zone_id' = t.zone_id::text AND it ? 'hours' LIMIT 1),
                nullif(e.rink_duration_minutes, 0),
                ${RINK_DEFAULT_MINUTES}) AS minutes
         FROM public.venue_tickets t
         JOIN public.venue_orders o ON o.id = t.order_id
         JOIN public.events e ON e.id = o.event_id
        WHERE t.order_id = $1 AND e.kind = 'rink'
        ORDER BY t.created_at, t.code
        FOR UPDATE OF t`,
      [orderId],
    );
    const fresh = rows.filter((r) => r.day_no == null);
    let next = 0;
    if (fresh.length > 0) {
      const { rows: counter } = await c.query<{ last: number }>(
        `INSERT INTO public.rink_day_counters (day, last)
         VALUES ((now() AT TIME ZONE '${UB}')::date, $1)
         ON CONFLICT (day) DO UPDATE SET last = public.rink_day_counters.last + excluded.last
         RETURNING last`,
        [fresh.length],
      );
      next = counter[0].last - fresh.length + 1;
    }
    const started: { phone: string; day_no: number; ends_at: string | null; sled: boolean }[] = [];
    for (const r of rows) {
      const dayNo = r.day_no ?? next++;
      const { rows: upd } = await c.query<{ ends_at: string | null; status: VenueTicketStatus }>(
        `UPDATE public.venue_tickets
            SET day_no = $2,
                duration_minutes = coalesce(duration_minutes, $3),
                status = CASE WHEN status = 'valid' AND sled_minutes IS NULL THEN 'active' ELSE status END,
                started_at = CASE WHEN status = 'valid' AND sled_minutes IS NULL THEN now() ELSE started_at END,
                ends_at = CASE WHEN status = 'valid' AND sled_minutes IS NULL THEN now() + make_interval(mins => $3) ELSE ends_at END,
                started_by = CASE WHEN status = 'valid' AND sled_minutes IS NULL THEN $4 ELSE started_by END
          WHERE id = $1
        RETURNING ends_at, status`,
        [r.id, dayNo, r.minutes, r.sold_by],
      );
      const endsAt = iso(upd[0]?.ends_at ?? r.ends_at);
      if (endsAt || r.sled_minutes != null) out.set(r.code, { day_no: dayNo, ends_at: endsAt });
      const sled = r.sled_minutes != null;
      // A package stays 'valid', so its first run is told by the missing number.
      const first = r.status === "valid" && (!sled || r.day_no == null);
      if (first && r.channel === "cashier" && r.buyer_phone && (sled || endsAt)) {
        started.push({ phone: r.buyer_phone, day_no: dayNo, ends_at: endsAt, sled });
      }
    }
    return started;
  });
  // Outside the transaction: a slow SMS gateway must not hold the rows.
  // Several pairs on one phone: one SMS with every number.
  const byPhone = new Map<string, { phone: string; day_nos: number[]; ends_at: string | null; sled: boolean }>();
  for (const s of sms) {
    const g = byPhone.get(s.phone);
    if (g) g.day_nos.push(s.day_no);
    else byPhone.set(s.phone, { phone: s.phone, day_nos: [s.day_no], ends_at: s.ends_at, sled: s.sled });
  }
  for (const s of byPhone.values()) {
    try {
      const res = await sendSms({ phone: s.phone, text: s.sled ? packageText(s.day_nos) : saleText(s.day_nos, s.ends_at!) });
      if (!res.ok) throw new Error(res.note ?? "sms_not_ok");
    } catch (err) {
      console.error("rink_sale_sms_failed", orderId, String(err).slice(0, 200));
    }
  }
  return out;
}

/** The SMS a cashier sale sends: the number to look for, and when the time is up. */
export function saleText(dayNo: number | number[], endsAt: string | Date): string {
  const nos = (Array.isArray(dayNo) ? dayNo : [dayNo]).map((n) => dayNumberLabel(n));
  return `Төв цэнгэлдэх: Мөсөн гулгуур. Таны дугаар ${nos.join(", ")}. Цаг тань ${ubClock(endsAt)}-д дуусна. LED дэлгэцээс дугаараараа хараарай.`;
}

/** The package's SMS: neither half has started, each starts with its own scan. */
export function packageText(dayNos: number[]): string {
  const nos = dayNos.map((n) => dayNumberLabel(n));
  return `Төв цэнгэлдэх: ${RINK_PACKAGE.name}. Таны дугаар ${nos.join(", ")}. Чарга авахдаа, мөсөн гулгуур дээр очиходоо тасалбараа уншуулахад цаг тань эхэлнэ. Зөвхөн өнөөдөр хүчинтэй.`;
}

function toView(r: TicketRow): RinkTicketView {
  return {
    code: r.code,
    number: dayNumberLabel(r.day_no),
    status: r.status,
    size: r.size,
    event_title: r.title,
    duration_minutes: r.duration_minutes ?? 0,
    started_at: iso(r.started_at),
    ends_at: iso(r.ends_at),
    ended_at: iso(r.ended_at),
    remaining_minutes:
      r.ends_at && r.status === "active" ? remainingMinutes(r.ends_at, r.db_now) : null,
    overtime_minutes: r.overtime_minutes,
    overtime_amount: r.overtime_amount,
    overtime_paid_via: r.overtime_paid_via,
    overtime_paid_at: iso(r.overtime_paid_at),
    package: r.sled_minutes != null,
    sled_ends_at: iso(r.sled_ends_at),
    sled_returned_at: iso(r.sled_returned_at),
  };
}

async function loadTicket(q: Queryable, code: string): Promise<TicketRow | null> {
  const { rows } = await q.query<TicketRow>(`${TICKET_SQL} WHERE t.code = $1`, [code]);
  return rows[0] ?? null;
}

async function releasePair(q: Queryable, zoneId: string): Promise<void> {
  await q.query(`UPDATE public.zones SET sold = greatest(0, sold - 1) WHERE id = $1`, [zoneId]);
}

function normalizeCode(raw: string): string {
  return raw.trim().toUpperCase();
}

function db(): Db | null {
  return getDb();
}

const NO_DB = { ok: false as const, error: "supabase_not_configured", status: 503 };

// ------------------------------------------------------------------ scanning

/**
 * One scan of a rink ticket. First scan starts the clock; the next one ends
 * the session — on time it is done and the pair goes back on sale, late it
 * becomes 'overdue' with the overtime frozen at this moment.
 */
export async function scanRinkTicket(
  rawCode: string,
  staffId: string | null,
): Promise<VenueResult<RinkScanResult>> {
  const d = db();
  if (!d) return NO_DB;
  const code = normalizeCode(rawCode);
  if (!code) return { ok: false, error: "empty_code", status: 400 };

  // Two passes: a lost race re-reads the row and reports what the winner did.
  for (let attempt = 0; attempt < 2; attempt++) {
    const t = await loadTicket(d, code);
    if (!t) return { ok: true, data: { verdict: "not_found", code, ticket: null } };
    if (t.kind !== "rink") return { ok: true, data: { verdict: "not_rink", code, ticket: null } };

    const result = (verdict: RinkScanVerdict, row: TicketRow = t) => ({
      ok: true as const,
      data: { verdict, code, ticket: toView(row) },
    });

    switch (t.status) {
      case "void":
        return result("voided");
      case "done":
      case "used":
        return result("already_done");
      case "overdue":
        return result("overdue");
      case "valid": {
        if (!t.bought_today) {
          const expired = await d.transaction(async (c) => {
            const { rows } = await c.query<{ zone_id: string }>(
              `UPDATE public.venue_tickets SET status = 'void'
                WHERE id = $1 AND status = 'valid' RETURNING zone_id`,
              [t.id],
            );
            if (rows[0]) await releasePair(c, rows[0].zone_id);
            return rows.length > 0;
          });
          if (!expired) continue;
          return result("expired", (await loadTicket(d, code))!);
        }
        const { rowCount } = await d.query(
          `UPDATE public.venue_tickets
              SET status = 'active', started_at = now(),
                  ends_at = now() + make_interval(mins => $2), started_by = $3
            WHERE id = $1 AND status = 'valid'`,
          [t.id, t.duration_minutes ?? 0, staffId],
        );
        if (!rowCount) continue;
        return result("started", (await loadTicket(d, code))!);
      }
      case "active": {
        if ((t.since_start_s ?? 0) < RINK_MIN_SESSION_SECONDS) return result("just_started");
        const ended = await endSession(d, t, staffId);
        if (!ended) continue;
        return result(ended.status === "done" ? "finished" : "overdue", (await loadTicket(d, code))!);
      }
      default:
        return result("voided");
    }
  }
  return { ok: false, error: "conflict", status: 409 };
}

/**
 * Ends an active session: on time it is done and the pair goes back on sale;
 * late it becomes 'overdue' with the overtime frozen now. Null: someone else
 * ended it first.
 */
/**
 * Free minutes after the end time: the rink is a walk from the desk, so a
 * skater handing the skates back a few minutes late pays nothing. Past it,
 * only the minutes after the grace are charged.
 */
export const RINK_OVERTIME_GRACE_MINUTES = 10;

/** The grace in force; RINK_OVERTIME_GRACE_MINUTES in the environment overrides it (tests). */
export function overtimeGraceMinutes(): number {
  const raw = process.env.RINK_OVERTIME_GRACE_MINUTES;
  const v = raw ? Number(raw) : NaN;
  return Number.isInteger(v) && v >= 0 ? v : RINK_OVERTIME_GRACE_MINUTES;
}

async function endSession(
  d: Db,
  t: TicketRow,
  staffId: string | null,
): Promise<{ status: VenueTicketStatus } | null> {
  return d.transaction(async (c) => {
    const { rows } = await c.query<{ status: VenueTicketStatus; zone_id: string }>(
      `UPDATE public.venue_tickets t
          SET ended_at = now(), ended_by = $2,
              overtime_minutes = greatest(0, ceil(extract(epoch FROM now() - t.ends_at) / 60))::int,
              overtime_amount = greatest(0, ceil(extract(epoch FROM now() - t.ends_at) / 60)::int - $4) * $3,
              status = CASE WHEN ceil(extract(epoch FROM now() - t.ends_at) / 60) <= $4 OR $3 = 0
                            THEN 'done' ELSE 'overdue' END
        WHERE t.id = $1 AND t.status = 'active'
      RETURNING t.status, t.zone_id`,
      [t.id, staffId, t.overtime_per_minute ?? 0, overtimeGraceMinutes()],
    );
    const row = rows[0];
    if (row?.status === "done") await releasePair(c, row.zone_id);
    return row ?? null;
  });
}

// ------------------------------------------------------------------ refund

function refundBlock(t: TicketRow): RinkRefundBlock | null {
  if (t.refunded_at) return "refunded";
  // A package is refunded whole, so only before either half is used.
  if (t.sled_minutes != null && (t.status === "active" || (t.status === "valid" && t.sled_ends_at))) return "sled_used";
  if (t.status === "valid") return null;
  if (t.status === "active") return new Date(t.ends_at!) > new Date(t.db_now) ? null : "time_over";
  if (t.status === "void") return "void";
  return "returned";
}

/** The cash in a mixed payment's ticket: its share by price; the order's last ticket takes what is left. */
async function refundCashPart(q: Queryable, t: TicketRow): Promise<number> {
  if (!(t.cash_amount > 0)) return 0;
  const { rows } = await q.query<{ total: number; refunded: number; cash: number; others: number }>(
    `SELECT o.total,
            coalesce(sum(x.refund_amount), 0)::int AS refunded,
            coalesce(sum(x.refund_cash), 0)::int AS cash,
            (count(*) FILTER (WHERE x.id <> $2 AND x.refunded_at IS NULL))::int AS others
       FROM public.venue_orders o JOIN public.venue_tickets x ON x.order_id = o.id
      WHERE o.id = $1 GROUP BY o.total`,
    [t.order_id, t.id],
  );
  const o = rows[0];
  const left = t.cash_amount - o.cash;
  if (o.others === 0) return left;
  return Math.min(left, t.price, Math.round((left * t.price) / Math.max(1, o.total - o.refunded)));
}

async function toRefund(q: Queryable, t: TicketRow): Promise<RinkRefundTicket> {
  return {
    ticket: toView(t),
    phone: t.buyer_phone,
    channel: t.channel === "cashier" ? "cashier" : "kiosk",
    payment_method: t.pay_kind,
    amount: t.refunded_at ? t.refund_amount : t.price,
    cash_part: t.refunded_at ? t.refund_cash : await refundCashPart(q, t),
    paid_at: iso(t.paid_at),
    blocked: refundBlock(t),
    refunded_at: iso(t.refunded_at),
  };
}

/** Today's ticket by its number, sold at the kiosk or the Касс. */
export async function findRefundTicket(dayNo: number): Promise<VenueResult<RinkRefundTicket>> {
  const d = db();
  if (!d) return NO_DB;
  const { rows } = await d.query<TicketRow>(
    `${TICKET_SQL}
      WHERE e.kind = 'rink' AND o.status = 'paid' AND t.day_no = $1
        AND (o.paid_at AT TIME ZONE '${UB}')::date = (now() AT TIME ZONE '${UB}')::date
      ORDER BY o.paid_at DESC LIMIT 1`,
    [dayNo],
  );
  if (!rows[0]) return { ok: false, error: "not_found", status: 404 };
  return { ok: true, data: await toRefund(d, rows[0]) };
}

/**
 * Refunds one of today's tickets: void, off the board, its pair back on sale
 * and its price out of the day's money. The money itself is handed back by the
 * staff; nothing is sent to QPay or the POS from here.
 */
export async function refundRinkTicket(
  rawCode: string,
  staffId: string,
): Promise<VenueResult<RinkRefundTicket>> {
  const d = db();
  if (!d) return NO_DB;
  const code = normalizeCode(rawCode);
  return d.transaction(async (c): Promise<VenueResult<RinkRefundTicket>> => {
    // One refund of an order at a time, so mixed-payment shares add up.
    await c.query(
      `SELECT 1 FROM public.venue_orders WHERE id = (SELECT order_id FROM public.venue_tickets WHERE code = $1) FOR UPDATE`,
      [code],
    );
    await c.query(`SELECT 1 FROM public.venue_tickets WHERE code = $1 FOR UPDATE`, [code]);
    const t = await loadTicket(c, code);
    if (!t || t.kind !== "rink" || !t.bought_today) return { ok: false, error: "not_found", status: 404 };
    const blocked = refundBlock(t);
    if (blocked) return { ok: false, error: `refund_${blocked}`, status: 409 };
    const cash = await refundCashPart(c, t);
    await c.query(
      `UPDATE public.venue_tickets
          SET status = 'void', refunded_at = now(), refunded_by = $2, refund_amount = $3, refund_cash = $4
        WHERE id = $1`,
      [t.id, staffId, t.price, cash],
    );
    await releasePair(c, t.zone_id);
    return { ok: true, data: await toRefund(c, (await loadTicket(c, code))!) };
  });
}

/**
 * Cashier: "Буцааж өгсөн", the skates are back. Ends the session at once
 * (no two-scan guard here: a person pressed the button on purpose). Late, the
 * ticket is 'overdue' and the overtime is shown to be paid. A ticket from
 * before time started at purchase that was never scanned is simply closed.
 */
export async function returnRinkTicket(
  rawCode: string,
  staffId: string | null,
): Promise<VenueResult<RinkTicketView>> {
  const d = db();
  if (!d) return NO_DB;
  const code = normalizeCode(rawCode);
  for (let attempt = 0; attempt < 2; attempt++) {
    const t = await loadTicket(d, code);
    if (!t || t.kind !== "rink") return { ok: false, error: "not_found", status: 404 };
    if (t.status === "active") {
      if (!(await endSession(d, t, staffId))) continue;
      return { ok: true, data: toView((await loadTicket(d, code))!) };
    }
    // No skating yet: closing it here would lose it.
    if (t.status === "valid" && t.sled_minutes != null) return { ok: false, error: "package_not_started", status: 409 };
    if (t.status === "valid") {
      const closed = await d.transaction(async (c) => {
        const { rows } = await c.query<{ zone_id: string }>(
          `UPDATE public.venue_tickets
              SET status = 'done', ended_at = now(), ended_by = $2,
                  overtime_minutes = 0, overtime_amount = 0
            WHERE id = $1 AND status = 'valid' RETURNING zone_id`,
          [t.id, staffId],
        );
        if (rows[0]) await releasePair(c, rows[0].zone_id);
        return rows.length > 0;
      });
      if (!closed) continue;
      return { ok: true, data: toView((await loadTicket(d, code))!) };
    }
    // Done or overdue already: report it as it stands.
    if (t.status === "done" || t.status === "overdue") return { ok: true, data: toView(t) };
    return { ok: false, error: "voided", status: 409 };
  }
  return { ok: false, error: "conflict", status: 409 };
}

/** Cashier screen: who is on the ice now, and who owes for overtime. No phones. */
export async function rinkCashierLive(): Promise<VenueResult<RinkCashierLive>> {
  const d = db();
  if (!d) return NO_DB;
  const { rows } = await d.query<TicketRow>(
    `${TICKET_SQL}
      WHERE e.kind = 'rink'
        AND (t.status IN ('active', 'overdue')
             -- Sold before time started at purchase and never scanned in.
             OR (t.status = 'valid' AND o.status = 'paid'
                 AND (o.paid_at AT TIME ZONE '${UB}')::date = (now() AT TIME ZONE '${UB}')::date))
      ORDER BY t.day_no ASC NULLS LAST, t.code ASC`,
  );
  const { rows: nowRows } = await d.query<{ now: string }>(`SELECT now() AS now`);
  return {
    ok: true,
    // Staff call a skater who stays on past the end, so the phone is shown here (never on the LED board).
    data: { server_time: iso(nowRows[0].now)!, tickets: rows.map((r) => ({ ...toView(r), phone: r.buyer_phone })) },
  };
}

export async function getRinkTicket(rawCode: string): Promise<VenueResult<RinkTicketView>> {
  const d = db();
  if (!d) return NO_DB;
  const t = await loadTicket(d, normalizeCode(rawCode));
  if (!t || t.kind !== "rink") return { ok: false, error: "not_found", status: 404 };
  return { ok: true, data: toView(t) };
}

// ------------------------------------------------------------------ overtime

/** Close an overdue session as paid. Idempotent: a second call reports the first. */
export async function settleOvertime(
  rawCode: string,
  via: "qpay" | "cash" | "card",
  staffId: string | null,
): Promise<VenueResult<RinkTicketView>> {
  const d = db();
  if (!d) return NO_DB;
  const code = normalizeCode(rawCode);
  const t = await loadTicket(d, code);
  if (!t || t.kind !== "rink") return { ok: false, error: "not_found", status: 404 };
  if (t.status === "done") return { ok: true, data: toView(t) };
  if (t.status !== "overdue") return { ok: false, error: "not_overdue", status: 409 };

  await d.transaction(async (c) => {
    const { rows } = await c.query<{ zone_id: string }>(
      `UPDATE public.venue_tickets
          SET status = 'done', overtime_paid_via = $2, overtime_paid_at = now(),
              overtime_settled_by = $3
        WHERE id = $1 AND status = 'overdue' RETURNING zone_id`,
      [t.id, via, staffId],
    );
    if (rows[0]) await releasePair(c, rows[0].zone_id);
  });
  return { ok: true, data: toView((await loadTicket(d, code))!) };
}

function backendUrl(): string {
  return (
    process.env.PUBLIC_BACKEND_URL ??
    process.env.BACKEND_URL ??
    `http://localhost:${process.env.PORT ?? 3000}`
  );
}

export function buildOvertimeCallbackUrl(ticketId: string, secret: string): string {
  const params = new URLSearchParams({ ticket: ticketId, sig: signTicket(ticketId, secret) });
  return `${backendUrl().replace(/\/$/, "")}/api/scanner/qpay-callback?${params.toString()}`;
}

/**
 * Takes back the QPay invoice of an overdue session so it can be paid another
 * way. Money that already arrived wins: the session is then closed as QPay.
 */
export async function cancelOvertimeInvoice(
  rawCode: string,
  staffId: string | null,
): Promise<VenueResult<RinkTicketView>> {
  const d = db();
  if (!d) return NO_DB;
  const code = normalizeCode(rawCode);
  const t = await loadTicket(d, code);
  if (!t || t.kind !== "rink") return { ok: false, error: "not_found", status: 404 };
  if (t.status !== "overdue" || !t.overtime_invoice_id) return { ok: true, data: toView(t) };
  if (!isQPayConfigured()) return { ok: false, error: "qpay_not_configured", status: 503 };
  const invoiceId = t.overtime_invoice_id;

  const paid = async () => {
    const check = await checkInvoicePayment(invoiceId);
    if (isPaid(check) && check.paid_amount >= (t.overtime_amount ?? 0)) return "full";
    return isPaid(check) ? "part" : "no";
  };
  try {
    let state = await paid();
    if (state === "no") {
      try {
        await cancelInvoice(invoiceId);
      } catch (err) {
        // QPay refuses when the customer paid in the meantime.
        state = await paid();
        if (state === "no") throw err;
      }
    }
    if (state === "full") return settleOvertime(code, "qpay", staffId);
    if (state === "part") return { ok: false, error: "qpay_partly_paid", status: 409 };
  } catch (err) {
    console.error("rink_overtime_cancel_failed", t.id, String(err).slice(0, 300));
    return { ok: false, error: "qpay_cancel_failed", status: 502 };
  }
  await d.query(
    `UPDATE public.venue_tickets SET overtime_invoice_id = NULL, overtime_qr_text = NULL
      WHERE id = $1 AND overtime_invoice_id = $2 AND status = 'overdue'`,
    [t.id, invoiceId],
  );
  return { ok: true, data: toView((await loadTicket(d, code))!) };
}

/** Cash (or card, on the stadium's own terminal) taken by staff. An open QPay invoice is cancelled first. */
export async function payOvertimeCash(
  rawCode: string,
  staffId: string | null,
  via: "cash" | "card" = "cash",
): Promise<VenueResult<RinkTicketView>> {
  const cancelled = await cancelOvertimeInvoice(rawCode, staffId);
  // Paid by QPay after all: the returned ticket says so, and no cash is due.
  if (cancelled.ok && cancelled.data.status === "done") return cancelled;
  // QPay being down must not keep a guest who is handing over cash.
  if (!cancelled.ok && cancelled.error !== "qpay_cancel_failed" && cancelled.error !== "qpay_not_configured")
    return cancelled;
  return settleOvertime(rawCode, via, staffId);
}

/** QPay invoice for an overdue session; the same invoice is handed back on repeat calls. */
export async function createOvertimeInvoice(
  rawCode: string,
): Promise<VenueResult<RinkOvertimeInvoice>> {
  const d = db();
  if (!d) return NO_DB;
  const code = normalizeCode(rawCode);
  const t = await loadTicket(d, code);
  if (!t || t.kind !== "rink") return { ok: false, error: "not_found", status: 404 };
  if (t.status !== "overdue") return { ok: false, error: "not_overdue", status: 409 };
  const amount = t.overtime_amount ?? 0;
  if (t.overtime_invoice_id && t.overtime_qr_text) {
    return { ok: true, data: { code, amount, qr_text: t.overtime_qr_text, urls: [] } };
  }
  if (!isQPayConfigured()) return { ok: false, error: "qpay_not_configured", status: 503 };
  const secret = getCallbackSecret();
  if (!secret) return { ok: false, error: "qpay_callback_secret_missing", status: 503 };

  try {
    // Fixed wording: this is what the customer reads in their bank app.
    const label = `Мөсөн гулгуур, хэтэрсэн ${t.overtime_minutes} минут`;
    const invoice = await createInvoice({
      // A cancelled invoice keeps its number at QPay, so each one gets its own.
      senderInvoiceNo: `${t.id.replace(/-/g, "").slice(0, 20)}OT${randomUUID().slice(0, 6)}`,
      receiverCode: "RINK",
      branchCode: "RINK",
      amountMnt: amount,
      description: `${label}, Төв цэнгэлдэх хүрээлэн`.slice(0, 250),
      lines: [
        {
          description: label,
          qty: t.overtime_minutes ?? 0,
          unitPrice: t.overtime_per_minute ?? 0,
        },
      ],
      callbackUrl: buildOvertimeCallbackUrl(t.id, secret),
    });
    // Only the first invoice sticks; a concurrent request reuses it.
    const { rows } = await d.query<{ overtime_invoice_id: string; overtime_qr_text: string }>(
      `UPDATE public.venue_tickets
          SET overtime_invoice_id = coalesce(overtime_invoice_id, $2),
              overtime_qr_text = coalesce(overtime_qr_text, $3)
        WHERE id = $1 AND status = 'overdue' RETURNING overtime_invoice_id, overtime_qr_text`,
      [t.id, invoice.invoice_id, invoice.qr_text],
    );
    if (rows[0]?.overtime_invoice_id !== invoice.invoice_id) {
      await cancelInvoice(invoice.invoice_id).catch((err) =>
        console.error("rink_overtime_spare_invoice", t.id, String(err).slice(0, 200)),
      );
    }
    if (!rows[0]) return { ok: false, error: "not_overdue", status: 409 };
    const qr = rows[0].overtime_qr_text;
    return {
      ok: true,
      data: { code, amount, qr_text: qr, urls: qr === invoice.qr_text ? invoice.urls : [] },
    };
  } catch (err) {
    console.error("rink_overtime_invoice_failed", t.id, String(err).slice(0, 300));
    return { ok: false, error: "qpay_invoice_failed", status: 502 };
  }
}

/** Poll QPay for an overdue session's invoice; settles it once paid in full. */
export async function checkOvertimePayment(
  rawCode: string,
  staffId: string | null,
): Promise<VenueResult<RinkTicketView>> {
  const d = db();
  if (!d) return NO_DB;
  const code = normalizeCode(rawCode);
  const t = await loadTicket(d, code);
  if (!t || t.kind !== "rink") return { ok: false, error: "not_found", status: 404 };
  if (t.status !== "overdue" || !t.overtime_invoice_id) return { ok: true, data: toView(t) };
  if (!isQPayConfigured()) return { ok: false, error: "qpay_not_configured", status: 503 };
  try {
    const check = await checkInvoicePayment(t.overtime_invoice_id);
    if (isPaid(check) && check.paid_amount >= (t.overtime_amount ?? 0)) {
      return settleOvertime(code, "qpay", staffId);
    }
  } catch (err) {
    console.error("rink_overtime_check_failed", t.id, String(err).slice(0, 300));
    return { ok: false, error: "qpay_check_failed", status: 502 };
  }
  return { ok: true, data: toView(t) };
}

export async function checkOvertimePaymentByTicketId(
  ticketId: string,
): Promise<VenueResult<RinkTicketView>> {
  const d = db();
  if (!d) return NO_DB;
  const { rows } = await d.query<{ code: string }>(
    `SELECT code FROM public.venue_tickets WHERE id = $1`,
    [ticketId],
  );
  if (!rows[0]) return { ok: false, error: "not_found", status: 404 };
  return checkOvertimePayment(rows[0].code, null);
}

// ------------------------------------------------------------------ board

export async function rinkBoard(): Promise<VenueResult<RinkBoard>> {
  const d = db();
  if (!d) return NO_DB;
  const { rows } = await d.query<TicketRow>(
    `${TICKET_SQL} WHERE e.kind = 'rink' AND t.status = 'active' ORDER BY t.ends_at ASC, t.code ASC`,
  );
  const { rows: nowRows } = await d.query<{ now: string }>(`SELECT now() AS now`);
  const now = nowRows[0].now;
  return {
    ok: true,
    data: {
      server_time: iso(now)!,
      rows: rows.map((r) => {
        const remaining = remainingMinutes(r.ends_at!, now);
        return {
          number: dayNumberLabel(r.day_no) ?? "—",
          size: r.size,
          ends_at: iso(r.ends_at)!,
          remaining_minutes: remaining,
          status: remaining < 0 ? "late" : remaining <= RINK_WARNING_MINUTES ? "warning" : "on_time",
        };
      }),
    },
  };
}

// ------------------------------------------------------------------ jobs

/** Unscanned tickets are good only on the day they were bought; free their pairs after. */
export async function expireStaleRinkTickets(): Promise<number> {
  const d = db();
  if (!d) return 0;
  const { rows } = await d.query<{ n: number }>(
    `WITH v AS (
       UPDATE public.venue_tickets t SET status = 'void'
         FROM public.venue_orders o, public.events e
        WHERE t.order_id = o.id AND o.event_id = e.id AND e.kind = 'rink'
          AND t.status = 'valid'
          AND (o.paid_at AT TIME ZONE '${UB}')::date < (now() AT TIME ZONE '${UB}')::date
       RETURNING t.zone_id
     ), c AS (SELECT zone_id, count(*)::int AS n FROM v GROUP BY zone_id),
     u AS (UPDATE public.zones z SET sold = greatest(0, z.sold - c.n) FROM c WHERE z.id = c.zone_id)
     SELECT coalesce(sum(n), 0)::int AS n FROM c`,
  );
  return rows[0]?.n ?? 0;
}

function ubClock(t: string | Date): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: UB,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(t));
}

export function reminderText(endsAt: string | Date, now: string | Date, perMinute: number): string {
  const left = Math.max(1, remainingMinutes(endsAt, now));
  const fee = perMinute > 0 ? ` 10 минутаас хойш хэтэрсэн минут бүрт ${perMinute.toLocaleString("en-US")}₮.` : "";
  return `Төв цэнгэлдэх: Мөсөн гулгуурын цаг тань ${ubClock(endsAt)}-д дуусна (${left} минут үлдлээ).${fee}`;
}

/** SMS once per session, ~10 minutes before the end. A failed send is retried next run. */
export async function sendRinkReminders(): Promise<{ sent: number; failed: number }> {
  const d = db();
  if (!d) return { sent: 0, failed: 0 };
  const { rows } = await d.query<{
    id: string;
    buyer_phone: string;
    ends_at: string;
    per_minute: number | null;
    db_now: string;
  }>(
    `UPDATE public.venue_tickets t SET reminded_at = now()
       FROM public.venue_orders o, public.events e
      WHERE t.order_id = o.id AND o.event_id = e.id AND e.kind = 'rink'
        AND t.status = 'active' AND t.reminded_at IS NULL
        AND o.buyer_phone IS NOT NULL
        AND t.ends_at > now()
        AND t.ends_at <= now() + make_interval(mins => $1)
    RETURNING t.id, o.buyer_phone, t.ends_at, e.rink_overtime_per_minute AS per_minute, now() AS db_now`,
    [RINK_REMIND_BEFORE_MINUTES],
  );
  // Pairs bought together end together: one reminder per phone and end time.
  const groups = new Map<string, { first: (typeof rows)[number]; ids: string[] }>();
  for (const r of rows) {
    const key = `${r.buyer_phone}|${Math.floor(new Date(r.ends_at).getTime() / 60_000)}`;
    const g = groups.get(key);
    if (g) g.ids.push(r.id);
    else groups.set(key, { first: r, ids: [r.id] });
  }
  let sent = 0;
  let failed = 0;
  for (const { first: r, ids } of groups.values()) {
    try {
      const res = await sendSms({
        phone: r.buyer_phone,
        text: reminderText(r.ends_at, r.db_now, r.per_minute ?? 0),
      });
      if (!res.ok) throw new Error(res.note ?? "sms_not_ok");
      sent++;
    } catch (err) {
      failed++;
      console.error("rink_reminder_failed", r.id, String(err).slice(0, 200));
      await d.query(`UPDATE public.venue_tickets SET reminded_at = NULL WHERE id = ANY($1::uuid[])`, [ids]);
    }
  }
  return { sent, failed };
}

// ------------------------------------------------------------------ admin

type RinkEventRow = {
  id: string;
  title: string;
  image: string | null;
  duration_minutes: number;
  overtime_per_minute: number;
  on_sale: boolean;
  created_at: string;
};

type ZoneRow = { id: string; event_id: string; name_mn: string; price: number; capacity: number; sold: number; sort_order: number };

function sizeSortKey(size: string): [number, string] {
  const n = Number.parseFloat(size.replace(",", "."));
  return [Number.isFinite(n) ? n : Number.MAX_VALUE, size];
}

function compareSizes(a: string, b: string): number {
  const [na, sa] = sizeSortKey(a);
  const [nb, sb] = sizeSortKey(b);
  return na - nb || sa.localeCompare(sb);
}

function toAdminRink(e: RinkEventRow, zones: ZoneRow[]): AdminRink {
  return {
    id: e.id,
    title: e.title,
    image: e.image || null,
    duration_minutes: e.duration_minutes,
    overtime_per_minute: e.overtime_per_minute,
    on_sale: e.on_sale,
    created_at: iso(e.created_at)!,
    sizes: zones
      .filter((z) => z.event_id === e.id && (z.capacity > 0 || z.sold > 0))
      .sort((a, b) => compareSizes(a.name_mn, b.name_mn))
      .map((z) => ({
        zone_id: z.id,
        size: z.name_mn,
        price: z.price,
        count: z.capacity,
        out: z.sold,
        available: Math.max(0, z.capacity - z.sold),
      })),
  };
}

const RINK_EVENT_COLS = `id, title, coalesce(nullif(image, ''), thumbnail_url) AS image, rink_duration_minutes AS duration_minutes,
  rink_overtime_per_minute AS overtime_per_minute, show_on_kiosk AS on_sale, created_at`;

export async function listRinks(): Promise<VenueResult<AdminRink[]>> {
  const d = db();
  if (!d) return NO_DB;
  const { rows: events } = await d.query<RinkEventRow>(
    `SELECT ${RINK_EVENT_COLS} FROM public.events WHERE kind = 'rink' ORDER BY created_at ASC`,
  );
  if (events.length === 0) return { ok: true, data: [] };
  const { rows: zones } = await d.query<ZoneRow>(
    `SELECT id, event_id, name_mn, price, capacity, sold, sort_order FROM public.zones WHERE event_id = ANY($1)`,
    [events.map((e) => e.id)],
  );
  return { ok: true, data: events.map((e) => toAdminRink(e, zones)) };
}

export function validateRinkInput(input: AdminRinkInput): string | null {
  if (!input.title?.trim()) return "title_required";
  if (!Number.isInteger(input.duration_minutes) || input.duration_minutes < 1 || input.duration_minutes > 1440)
    return "invalid_duration";
  if (!Number.isInteger(input.overtime_per_minute) || input.overtime_per_minute < 0)
    return "invalid_overtime_rate";
  const seen = new Set<string>();
  for (const s of input.sizes ?? []) {
    const size = s.size?.trim();
    if (!size) return "invalid_size";
    if (seen.has(size)) return "duplicate_size";
    seen.add(size);
    if (!Number.isInteger(s.price) || s.price < 1) return "invalid_price";
    if (!Number.isInteger(s.count) || s.count < 0 || s.count > 9999) return "invalid_count";
  }
  if (seen.size === 0) return "sizes_required";
  return null;
}

/** The event row keeps the "from" price; what is charged is on each size. */
function lowestPrice(sizes: AdminRinkInput["sizes"]): number {
  return Math.min(...sizes.map((s) => s.price));
}

async function syncSizes(
  c: pg.PoolClient,
  eventId: string,
  sizes: AdminRinkInput["sizes"],
): Promise<string | null> {
  const { rows: existing } = await c.query<ZoneRow>(
    `SELECT id, event_id, name_mn, price, capacity, sold, sort_order FROM public.zones WHERE event_id = $1 FOR UPDATE`,
    [eventId],
  );
  const byName = new Map(existing.map((z) => [z.name_mn, z]));
  const wanted = new Map(sizes.map((s) => [s.size.trim(), s]));
  const order = [...wanted.keys()].sort(compareSizes);

  for (const z of existing) {
    const count = wanted.get(z.name_mn)?.count;
    // A size is never deleted (its tickets reference it): dropping it sets 0.
    if ((count ?? 0) < z.sold) return "count_below_out";
  }
  for (const [i, size] of order.entries()) {
    const { count, price } = wanted.get(size)!;
    const z = byName.get(size);
    if (z) {
      await c.query(
        `UPDATE public.zones SET capacity = $2, price = $3, sort_order = $4 WHERE id = $1`,
        [z.id, count, price, i],
      );
    } else {
      await c.query(
        `INSERT INTO public.zones (event_id, name_mn, name_en, price, capacity, sort_order)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [eventId, size, `Size ${size}`, price, count, i],
      );
    }
  }
  for (const z of existing) {
    if (!wanted.has(z.name_mn)) {
      await c.query(`UPDATE public.zones SET capacity = 0 WHERE id = $1`, [z.id]);
    }
  }
  return null;
}

async function loadRink(id: string): Promise<AdminRink | null> {
  const res = await listRinks();
  return res.ok ? (res.data.find((r) => r.id === id) ?? null) : null;
}

export async function createRink(input: AdminRinkInput): Promise<VenueResult<AdminRink>> {
  const d = db();
  if (!d) return NO_DB;
  const bad = validateRinkInput(input);
  if (bad) return { ok: false, error: bad, status: 400 };
  const id = await d.transaction(async (c) => {
    const { rows } = await c.query<{ id: string }>(
      `INSERT INTO public.events
         (title, kind, status, start_time, price, rink_duration_minutes, rink_overtime_per_minute,
          show_on_web, show_on_kiosk, image, thumbnail_url)
       VALUES ($1, 'rink', 'upcoming', now(), $2, $3, $4, false, $5, $6, $6)
       RETURNING id`,
      [input.title.trim(), lowestPrice(input.sizes), input.duration_minutes, input.overtime_per_minute, input.on_sale ?? true, input.image?.trim() || null],
    );
    await syncSizes(c, rows[0].id, input.sizes);
    return rows[0].id;
  });
  return { ok: true, data: (await loadRink(id))! };
}

export async function updateRink(
  id: string,
  input: AdminRinkInput,
): Promise<VenueResult<AdminRink>> {
  const d = db();
  if (!d) return NO_DB;
  const bad = validateRinkInput(input);
  if (bad) return { ok: false, error: bad, status: 400 };
  const err = await d.transaction(async (c) => {
    const { rowCount } = await c.query(
      `UPDATE public.events
          SET title = $2, price = $3, rink_duration_minutes = $4, rink_overtime_per_minute = $5,
              show_on_kiosk = coalesce($6, show_on_kiosk),
              image = CASE WHEN $7::text IS NULL THEN image ELSE nullif($7, '') END,
              thumbnail_url = CASE WHEN $7::text IS NULL THEN thumbnail_url ELSE nullif($7, '') END
        WHERE id = $1 AND kind = 'rink'`,
      [id, input.title.trim(), lowestPrice(input.sizes), input.duration_minutes, input.overtime_per_minute, input.on_sale ?? null, input.image === undefined ? null : input.image.trim()],
    );
    if (!rowCount) return "not_found";
    const sizeErr = await syncSizes(c, id, input.sizes);
    if (sizeErr) throw new RinkInputError(sizeErr);
    return null;
  }).catch((e: unknown) => {
    if (e instanceof RinkInputError) return e.code;
    throw e;
  });
  if (err === "not_found") return { ok: false, error: err, status: 404 };
  if (err) return { ok: false, error: err, status: 409 };
  return { ok: true, data: (await loadRink(id))! };
}

class RinkInputError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

/**
 * The admin's rink view. On the ice, owing and not-started are always now;
 * the finished list and the money are for `day` (YYYY-MM-DD, Ulaanbaatar),
 * today when not given.
 */
export async function rinkLive(day?: string | null): Promise<VenueResult<AdminRinkLive>> {
  const d = db();
  if (!d) return NO_DB;
  const { rows: dayRows } = await d.query<{ day: string }>(
    `SELECT to_char(coalesce($1::date, (now() AT TIME ZONE '${UB}')::date), 'YYYY-MM-DD') AS day`,
    [day ?? null],
  );
  const theDay = dayRows[0].day;
  const { rows } = await d.query<TicketRow>(
    `${TICKET_SQL}
      WHERE e.kind = 'rink'
        AND (t.status IN ('active', 'overdue')
             OR (t.status = 'done' AND (t.ended_at AT TIME ZONE '${UB}')::date = $1::date)
             OR (t.refunded_at AT TIME ZONE '${UB}')::date = $1::date
             OR (t.status = 'valid' AND o.status = 'paid'
                 AND (o.paid_at AT TIME ZONE '${UB}')::date = (now() AT TIME ZONE '${UB}')::date))
      ORDER BY t.ends_at ASC NULLS LAST, t.day_no ASC NULLS LAST, t.code ASC`,
    [theDay],
  );
  // Today's sales by how the ticket was paid for (kiosk and cashier).
  const { rows: totals } = await d.query<{
    sold_today: number;
    qpay_count: number;
    card_count: number;
    cash_count: number;
    qpay_amount: number;
    card_amount: number;
    cash_amount: number;
    pos_count: number;
    pos_amount: number;
    transfer_count: number;
    transfer_amount: number;
    now: string;
  }>(
    `WITH o AS (
       SELECT o.id, ${PAY_KIND_SQL("o")} AS payment_method,
              -- Mixed payment: the cash part counts as cash, the rest as its method.
              -- Refunded tickets are left out the way they were paid.
              o.total - o.cash_amount - r.other AS total, o.cash_amount - r.cash AS cash_amount
         FROM public.venue_orders o
         JOIN public.events e ON e.id = o.event_id
         CROSS JOIN LATERAL (
           SELECT coalesce(sum(x.refund_amount - x.refund_cash), 0)::int AS other,
                  coalesce(sum(x.refund_cash), 0)::int AS cash
             FROM public.venue_tickets x WHERE x.order_id = o.id
         ) r
        WHERE e.kind = 'rink' AND o.status = 'paid'
          AND (o.paid_at AT TIME ZONE '${UB}')::date = $1::date
     ), t AS (
       SELECT o.payment_method FROM public.venue_tickets t JOIN o ON o.id = t.order_id
        WHERE t.status <> 'void'
     )
     SELECT (SELECT count(*) FROM t)::int AS sold_today,
            (SELECT count(*) FROM t WHERE payment_method = 'qpay')::int AS qpay_count,
            (SELECT count(*) FROM t WHERE payment_method = 'card')::int AS card_count,
            (SELECT count(*) FROM t WHERE payment_method = 'cash')::int AS cash_count,
            (SELECT count(*) FROM t WHERE payment_method = 'pos')::int AS pos_count,
            (SELECT count(*) FROM t WHERE payment_method = 'transfer')::int AS transfer_count,
            (SELECT coalesce(sum(total), 0) FROM o WHERE payment_method = 'transfer')::int AS transfer_amount,
            (SELECT coalesce(sum(total), 0) FROM o WHERE payment_method = 'qpay')::int AS qpay_amount,
            (SELECT coalesce(sum(total), 0) FROM o WHERE payment_method = 'card')::int AS card_amount,
            ((SELECT coalesce(sum(total), 0) FROM o WHERE payment_method = 'cash')
              + (SELECT coalesce(sum(cash_amount), 0) FROM o))::int AS cash_amount,
            (SELECT coalesce(sum(total), 0) FROM o WHERE payment_method = 'pos')::int AS pos_amount,
            now() AS now`,
    [theDay],
  );
  const session = (r: TicketRow): AdminRinkSession => ({
    ...toView(r),
    channel: r.channel,
    phone: r.buyer_phone,
    payment_method: r.pay_kind,
    cash_amount: r.cash_amount ?? 0,
    paid_at: iso(r.paid_at),
    started_by_name: r.started_by_name,
    ended_by_name: r.ended_by_name,
    // A QPay payment is taken by QPay, whoever had the QR open.
    settled_by_name: r.overtime_paid_via && r.overtime_paid_via !== "qpay" ? r.settled_by_name : null,
  });
  const active = rows.filter((r) => r.status === "active").map(session);
  const overdue = rows.filter((r) => r.status === "overdue").map(session);
  // Paid today, time not started (sold before time started at purchase).
  const waiting = rows.filter((r) => r.status === "valid").map(session);
  const doneToday = rows
    .filter((r) => r.status === "done")
    .sort((a, b) => new Date(b.ended_at!).getTime() - new Date(a.ended_at!).getTime())
    .map(session);
  const refunded = rows
    .filter((r) => r.refunded_at != null)
    .sort((a, b) => new Date(b.refunded_at!).getTime() - new Date(a.refunded_at!).getTime())
    .map((r): AdminRinkRefund => ({
      ...session(r),
      // This ticket's share, not the whole sale's cash.
      cash_amount: r.refund_cash,
      refund_amount: r.refund_amount,
      refunded_at: iso(r.refunded_at)!,
      refunded_by_name: r.refunded_by_name,
    }));
  const paid = (via: "qpay" | "cash" | "card") =>
    doneToday
      .filter((s) => s.overtime_paid_via === via)
      .reduce((sum, s) => sum + (s.overtime_amount ?? 0), 0);
  return {
    ok: true,
    data: {
      server_time: iso(totals[0].now)!,
      day: theDay,
      active,
      overdue,
      waiting,
      done_today: doneToday,
      refunded,
      totals: {
        sold_today: totals[0].sold_today,
        sales: {
          qpay: { count: totals[0].qpay_count, amount: totals[0].qpay_amount },
          card: { count: totals[0].card_count, amount: totals[0].card_amount },
          cash: { count: totals[0].cash_count, amount: totals[0].cash_amount },
          pos: { count: totals[0].pos_count, amount: totals[0].pos_amount },
          transfer: { count: totals[0].transfer_count, amount: totals[0].transfer_amount },
        },
        on_ice: active.length,
        overdue: overdue.length,
        overtime_paid_qpay: paid("qpay"),
        overtime_paid_cash: paid("cash"),
        overtime_paid_pos: paid("card"),
        refunds: { count: refunded.length, amount: refunded.reduce((s, r) => s + r.refund_amount, 0) },
      },
    },
  };
}

/** Longest span the admin may download at once. */
export const RINK_EXPORT_MAX_DAYS = 400;

/**
 * Every rink ticket sold from `from` to `to` (YYYY-MM-DD, Ulaanbaatar, both
 * included), oldest first, with what was paid for it and for any time over.
 * No phone numbers: the file leaves the admin.
 */
export async function rinkExport(from: string, to: string): Promise<VenueResult<AdminRinkExport>> {
  const d = db();
  if (!d) return NO_DB;
  const { rows } = await d.query<{
    sale_day: string;
    paid_at: Date | string | null;
    code: string;
    day_no: number | null;
    channel: string | null;
    size: string;
    is_package: boolean;
    duration_minutes: number | null;
    price: number | null;
    payment_method: AdminRinkExportRow["payment_method"];
    order_id: string;
    order_total: number;
    cash_amount: number;
    sold_by_name: string | null;
    status: VenueTicketStatus;
    started_at: Date | string | null;
    ended_at: Date | string | null;
    ended_by_name: string | null;
    overtime_minutes: number | null;
    overtime_amount: number | null;
    overtime_paid_via: AdminRinkExportRow["overtime_paid_via"];
    overtime_paid_at: Date | string | null;
    settled_by_name: string | null;
  }>(
    `SELECT to_char((o.paid_at AT TIME ZONE '${UB}')::date, 'YYYY-MM-DD') AS sale_day,
            o.paid_at, t.code, t.day_no, o.channel, z.name_mn AS size, t.sled_minutes IS NOT NULL AS is_package,
            coalesce(t.duration_minutes, e.rink_duration_minutes) AS duration_minutes,
            ${TICKET_PRICE_SQL} AS price,
            ${PAY_KIND_SQL("o")} AS payment_method,
            o.id AS order_id,
            -- Net of the tickets refunded from the order, which are not listed.
            o.total - (SELECT coalesce(sum(x.refund_amount), 0) FROM public.venue_tickets x WHERE x.order_id = o.id)::int AS order_total,
            o.cash_amount - (SELECT coalesce(sum(x.refund_cash), 0) FROM public.venue_tickets x WHERE x.order_id = o.id)::int AS cash_amount,
            ${staffNameSql("us")} AS sold_by_name,
            t.status, t.started_at, t.ended_at,
            ${staffNameSql("ue")} AS ended_by_name,
            t.overtime_minutes, t.overtime_amount, t.overtime_paid_via, t.overtime_paid_at,
            ${staffNameSql("up")} AS settled_by_name
       FROM public.venue_tickets t
       JOIN public.venue_orders o ON o.id = t.order_id
       JOIN public.events e ON e.id = o.event_id
       JOIN public.zones z ON z.id = t.zone_id
       LEFT JOIN public.users us ON us.id = o.sold_by
       LEFT JOIN public.users ue ON ue.id = t.ended_by
       LEFT JOIN public.users up ON up.id = t.overtime_settled_by
      WHERE e.kind = 'rink' AND o.status = 'paid' AND t.status <> 'void'
        AND (o.paid_at AT TIME ZONE '${UB}')::date BETWEEN $1::date AND $2::date
      ORDER BY o.paid_at ASC, t.day_no ASC NULLS LAST, t.code ASC`,
    [from, to],
  );
  const { rows: refunds } = await d.query<TicketRow & { day: string }>(
    `SELECT x.*, to_char((x.refunded_at AT TIME ZONE '${UB}')::date, 'YYYY-MM-DD') AS day
       FROM (${TICKET_SQL} WHERE e.kind = 'rink' AND t.refunded_at IS NOT NULL
               AND (t.refunded_at AT TIME ZONE '${UB}')::date BETWEEN $1::date AND $2::date) x
      ORDER BY x.refunded_at ASC, x.code ASC`,
    [from, to],
  );
  // Mixed payment: share the order's cash part over its tickets by price,
  // the last ticket taking what rounding leaves, so the parts add up exactly.
  const cashPart = new Map<number, number>();
  const byOrder = new Map<string, number[]>();
  rows.forEach((r, i) => {
    if (!(r.cash_amount > 0)) return;
    const list = byOrder.get(r.order_id) ?? [];
    list.push(i);
    byOrder.set(r.order_id, list);
  });
  for (const idx of byOrder.values()) {
    const { cash_amount: cash, order_total: total } = rows[idx[0]];
    let left = cash;
    idx.forEach((i, k) => {
      const share = k === idx.length - 1 ? left : Math.round((cash * (rows[i].price ?? 0)) / Math.max(1, total));
      cashPart.set(i, share);
      left -= share;
    });
  }
  return {
    ok: true,
    data: {
      from,
      to,
      refunds: refunds.map((r) => ({
        day: r.day,
        paid_at: iso(r.paid_at),
        refunded_at: iso(r.refunded_at)!,
        code: r.code,
        day_no: r.day_no,
        channel: r.channel === "cashier" ? "cashier" : "kiosk",
        package: r.sled_minutes != null,
        size: r.size,
        hours: r.duration_minutes == null ? null : Math.round((r.duration_minutes / 60) * 100) / 100,
        amount: r.refund_amount,
        payment_method: r.pay_kind ?? "card",
        cash_part: r.refund_cash,
        refunded_by_name: r.refunded_by_name,
      })),
      rows: rows.map((r, i) => ({
        sale_day: r.sale_day,
        paid_at: iso(r.paid_at),
        code: r.code,
        day_no: r.day_no,
        channel: r.channel === "cashier" ? "cashier" : "kiosk",
        package: r.is_package,
        size: r.size,
        hours: r.duration_minutes == null ? null : Math.round((r.duration_minutes / 60) * 100) / 100,
        price: r.price ?? 0,
        payment_method: r.payment_method,
        cash_part: cashPart.get(i) ?? 0,
        sold_by_name: r.channel === "cashier" ? r.sold_by_name : null,
        status: r.status,
        started_at: iso(r.started_at),
        ended_at: iso(r.ended_at),
        ended_by_name: r.ended_by_name,
        overtime_minutes: r.overtime_minutes,
        overtime_amount: r.overtime_amount,
        // Overtime by card is always taken at the Касс's POS.
        overtime_paid_via: r.overtime_paid_via === "card" ? "pos" : r.overtime_paid_via,
        overtime_paid_at: iso(r.overtime_paid_at),
        // A QPay payment is taken by QPay, whoever had the QR open.
        settled_by_name: r.overtime_paid_via && r.overtime_paid_via !== "qpay" ? r.settled_by_name : null,
      })),
    },
  };
}

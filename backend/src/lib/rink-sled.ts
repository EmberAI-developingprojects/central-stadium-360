import type { RinkSledLive, RinkSledState, RinkSledTicket } from "@cs360/shared";
import { getDb, type Db } from "./db";
import { dayNumberLabel } from "./rink";
import type { VenueResult } from "./venue";

// The sled half of the Касс's package, for the staff who hand out sleds. They
// scan the ticket twice: giving the sled starts its hour, taking it back ends
// it. The skating half (lib/rink.ts) neither waits for this nor is changed by
// it, and nothing about skating, money or size leaves here.

const UB = "Asia/Ulaanbaatar";
const NO_DB = { ok: false, error: "supabase_not_configured", status: 503 } as const;

type SledRow = {
  code: string;
  day_no: number | null;
  phone: string | null;
  sled_minutes: number | null;
  sled_ends_at: string | null;
  sled_returned_at: string | null;
  void: boolean;
  today: boolean;
};

const SLED_SQL = `
  SELECT t.code, t.day_no, o.buyer_phone AS phone, t.sled_minutes, t.sled_ends_at, t.sled_returned_at,
         (t.status = 'void') AS void,
         ((o.paid_at AT TIME ZONE '${UB}')::date = (now() AT TIME ZONE '${UB}')::date) AS today
    FROM public.venue_tickets t
    JOIN public.venue_orders o ON o.id = t.order_id
    JOIN public.events e ON e.id = o.event_id AND e.kind = 'rink'
   WHERE o.status = 'paid'`;

const iso = (t: string | null) => (t ? new Date(t).toISOString() : null);

function stateOf(r: SledRow): RinkSledState {
  if (r.sled_returned_at) return "returned";
  // Out stays out until it is back, past midnight too.
  if (r.sled_ends_at) return "out";
  return r.void || !r.today ? "void" : "waiting";
}

function toSled(r: SledRow): RinkSledTicket {
  return {
    code: r.code,
    number: dayNumberLabel(r.day_no),
    phone: r.phone,
    minutes: r.sled_minutes!,
    state: stateOf(r),
    ends_at: iso(r.sled_ends_at),
    returned_at: iso(r.sled_returned_at),
  };
}

async function load(d: Db, rawCode: string): Promise<VenueResult<RinkSledTicket>> {
  const { rows } = await d.query<SledRow>(`${SLED_SQL} AND t.code = $1`, [rawCode.trim().toUpperCase()]);
  if (!rows[0]) return { ok: false, error: "not_found", status: 404 };
  if (rows[0].sled_minutes == null) return { ok: false, error: "no_sled", status: 409 };
  return { ok: true, data: toSled(rows[0]) };
}

export async function getSled(code: string): Promise<VenueResult<RinkSledTicket>> {
  const d = getDb();
  return d ? load(d, code) : NO_DB;
}

/** The sled is handed over: its hour starts now, once. */
export async function giveSled(code: string, staffId: string): Promise<VenueResult<RinkSledTicket>> {
  const d = getDb();
  if (!d) return NO_DB;
  const t = await load(d, code);
  if (!t.ok) return t;
  if (t.data.state === "void") return { ok: false, error: "sled_void", status: 409 };
  await d.query(
    `UPDATE public.venue_tickets
        SET sled_ends_at = now() + make_interval(mins => sled_minutes), sled_started_by = $2
      WHERE code = $1 AND sled_ends_at IS NULL AND status <> 'void'`,
    [t.data.code, staffId],
  );
  const after = await load(d, code);
  // Refunded between the two: no sled goes out.
  if (after.ok && after.data.state === "void") return { ok: false, error: "sled_void", status: 409 };
  return after;
}

/** The sled is back. */
export async function takeSledBack(code: string, staffId: string): Promise<VenueResult<RinkSledTicket>> {
  const d = getDb();
  if (!d) return NO_DB;
  const t = await load(d, code);
  if (!t.ok) return t;
  if (t.data.state === "waiting" || t.data.state === "void") return { ok: false, error: "sled_not_out", status: 409 };
  await d.query(
    `UPDATE public.venue_tickets SET sled_returned_at = now(), sled_returned_by = $2
      WHERE code = $1 AND sled_ends_at IS NOT NULL AND sled_returned_at IS NULL`,
    [t.data.code, staffId],
  );
  return load(d, code);
}

/** Sleds out now (latest first), and today's packages that have not taken theirs. */
export async function sledLive(): Promise<VenueResult<RinkSledLive>> {
  const d = getDb();
  if (!d) return NO_DB;
  const { rows } = await d.query<SledRow>(
    `${SLED_SQL} AND t.sled_minutes IS NOT NULL AND t.sled_returned_at IS NULL
        AND (t.sled_ends_at IS NOT NULL
             OR (t.status <> 'void' AND (o.paid_at AT TIME ZONE '${UB}')::date = (now() AT TIME ZONE '${UB}')::date))
      ORDER BY t.sled_ends_at ASC NULLS LAST, t.day_no ASC, t.code ASC`,
  );
  const { rows: now } = await d.query<{ now: string }>(`SELECT now() AS now`);
  const all = rows.map(toSled);
  return {
    ok: true,
    data: {
      server_time: iso(now[0].now)!,
      out: all.filter((t) => t.state === "out"),
      waiting: all.filter((t) => t.state === "waiting"),
    },
  };
}

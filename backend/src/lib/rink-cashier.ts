import type {
  PaymentMethod,
  QPayInvoiceLink,
  RinkCashierInfo,
  RinkCashierSale,
  RinkCashierSaleInput,
  RinkTicketView,
  TicketStatus,
} from "@cs360/shared";
import { RINK_PACKAGE } from "@cs360/shared";
import { getDb } from "./db";
import { getRinkTicket, maskPhone } from "./rink";
import {
  cancelPendingOrder,
  createKioskOrder,
  getKioskOrderStatus,
  settleOrderNow,
  type VenueResult,
} from "./venue";

// The rink cashier (Касс) on the scanner web: staff type the phone, pick the
// size and the hours, and take QPay, card or cash. No QR is scanned: the
// skater's time starts as soon as the sale is paid.

/** The cashier and the kiosk sell 1 hour at the least. */
export const RINK_CASHIER_MIN_HOURS = 1;
export const RINK_CASHIER_MAX_HOURS = 8;
/** Most pairs one Касс sale can take (a family or a group). */
export const RINK_CASHIER_MAX_QTY = 10;

const NO_DB = { ok: false as const, error: "supabase_not_configured", status: 503 };

type CurrentRink = { id: string; title: string; overtime_per_minute: number | null; duration_minutes: number | null };

/** The rink on sale: shown on the kiosk and not expired; the newest if several. */
async function currentRink(): Promise<CurrentRink | null> {
  const d = getDb();
  if (!d) return null;
  const { rows } = await d.query<CurrentRink>(
    `SELECT id, title, rink_overtime_per_minute AS overtime_per_minute, rink_duration_minutes AS duration_minutes
       FROM public.events
      WHERE kind = 'rink' AND coalesce(show_on_kiosk, true) AND status <> 'expired'
      ORDER BY created_at DESC
      LIMIT 1`,
  );
  return rows[0] ?? null;
}

export async function getCashierInfo(): Promise<VenueResult<RinkCashierInfo>> {
  const d = getDb();
  if (!d) return NO_DB;
  const rink = await currentRink();
  if (!rink) return { ok: true, data: { rink: null, sizes: [], min_hours: RINK_CASHIER_MIN_HOURS, max_hours: RINK_CASHIER_MAX_HOURS, package: RINK_PACKAGE } };
  const { rows } = await d.query<{ id: string; name_mn: string; price: number; capacity: number; sold: number }>(
    `SELECT id, name_mn, price, capacity, sold FROM public.zones
      WHERE event_id = $1 AND capacity > 0`,
    [rink.id],
  );
  const num = (s: string) => {
    const n = Number.parseFloat(s.replace(",", "."));
    return Number.isFinite(n) ? n : Number.MAX_VALUE;
  };
  rows.sort((a, b) => num(a.name_mn) - num(b.name_mn) || a.name_mn.localeCompare(b.name_mn));
  return {
    ok: true,
    data: {
      rink: {
        id: rink.id,
        title: rink.title,
        overtime_per_minute: rink.overtime_per_minute ?? 0,
        // A size's price is for this long; the cashier prices hours from it.
        duration_minutes: rink.duration_minutes && rink.duration_minutes > 0 ? rink.duration_minutes : 60,
      },
      sizes: rows.map((z) => ({
        zone_id: z.id,
        size: z.name_mn,
        price: z.price,
        available: Math.max(0, z.capacity - z.sold),
      })),
      min_hours: RINK_CASHIER_MIN_HOURS,
      max_hours: RINK_CASHIER_MAX_HOURS,
      package: RINK_PACKAGE,
    },
  };
}

type SaleRow = {
  id: string;
  status: TicketStatus;
  payment_method: PaymentMethod;
  cash_amount: number;
  total: number;
  paid_at: string | null;
  buyer_phone: string | null;
  items: { zone_name_mn: string; hours?: number; sled_hours?: number; qty?: number }[];
  channel: string;
  ebarimt_id: string | null;
  ebarimt_ddtd: string | null;
  ebarimt_qr_data: string | null;
  ebarimt_lottery: string | null;
  ebarimt_date: string | null;
  ebarimt_vat: string | number | null;
  ebarimt_city_tax: string | number | null;
};

async function loadSale(orderId: string): Promise<SaleRow | null> {
  const d = getDb();
  if (!d) return null;
  const { rows } = await d.query<SaleRow>(
    `SELECT id, status, payment_method, cash_amount, total, paid_at, buyer_phone, items, channel,
            ebarimt_id, ebarimt_ddtd, ebarimt_qr_data, ebarimt_lottery, ebarimt_date, ebarimt_vat, ebarimt_city_tax
       FROM public.venue_orders WHERE id = $1`,
    [orderId],
  );
  return rows[0] ?? null;
}

async function saleView(
  row: SaleRow,
  qr: { qr_text?: string; urls?: QPayInvoiceLink[] } = {},
): Promise<RinkCashierSale> {
  const tickets: RinkTicketView[] = [];
  if (row.status === "paid") {
    const d = getDb()!;
    const { rows } = await d.query<{ code: string }>(
      `SELECT code FROM public.venue_tickets WHERE order_id = $1 AND status <> 'void' ORDER BY day_no NULLS LAST, code`,
      [row.id],
    );
    for (const r of rows) {
      const t = await getRinkTicket(r.code);
      if (t.ok) tickets.push(t.data);
    }
  }
  const item = row.items?.[0];
  return {
    order_id: row.id,
    status: row.status,
    method: row.payment_method,
    amount: row.total,
    cash_amount: row.cash_amount ?? 0,
    size: item?.zone_name_mn ?? "",
    hours: item?.hours ?? 1,
    package: !!item?.sled_hours,
    qty: item?.qty ?? 1,
    qr_text: row.status === "pending" ? qr.qr_text ?? null : null,
    urls: row.status === "pending" ? qr.urls ?? [] : [],
    paid_at: row.paid_at ? new Date(row.paid_at).toISOString() : null,
    ticket: tickets[0] ?? null,
    tickets,
    ebarimt:
      row.status === "paid" && row.payment_method === "qpay" && row.ebarimt_qr_data
        ? {
            ddtd: row.ebarimt_ddtd ?? row.ebarimt_id ?? "",
            qr_data: row.ebarimt_qr_data,
            lottery: row.ebarimt_lottery ?? "",
            date: row.ebarimt_date ? new Date(row.ebarimt_date).toISOString() : null,
            vat: Number(row.ebarimt_vat ?? 0),
            city_tax: Number(row.ebarimt_city_tax ?? 0),
          }
        : null,
    phone_masked: maskPhone(row.buyer_phone),
  };
}

/** One or more pairs of one size and time, under one phone. Card, cash and bank transfer are paid at once; QPay waits for the QR. */
export async function createCashierSale(
  input: RinkCashierSaleInput,
  staffId: string,
): Promise<VenueResult<RinkCashierSale>> {
  if (!getDb()) return NO_DB;
  const rink = await currentRink();
  if (!rink) return { ok: false, error: "no_rink_on_sale", status: 409 };
  const created = await createKioskOrder(
    {
      event_id: rink.id,
      items: [{ zone_id: input.zone_id, qty: input.qty ?? 1 }],
      method: input.method,
      buyer_phone: input.phone,
    },
    { channel: "cashier", soldBy: staffId, hours: input.package ? RINK_PACKAGE.skate_hours : input.hours, rinkPackage: input.package, cashAmount: input.cash_amount },
  );
  if (!created.ok) return created;
  const orderId = created.data.order_id;
  if (input.method !== "qpay") {
    const settled = await settleOrderNow(orderId);
    if (!settled.ok) return settled;
  }
  const row = await loadSale(orderId);
  if (!row) return { ok: false, error: "not_found", status: 404 };
  return {
    ok: true,
    data: await saleView(row, { qr_text: created.data.qr_text, urls: created.data.urls }),
  };
}

async function cashierRow(orderId: string): Promise<VenueResult<SaleRow>> {
  const row = await loadSale(orderId);
  if (!row || row.channel !== "cashier") return { ok: false, error: "not_found", status: 404 };
  return { ok: true, data: row };
}

/**
 * The poll that sees the payment also asks QPay for the e-barimt. Another poll
 * may arrive meanwhile, so only ask again once that first try has had its time.
 */
const EBARIMT_FIRST_TRY_MS = 10_000;

function ebarimtMissing(row: SaleRow): boolean {
  return (
    row.status === "paid" &&
    row.payment_method === "qpay" &&
    !row.ebarimt_qr_data &&
    !!row.paid_at &&
    Date.now() - new Date(row.paid_at).getTime() > EBARIMT_FIRST_TRY_MS
  );
}

/** Poll a QPay sale; paid, it carries the ticket with its number and end time. */
export async function getCashierSale(orderId: string): Promise<VenueResult<RinkCashierSale>> {
  if (!getDb()) return NO_DB;
  const found = await cashierRow(orderId);
  if (!found.ok) return found;
  if (found.data.status === "pending" || ebarimtMissing(found.data)) {
    const st = await getKioskOrderStatus(orderId);
    if (!st.ok) return st;
  }
  const row = await loadSale(orderId);
  return { ok: true, data: await saleView(row!) };
}

/** The customer will not pay by QPay: the QR is cancelled, the pair is back on the shelf. */
export async function cancelCashierSale(orderId: string): Promise<VenueResult<RinkCashierSale>> {
  if (!getDb()) return NO_DB;
  const found = await cashierRow(orderId);
  if (!found.ok) return found;
  const res = await cancelPendingOrder(orderId);
  if (!res.ok) return res;
  const row = await loadSale(orderId);
  return { ok: true, data: await saleView(row!) };
}

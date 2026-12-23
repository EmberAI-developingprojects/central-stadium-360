import { Hono } from "hono";
import { z } from "zod";
import {
  cancelOvertimeInvoice,
  checkOvertimePayment,
  checkOvertimePaymentByTicketId,
  createOvertimeInvoice,
  findRefundTicket,
  getRinkTicket,
  payOvertimeCash,
  refundRinkTicket,
  rinkBoard,
  rinkCashierLive,
  returnRinkTicket,
  scanRinkTicket,
} from "../lib/rink";
import {
  RINK_CASHIER_MAX_HOURS,
  RINK_CASHIER_MAX_QTY,
  RINK_CASHIER_MIN_HOURS,
  cancelCashierSale,
  createCashierSale,
  getCashierInfo,
  getCashierSale,
} from "../lib/rink-cashier";
import { getCallbackSecret, verifyTicketSignature } from "../lib/qpay-signature";
import { getSled, giveSled, sledLive, takeSledBack } from "../lib/rink-sled";
import { requireSledStaff, requireStaff, requireUser, type AuthEnv } from "../middleware/require-user";
import type { VenueResult } from "../lib/venue";

// Rink staff (role 'scanner', or an admin): scan tickets in and out, take
// overtime payments, and show the board on the rink's LED screen.
const scanner = new Hono<AuthEnv>();

function reply<T>(c: { json: (body: unknown, status?: number) => Response }, res: VenueResult<T>) {
  if (!res.ok) return c.json({ ok: false, error: res.error } as const, res.status);
  return c.json({ ok: true, data: res.data } as const);
}

// QPay calls this when an overtime invoice is paid; no staff session.
scanner.post("/qpay-callback", async (c) => {
  const ticketId = c.req.query("ticket") ?? "";
  const sig = c.req.query("sig") ?? "";
  const secret = getCallbackSecret();
  if (!secret) {
    return c.json({ ok: false, error: "qpay_callback_secret_missing" } as const, 503);
  }
  if (!verifyTicketSignature(ticketId, sig, secret)) {
    return c.json({ ok: false, error: "bad_signature" } as const, 401);
  }
  const res = await checkOvertimePaymentByTicketId(ticketId);
  if (!res.ok) return reply(c, res);
  return c.json({ ok: true, data: { status: res.data.status } } as const);
});

scanner.use("*", requireUser);

// ---------------------------------------------------------------- sleds
// Before the staff check below: the sled role gets in here and nowhere else.
const sled = new Hono<AuthEnv>();
sled.use("*", async (c, next) => requireSledStaff(c, next));
sled.get("/live", async (c) => {
  c.header("Cache-Control", "no-store");
  return reply(c, await sledLive());
});
sled.get("/tickets/:code", async (c) => reply(c, await getSled(c.req.param("code"))));
sled.post("/tickets/:code/give", async (c) => reply(c, await giveSled(c.req.param("code"), c.get("user").id)));
sled.post("/tickets/:code/return", async (c) => reply(c, await takeSledBack(c.req.param("code"), c.get("user").id)));
scanner.route("/sled", sled);

scanner.use("*", async (c, next) => requireStaff(c, next));

const scanSchema = z.object({ code: z.string().trim().min(1).max(64) });

scanner.post("/scan", async (c) => {
  const parsed = scanSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ ok: false, error: "invalid_input" } as const, 400);
  return reply(c, await scanRinkTicket(parsed.data.code, c.get("user").id));
});

scanner.get("/tickets/:code", async (c) => reply(c, await getRinkTicket(c.req.param("code"))));

scanner.post("/tickets/:code/overtime/qpay", async (c) =>
  reply(c, await createOvertimeInvoice(c.req.param("code"))),
);

scanner.post("/tickets/:code/overtime/qpay/cancel", async (c) =>
  reply(c, await cancelOvertimeInvoice(c.req.param("code"), c.get("user").id)),
);

scanner.get("/tickets/:code/overtime/status", async (c) =>
  reply(c, await checkOvertimePayment(c.req.param("code"), c.get("user").id)),
);

scanner.post("/tickets/:code/overtime/cash", async (c) =>
  reply(c, await payOvertimeCash(c.req.param("code"), c.get("user").id)),
);

// Paid on the stadium's own card terminal (not linked): staff confirm it.
scanner.post("/tickets/:code/overtime/card", async (c) =>
  reply(c, await payOvertimeCash(c.req.param("code"), c.get("user").id, "card")),
);

// "Буцааж өгсөн": the skates are back, the skater leaves the board.
scanner.post("/tickets/:code/return", async (c) =>
  reply(c, await returnRinkTicket(c.req.param("code"), c.get("user").id)),
);

// ---------------------------------------------------------------- Касс

scanner.get("/cashier", async (c) => {
  c.header("Cache-Control", "no-store");
  return reply(c, await getCashierInfo());
});

scanner.get("/cashier/live", async (c) => {
  c.header("Cache-Control", "no-store");
  return reply(c, await rinkCashierLive());
});

const saleSchema = z.object({
  phone: z.string().trim().min(8).max(20),
  zone_id: z.string().uuid(),
  hours: z.number().int().min(RINK_CASHIER_MIN_HOURS).max(RINK_CASHIER_MAX_HOURS),
  package: z.boolean().optional(),
  qty: z.number().int().min(1).max(RINK_CASHIER_MAX_QTY).optional(),
  method: z.enum(["qpay", "card", "cash", "transfer"]),
  // Mixed payment: the cash part; the rest by POS (card) or QPay.
  cash_amount: z.number().int().positive().optional(),
}).refine((v) => !v.cash_amount || v.method === "card" || v.method === "qpay", { message: "cash_amount_needs_pos_or_qpay" });

scanner.post("/cashier/sales", async (c) => {
  const parsed = saleSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ ok: false, error: "invalid_input" } as const, 400);
  return reply(c, await createCashierSale(parsed.data, c.get("user").id));
});

scanner.get("/cashier/sales/:id", async (c) => {
  c.header("Cache-Control", "no-store");
  return reply(c, await getCashierSale(c.req.param("id")));
});

scanner.post("/cashier/sales/:id/cancel", async (c) =>
  reply(c, await cancelCashierSale(c.req.param("id"))),
);

// Refund one of today's tickets: look it up by its number, then confirm.
scanner.get("/cashier/refund/:number", async (c) => {
  c.header("Cache-Control", "no-store");
  const n = Number(c.req.param("number"));
  if (!Number.isInteger(n) || n < 1 || n > 99_999) {
    return c.json({ ok: false, error: "invalid_input" } as const, 400);
  }
  return reply(c, await findRefundTicket(n));
});

scanner.post("/cashier/refund", async (c) => {
  const parsed = scanSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ ok: false, error: "invalid_input" } as const, 400);
  return reply(c, await refundRinkTicket(parsed.data.code, c.get("user").id));
});

scanner.get("/board", async (c) => {
  c.header("Cache-Control", "no-store");
  return reply(c, await rinkBoard());
});

export default scanner;

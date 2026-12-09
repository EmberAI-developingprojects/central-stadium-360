import { Hono } from "hono";
import { z } from "zod";
import { createRink, listRinks, rinkExport, rinkLive, RINK_EXPORT_MAX_DAYS, updateRink } from "../lib/rink";
import { requireAdmin, requireUser, type AuthEnv } from "../middleware/require-user";
import type { VenueResult } from "../lib/venue";

const adminRink = new Hono<AuthEnv>();

adminRink.use("*", requireUser);
adminRink.use("*", async (c, next) => requireAdmin(c, next));

function reply<T>(c: { json: (body: unknown, status?: number) => Response }, res: VenueResult<T>) {
  if (!res.ok) return c.json({ ok: false, error: res.error } as const, res.status);
  return c.json({ ok: true, data: res.data } as const);
}

const rinkSchema = z.object({
  title: z.string().trim().min(1).max(120),
  // Admin pages opened before prices moved to sizes still send one for all.
  price: z.number().int().min(1).max(10_000_000).optional(),
  duration_minutes: z.number().int().min(1).max(1440),
  overtime_per_minute: z.number().int().min(0).max(1_000_000),
  on_sale: z.boolean().optional(),
  image: z
    .string()
    .trim()
    .max(2000)
    .refine((v) => v === "" || /^https?:\/\//i.test(v), "image_url")
    .optional(),
  sizes: z
    .array(
      z.object({
        size: z.string().trim().min(1).max(20),
        price: z.number().int().min(1).max(10_000_000).optional(),
        count: z.number().int().min(0).max(9999),
      }),
    )
    .min(1)
    .max(60),
})
  .refine((r) => r.sizes.every((s) => s.price !== undefined || r.price !== undefined), "price_required")
  .transform(({ price, sizes, ...rest }) => ({
    ...rest,
    sizes: sizes.map((s) => ({ ...s, price: (s.price ?? price)! })),
  }));

adminRink.get("/", async (c) => reply(c, await listRinks()));

/** A real calendar day written YYYY-MM-DD. */
function realDay(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().startsWith(s);
}

adminRink.get("/export", async (c) => {
  c.header("Cache-Control", "no-store");
  const from = c.req.query("from") ?? "";
  const to = c.req.query("to") ?? "";
  if (!realDay(from) || !realDay(to)) return c.json({ ok: false, error: "invalid_date" } as const, 400);
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
  if (days < 0) return c.json({ ok: false, error: "invalid_range" } as const, 400);
  if (days >= RINK_EXPORT_MAX_DAYS) return c.json({ ok: false, error: "range_too_long" } as const, 400);
  return reply(c, await rinkExport(from, to));
});

adminRink.get("/live", async (c) => {
  c.header("Cache-Control", "no-store");
  const day = c.req.query("date");
  const real = realDay;
  if (day && !real(day)) return c.json({ ok: false, error: "invalid_date" } as const, 400);
  return reply(c, await rinkLive(day || null));
});

adminRink.post("/", async (c) => {
  const parsed = rinkSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return c.json({ ok: false, error: "invalid_input", details: parsed.error.flatten() } as const, 400);
  }
  return reply(c, await createRink(parsed.data));
});

adminRink.put("/:id", async (c) => {
  const id = c.req.param("id");
  if (!z.string().uuid().safeParse(id).success) {
    return c.json({ ok: false, error: "not_found" } as const, 404);
  }
  const parsed = rinkSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return c.json({ ok: false, error: "invalid_input", details: parsed.error.flatten() } as const, 400);
  }
  return reply(c, await updateRink(id, parsed.data));
});

export default adminRink;

import { rinkHoursPrice } from "@cs360/shared";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  CALLBACK_SECRET,
  INTERNAL_SECRET,
  call,
  captureLogs,
  makeUser,
  setupTestEnv,
  type TestEnv,
} from "./helpers";

// Most tests charge from the first late minute; the 10-minute grace has its own test.
process.env.RINK_OVERTIME_GRACE_MINUTES = "0";

let env: TestEnv;
let app: Parameters<typeof call>[0];
let rinkLib: typeof import("../src/lib/rink");
let admin: Awaited<ReturnType<typeof makeUser>>;
let scanner: Awaited<ReturnType<typeof makeUser>>;
let customer: Awaited<ReturnType<typeof makeUser>>;

before(async () => {
  env = await setupTestEnv("rink");
  app = (await import("../src/app")).app;
  rinkLib = await import("../src/lib/rink");
  admin = await makeUser("admin");
  scanner = await makeUser("scanner");
  customer = await makeUser("user");
});

after(async () => {
  await env.teardown();
});

// ---------------------------------------------------------------- helpers

type Rink = { id: string; sizes: { zone_id: string; size: string; count: number; out: number; available: number }[] };

async function createRink(over: Partial<Record<string, unknown>> = {}): Promise<Rink> {
  const res = await call(app, "POST", "/admin/rink", {
    token: admin.token,
    body: {
      title: `Мөсөн гулгуур ${Math.random().toString(36).slice(2, 6)}`,
      price: 15000,
      duration_minutes: 120,
      overtime_per_minute: 3000,
      sizes: [
        { size: "38", count: 5 },
        { size: "40", count: 3 },
      ],
      ...over,
    },
  });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  return res.json.data as Rink;
}

/** Buy `qty` pairs of one size at the kiosk with a card; returns the ticket codes. */
async function buy(rink: Rink, size: string, qty = 1, phone = "99112234"): Promise<string[]> {
  const zone = rink.sizes.find((s) => s.size === size)!;
  const order = await call(app, "POST", "/kiosk/orders", {
    kiosk: true,
    body: { event_id: rink.id, items: [{ zone_id: zone.zone_id, qty }], method: "card", buyer_phone: phone },
  });
  assert.equal(order.status, 200, JSON.stringify(order.json));
  const paid = await call(app, "POST", `/kiosk/orders/${order.json.data.order_id}/card-result`, {
    kiosk: true,
    body: { approved: true },
  });
  assert.equal(paid.status, 200, JSON.stringify(paid.json));
  return (paid.json.data.tickets as { code: string }[]).map((t) => t.code);
}

const scan = (code: string, token = scanner.token) =>
  call(app, "POST", "/scanner/scan", { token, body: { code } });

async function zoneSold(zoneId: string): Promise<number> {
  const { rows } = await env.sql.query(`SELECT sold FROM public.zones WHERE id = $1`, [zoneId]);
  return rows[0].sold;
}

/** Pretend the session started `startedAgoMin` minutes ago and ends `endsInMin` from now. */
async function shiftSession(code: string, startedAgoMin: number, endsInMin: number) {
  await env.sql.query(
    `UPDATE public.venue_tickets
        SET started_at = now() - $2::float8 * interval '1 minute',
            ends_at = now() + $3::float8 * interval '1 minute'
      WHERE code = $1`,
    [code, startedAgoMin, endsInMin],
  );
}

/**
 * Turn a ticket back into one sold before time started at purchase (still
 * 'valid', waiting for a first scan). Today's tickets from the old kiosk build
 * look like this, and the scanner still has to handle them.
 */
async function legacy(...codes: string[]) {
  for (const code of codes) {
    await env.sql.query(
      `UPDATE public.venue_tickets
          SET status = 'valid', started_at = NULL, ends_at = NULL, started_by = NULL
        WHERE code = $1`,
      [code],
    );
  }
}

async function ticketRow(code: string) {
  const { rows } = await env.sql.query(`SELECT * FROM public.venue_tickets WHERE code = $1`, [code]);
  return rows[0];
}

// ---------------------------------------------------------------- pure helpers

describe("pure helpers", () => {
  it("masks phones so only the owner recognises them", () => {
    assert.equal(rinkLib.maskPhone("99112234"), "99***234");
    assert.equal(rinkLib.maskPhone("+976 9911-2234"), "99***234");
    assert.equal(rinkLib.maskPhone("97699112234"), "99***234");
    assert.equal(rinkLib.maskPhone(null), null);
    assert.equal(rinkLib.maskPhone("123"), "***");
  });

  it("accepts only Mongolian mobile numbers", () => {
    assert.equal(rinkLib.normalizeRinkPhone("99112234"), "99112234");
    assert.equal(rinkLib.normalizeRinkPhone("+976 8811 2233"), "88112233");
    assert.equal(rinkLib.normalizeRinkPhone("976-6611-2233"), "66112233");
    for (const bad of ["", "1234", "59112234", "991122345", "abc", null, undefined]) {
      assert.equal(rinkLib.normalizeRinkPhone(bad as string), null, String(bad));
    }
  });

  it("rounds remaining minutes away from zero", () => {
    const now = new Date("2026-11-26T10:00:00Z");
    const at = (s: number) => new Date(now.getTime() + s * 1000);
    assert.equal(rinkLib.remainingMinutes(at(0), now), 0);
    assert.equal(rinkLib.remainingMinutes(at(1), now), 1);
    assert.equal(rinkLib.remainingMinutes(at(60), now), 1);
    assert.equal(rinkLib.remainingMinutes(at(61), now), 2);
    assert.equal(rinkLib.remainingMinutes(at(-1), now), -1);
    assert.equal(rinkLib.remainingMinutes(at(-61), now), -2);
  });

  it("writes the reminder in Ulaanbaatar time with the overtime fee", () => {
    const text = rinkLib.reminderText("2026-11-26T08:30:00Z", "2026-11-26T08:21:30Z", 3000);
    assert.match(text, /16:30-д дуусна/);
    assert.match(text, /9 минут үлдлээ/);
    assert.match(text, /3,000₮/);
    assert.doesNotMatch(rinkLib.reminderText("2026-11-26T08:30:00Z", "2026-11-26T08:21:30Z", 0), /₮/);
  });

  it("validates rink input", () => {
    const ok = { title: "R", duration_minutes: 60, overtime_per_minute: 0, sizes: [{ size: "38", price: 1, count: 1 }] };
    assert.equal(rinkLib.validateRinkInput({ ...ok, sizes: [{ size: "38", price: 0, count: 1 }] }), "invalid_price");
    assert.equal(rinkLib.validateRinkInput(ok), null);
    assert.equal(rinkLib.validateRinkInput({ ...ok, title: " " }), "title_required");
    assert.equal(rinkLib.validateRinkInput({ ...ok, sizes: [] }), "sizes_required");
    assert.equal(
      rinkLib.validateRinkInput({ ...ok, sizes: [{ size: "38", price: 1, count: 1 }, { size: "38", price: 1, count: 2 }] }),
      "duplicate_size",
    );
    assert.equal(rinkLib.validateRinkInput({ ...ok, duration_minutes: 0 }), "invalid_duration");
    assert.equal(rinkLib.validateRinkInput({ ...ok, sizes: [{ size: "38", price: 1, count: -1 }] }), "invalid_count");
  });
});

// ---------------------------------------------------------------- roles

describe("roles", () => {
  it("lets only scanners and admins use the scanner API", async () => {
    assert.equal((await call(app, "GET", "/scanner/board")).status, 401);
    assert.equal((await call(app, "GET", "/scanner/board", { token: customer.token })).status, 403);
    assert.equal((await call(app, "GET", "/scanner/board", { token: scanner.token })).status, 200);
    assert.equal((await call(app, "GET", "/scanner/board", { token: admin.token })).status, 200);
    assert.equal((await call(app, "GET", "/scanner/board", { token: "garbage" })).status, 401);
  });

  it("keeps scanners out of every admin API", async () => {
    for (const path of [
      "/admin/rink",
      "/admin/rink/live",
      "/admin/events",
      "/admin/kiosk/events",
      "/admin/users",
      "/admin/tickets",
      "/admin/content",
    ]) {
      const res = await call(app, "GET", path, { token: scanner.token });
      assert.equal(res.status, 403, `${path} → ${res.status}`);
    }
  });

  it("reports the scanner role at login and in /auth/me", async () => {
    const login = await call(app, "POST", "/auth/login", {
      body: { identifier: scanner.phone.replace("+976", ""), password: scanner.password },
    });
    assert.equal(login.status, 200, JSON.stringify(login.json));
    assert.equal(login.json.data.user.role, "scanner");
    const me = await call(app, "GET", "/auth/me", { token: scanner.token });
    assert.equal(me.json.data.role, "scanner");
  });

  it("lets an admin make someone a scanner, and back", async () => {
    const u = await makeUser("user");
    const up = await call(app, "PATCH", `/admin/users/${u.id}/role`, { token: admin.token, body: { role: "scanner" } });
    assert.equal(up.status, 200, JSON.stringify(up.json));
    assert.equal(up.json.data.role, "scanner");
    assert.equal((await call(app, "GET", "/scanner/board", { token: u.token })).status, 200);
    const bad = await call(app, "PATCH", `/admin/users/${u.id}/role`, { token: admin.token, body: { role: "root" } });
    assert.equal(bad.status, 400);
    await call(app, "PATCH", `/admin/users/${u.id}/role`, { token: admin.token, body: { role: "user" } });
    assert.equal((await call(app, "GET", "/scanner/board", { token: u.token })).status, 403);
  });
});

// ---------------------------------------------------------------- admin setup

describe("admin rink setup", () => {
  it("rejects bad input", async () => {
    const base = { title: "X", price: 1, duration_minutes: 60, overtime_per_minute: 3000 };
    for (const body of [
      { ...base, sizes: [] },
      { ...base, sizes: [{ size: "38", count: 1 }, { size: "38", count: 1 }] },
      { ...base, duration_minutes: 0, sizes: [{ size: "38", count: 1 }] },
      { ...base, price: -5, sizes: [{ size: "38", count: 1 }] },
      { ...base, title: "", sizes: [{ size: "38", count: 1 }] },
    ]) {
      const res = await call(app, "POST", "/admin/rink", { token: admin.token, body });
      assert.equal(res.status, 400, JSON.stringify(body));
    }
  });

  it("creates a rink with sizes sorted numerically, hidden from the website and event lists", async () => {
    const rink = await createRink({
      sizes: [
        { size: "42", count: 2 },
        { size: "36.5", count: 4 },
        { size: "9", count: 1 },
      ],
    });
    assert.deepEqual(rink.sizes.map((s) => s.size), ["9", "36.5", "42"]);
    assert.deepEqual(rink.sizes.map((s) => s.available), [1, 4, 2]);

    const pub = await call(app, "GET", "/events");
    assert.ok(!(pub.json.data as { id: string }[]).some((e) => e.id === rink.id), "rink on the website");
    const adm = await call(app, "GET", "/admin/events", { token: admin.token });
    assert.ok(!JSON.stringify(adm.json).includes(rink.id), "rink in the admin event list");
    const list = await call(app, "GET", "/admin/rink", { token: admin.token });
    assert.ok((list.json.data as Rink[]).some((r) => r.id === rink.id));
  });

  it("keeps a price per size, sells each at its own, and shows the lowest on the event", async () => {
    const body = (a: number, b: number) => ({
      title: "Үнэ",
      duration_minutes: 60,
      overtime_per_minute: 3000,
      sizes: [
        { size: "30", price: a, count: 5 },
        { size: "44", price: b, count: 5 },
      ],
    });
    const created = await call(app, "POST", "/admin/rink", { token: admin.token, body: body(8000, 15000) });
    assert.equal(created.status, 200, JSON.stringify(created.json));
    const rink = created.json.data as Rink & { sizes: { size: string; price: number; zone_id: string }[] };
    assert.deepEqual(rink.sizes.map((x) => [x.size, x.price]), [["30", 8000], ["44", 15000]]);
    const ev = await env.sql.query(`SELECT price FROM public.events WHERE id = $1`, [rink.id]);
    assert.equal(ev.rows[0].price, 8000);

    const kiosk = await call(app, "GET", "/kiosk/events", { kiosk: true });
    const shown = (kiosk.json.data as { id: string; zones: { name_mn: string; price: number }[] }[]).find((e) => e.id === rink.id)!;
    assert.deepEqual(shown.zones.map((z) => [z.name_mn, z.price]), [["30", 8000], ["44", 15000]]);

    const order = await call(app, "POST", "/kiosk/orders", {
      kiosk: true,
      body: {
        event_id: rink.id,
        items: rink.sizes.map((x) => ({ zone_id: x.zone_id, qty: x.size === "30" ? 2 : 1 })),
        method: "qpay",
        buyer_phone: "99112233",
      },
    });
    assert.equal(order.status, 200, JSON.stringify(order.json));
    const placed = await env.sql.query(`SELECT total FROM public.venue_orders WHERE event_id = $1`, [rink.id]);
    assert.equal(Number(placed.rows[0].total), 2 * 8000 + 15000);

    // A later price change leaves the placed order alone.
    const up = await call(app, "PUT", `/admin/rink/${rink.id}`, { token: admin.token, body: body(9000, 16000) });
    assert.deepEqual(up.json.data.sizes.map((x: { price: number }) => x.price), [9000, 16000]);
    const after = await env.sql.query(`SELECT total FROM public.venue_orders WHERE event_id = $1`, [rink.id]);
    assert.equal(Number(after.rows[0].total), 31000);

    for (const sizes of [[{ size: "30", count: 1 }], [{ size: "30", price: 0, count: 1 }], [{ size: "30", price: 1.5, count: 1 }]]) {
      const bad = await call(app, "POST", "/admin/rink", { token: admin.token, body: { ...body(1, 1), sizes } });
      assert.equal(bad.status, 400, JSON.stringify(sizes));
    }
  });

  it("keeps a kiosk banner picture, keeps it when left out, and removes it on empty", async () => {
    const body = (image?: string) => ({
      title: "Зурагтай",
      duration_minutes: 60,
      overtime_per_minute: 3000,
      sizes: [{ size: "38", price: 15000, count: 3 }],
      ...(image === undefined ? {} : { image }),
    });
    const url = "https://storage.googleapis.com/stadium360-event-images/rink.jpg";
    const made = await call(app, "POST", "/admin/rink", { token: admin.token, body: body(url) });
    assert.equal(made.status, 200, JSON.stringify(made.json));
    const id = made.json.data.id as string;
    assert.equal(made.json.data.image, url);

    const kioskImage = async () => {
      const k = await call(app, "GET", "/kiosk/events", { kiosk: true });
      const e = (k.json.data as { id: string; image: string | null; thumbnail_url: string | null }[]).find((x) => x.id === id)!;
      return [e.image, e.thumbnail_url];
    };
    assert.deepEqual(await kioskImage(), [url, url]);

    const kept = await call(app, "PUT", `/admin/rink/${id}`, { token: admin.token, body: body() });
    assert.equal(kept.json.data.image, url, "an older admin page dropped the picture");
    const gone = await call(app, "PUT", `/admin/rink/${id}`, { token: admin.token, body: body("") });
    assert.equal(gone.json.data.image, null);
    assert.deepEqual(await kioskImage(), [null, null]);

    for (const bad of ["javascript:alert(1)", "data:image/png;base64,AAAA"]) {
      const res = await call(app, "PUT", `/admin/rink/${id}`, { token: admin.token, body: body(bad) });
      assert.equal(res.status, 400, bad);
    }
  });

  it("a single price from an older admin page applies to every size; refuses to shrink below pairs out, and soft-removes sizes", async () => {
    const rink = await createRink();
    await buy(rink, "40", 2);
    const body = (sizes: { size: string; count: number }[], price = 20000) => ({
      title: "Шинэ нэр",
      price,
      duration_minutes: 90,
      overtime_per_minute: 2500,
      sizes,
    });

    const shrink = await call(app, "PUT", `/admin/rink/${rink.id}`, {
      token: admin.token,
      body: body([{ size: "38", count: 5 }, { size: "40", count: 1 }]),
    });
    assert.equal(shrink.status, 409);
    assert.equal(shrink.json.error, "count_below_out");

    const drop40 = await call(app, "PUT", `/admin/rink/${rink.id}`, {
      token: admin.token,
      body: body([{ size: "38", count: 5 }]),
    });
    assert.equal(drop40.status, 409, "a size with pairs out cannot be removed");

    const ok = await call(app, "PUT", `/admin/rink/${rink.id}`, {
      token: admin.token,
      body: body([{ size: "38", count: 0 }, { size: "40", count: 2 }, { size: "44", count: 1 }]),
    });
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    const r = ok.json.data;
    assert.equal(r.title, "Шинэ нэр");
    assert.equal(r.duration_minutes, 90);
    assert.deepEqual(
      r.sizes.map((s: { size: string; count: number; out: number }) => [s.size, s.count, s.out]),
      [["40", 2, 2], ["44", 1, 0]],
      "size 38 at 0 with none out is hidden",
    );
    const { rows } = await env.sql.query(`SELECT DISTINCT price FROM public.zones WHERE event_id = $1`, [rink.id]);
    assert.deepEqual(rows.map((x) => x.price), [20000]);

    const bad = await call(app, "PUT", `/admin/rink/00000000-0000-0000-0000-000000000000`, {
      token: admin.token,
      body: body([{ size: "38", count: 1 }]),
    });
    assert.equal(bad.status, 404);
  });
});

// ---------------------------------------------------------------- kiosk

describe("kiosk sale", () => {
  it("lists rinks on sale with their duration, and drops them when switched off", async () => {
    const rink = await createRink();
    const res = await call(app, "GET", "/kiosk/events", { kiosk: true });
    const e = (res.json.data as { id: string; kind: string; rink_duration_minutes: number; zones: { available: number }[] }[]).find(
      (x) => x.id === rink.id,
    );
    assert.ok(e, "rink missing from the kiosk");
    assert.equal(e.kind, "rink");
    assert.equal(e.rink_duration_minutes, 120);
    assert.deepEqual(e.zones.map((z) => z.available), [5, 3]);

    await call(app, "PUT", `/admin/rink/${rink.id}`, {
      token: admin.token,
      body: { title: "R", price: 15000, duration_minutes: 120, overtime_per_minute: 3000, on_sale: false, sizes: [{ size: "38", count: 5 }, { size: "40", count: 3 }] },
    });
    const off = await call(app, "GET", "/kiosk/events", { kiosk: true });
    assert.ok(!(off.json.data as { id: string }[]).some((x) => x.id === rink.id));
    const order = await call(app, "POST", "/kiosk/orders", {
      kiosk: true,
      body: { event_id: rink.id, items: [{ zone_id: rink.sizes[0].zone_id, qty: 1 }], method: "card", buyer_phone: "99112234" },
    });
    assert.equal(order.status, 409, "sold while off sale");
  });

  it("requires a valid phone and stores it normalised", async () => {
    const rink = await createRink();
    const zone = rink.sizes[0].zone_id;
    for (const phone of [undefined, null, "", "12345", "59112234"]) {
      const res = await call(app, "POST", "/kiosk/orders", {
        kiosk: true,
        body: { event_id: rink.id, items: [{ zone_id: zone, qty: 1 }], method: "card", buyer_phone: phone },
      });
      assert.equal(res.status, phone === "" ? 400 : 400, String(phone));
    }
    assert.equal(await zoneSold(zone), 0, "a rejected order must not hold a pair");
    const ok = await call(app, "POST", "/kiosk/orders", {
      kiosk: true,
      body: { event_id: rink.id, items: [{ zone_id: zone, qty: 1 }], method: "card", buyer_phone: "+976 8811-2233" },
    });
    assert.equal(ok.status, 200);
    const { rows } = await env.sql.query(`SELECT buyer_phone FROM public.venue_orders WHERE id = $1`, [ok.json.data.order_id]);
    assert.equal(rows[0].buyer_phone, "88112233");
  });

  it("holds a pair per ticket and stops selling a size that is out", async () => {
    const rink = await createRink({ sizes: [{ size: "38", count: 2 }] });
    const zone = rink.sizes[0].zone_id;
    const codes = await buy(rink, "38", 2);
    assert.equal(codes.length, 2);
    assert.equal(await zoneSold(zone), 2);
    const more = await call(app, "POST", "/kiosk/orders", {
      kiosk: true,
      body: { event_id: rink.id, items: [{ zone_id: zone, qty: 1 }], method: "card", buyer_phone: "99112234" },
    });
    assert.equal(more.status, 409);
    assert.equal(more.json.error, "sold_out");
  });

  it("releases the pair when a card is declined", async () => {
    const rink = await createRink({ sizes: [{ size: "38", count: 1 }] });
    const zone = rink.sizes[0].zone_id;
    const order = await call(app, "POST", "/kiosk/orders", {
      kiosk: true,
      body: { event_id: rink.id, items: [{ zone_id: zone, qty: 1 }], method: "card", buyer_phone: "99112234" },
    });
    assert.equal(await zoneSold(zone), 1);
    const declined = await call(app, "POST", `/kiosk/orders/${order.json.data.order_id}/card-result`, {
      kiosk: true,
      body: { approved: false },
    });
    assert.equal(declined.status, 402);
    assert.equal(await zoneSold(zone), 0);
  });

  it("sells a rink ticket through QPay too", async () => {
    const rink = await createRink();
    const order = await call(app, "POST", "/kiosk/orders", {
      kiosk: true,
      body: { event_id: rink.id, items: [{ zone_id: rink.sizes[0].zone_id, qty: 1 }], method: "qpay", buyer_phone: "99112234" },
    });
    assert.equal(order.status, 200, JSON.stringify(order.json));
    const { rows } = await env.sql.query(`SELECT qpay_invoice_id FROM public.venue_orders WHERE id = $1`, [order.json.data.order_id]);
    env.qpay.pay(rows[0].qpay_invoice_id);
    const status = await call(app, "GET", `/kiosk/orders/${order.json.data.order_id}/status`, { kiosk: true });
    assert.equal(status.json.data.status, "paid");
    assert.equal(status.json.data.tickets.length, 1);
  });

  it("gives the printer the duration and the day number, never the phone", async () => {
    const rink = await createRink();
    const [code] = await buy(rink, "38", 1, "88112233");
    const jobs = await call(app, "GET", "/kiosk/print-jobs", { kiosk: true });
    const job = (jobs.json.data as { kind: string; tickets: { code: string; number: string }[]; rink_duration_minutes: number; buyer_phone_masked: string | null }[]).find((j) =>
      j.tickets.some((t) => t.code === code),
    );
    assert.ok(job, "no print job");
    assert.equal(job.kind, "rink");
    assert.equal(job.rink_duration_minutes, 120);
    assert.equal(job.buyer_phone_masked, null);
    assert.match(job.tickets[0].number, /^\d{3}$/);
    assert.equal(Number(job.tickets[0].number), (await ticketRow(code)).day_no);
    const raw = JSON.stringify(job);
    assert.ok(!raw.includes("88112233") && !raw.includes("88***233"), "phone sent to the printer");
  });

  it("sells a cart of sizes with their own hours, priced pro rata from the size's price for the set time", async () => {
    const rink = await createRink({ sizes: [{ size: "38", count: 5, price: 10000 }, { size: "40", count: 3, price: 12000 }] });
    const z38 = rink.sizes.find((s) => s.size === "38")!.zone_id;
    const z40 = rink.sizes.find((s) => s.size === "40")!.zone_id;
    const bad = await call(app, "POST", "/kiosk/orders", {
      kiosk: true,
      body: { event_id: rink.id, items: [{ zone_id: z38, qty: 1, hours: 0 }], method: "card", buyer_phone: "99112234" },
    });
    assert.equal(bad.status, 400);
    const order = await call(app, "POST", "/kiosk/orders", {
      kiosk: true,
      body: {
        event_id: rink.id,
        items: [
          { zone_id: z38, qty: 1, hours: 1 },
          { zone_id: z38, qty: 1, hours: 2 },
          { zone_id: z38, qty: 1, hours: 3 },
          { zone_id: z40, qty: 2, hours: 4 },
        ],
        method: "card",
        buyer_phone: "99112234",
      },
    });
    assert.equal(order.status, 200, JSON.stringify(order.json));
    assert.equal(order.json.data.total, 5000 + 10000 + 15000 + 2 * 24000);
    const paid = await call(app, "POST", `/kiosk/orders/${order.json.data.order_id}/card-result`, {
      kiosk: true,
      body: { approved: true },
    });
    assert.equal(paid.status, 200, JSON.stringify(paid.json));
    const codes = (paid.json.data.tickets as { code: string }[]).map((t) => t.code);
    assert.equal(codes.length, 5);
    const minutes = await Promise.all(codes.map(async (c) => (await ticketRow(c)).duration_minutes));
    assert.deepEqual([...minutes].sort((a, b) => a - b), [60, 120, 180, 240, 240]);
    assert.equal(await zoneSold(z38), 3);
    assert.equal(await zoneSold(z40), 2);
    const jobs = await call(app, "GET", "/kiosk/print-jobs", { kiosk: true });
    const job = (jobs.json.data as { order_id: string; tickets: { code: string; duration_minutes: number; unit_price: number }[] }[]).find(
      (j) => j.order_id === order.json.data.order_id,
    )!;
    const priced = job.tickets.map((t) => [t.duration_minutes, t.unit_price]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    assert.deepEqual(priced, [[60, 5000], [120, 10000], [180, 15000], [240, 24000], [240, 24000]]);
  });

  it("prices odd set times pro rata, to the tugrik", async () => {
    assert.equal(rinkHoursPrice(10000, 1, 120), 5000);
    assert.equal(rinkHoursPrice(10000, 2, 120), 10000);
    assert.equal(rinkHoursPrice(10000, 3, 120), 15000);
    assert.equal(rinkHoursPrice(10000, 2, 90), 13333);
    assert.equal(rinkHoursPrice(10000, 2, null), 20000);
  });

  it("an older kiosk that sends no hours still sells the set time at the size's price", async () => {
    const rink = await createRink();
    const [code] = await buy(rink, "38");
    assert.equal((await ticketRow(code)).duration_minutes, 120);
  });
});

// ---------------------------------------------------------------- day numbers

describe("day numbers", () => {
  const ubToday = async () =>
    (await env.sql.query(`SELECT to_char((now() AT TIME ZONE 'Asia/Ulaanbaatar')::date, 'YYYY-MM-DD') AS d`)).rows[0].d as string;
  const counter = async () =>
    (await env.sql.query(`SELECT last FROM public.rink_day_counters WHERE day = $1::date`, [await ubToday()])).rows[0]?.last ?? 0;

  it("numbers tickets 1, 2, 3… for the day, one after another across orders and in one order", async () => {
    const rink = await createRink({ sizes: [{ size: "38", count: 10, price: 15000 }] });
    const before = await counter();
    const [a] = await buy(rink, "38", 1, "99000001");
    const three = await buy(rink, "38", 3, "99000002");
    assert.equal((await ticketRow(a)).day_no, before + 1);
    const nums = (await Promise.all(three.map(async (c) => (await ticketRow(c)).day_no))).sort((x, y) => x - y);
    assert.deepEqual(nums, [before + 2, before + 3, before + 4]);
    // The kiosk lists an order's tickets in number order.
    assert.deepEqual(
      await Promise.all(three.map(async (c) => (await ticketRow(c)).day_no)),
      nums,
    );
    assert.equal(await counter(), before + 4);
  });

  it("hands the number to the kiosk with the paid order, padded to three digits", async () => {
    const rink = await createRink();
    const zone = rink.sizes[0].zone_id;
    const order = await call(app, "POST", "/kiosk/orders", {
      kiosk: true,
      body: { event_id: rink.id, items: [{ zone_id: zone, qty: 2 }], method: "card", buyer_phone: "99000003" },
    });
    const paid = await call(app, "POST", `/kiosk/orders/${order.json.data.order_id}/card-result`, { kiosk: true, body: { approved: true } });
    const tickets = paid.json.data.tickets as { code: string; number: string }[];
    for (const t of tickets) {
      assert.match(t.number, /^\d{3,}$/);
      assert.equal(Number(t.number), (await ticketRow(t.code)).day_no);
    }
    // Polling the order again returns the same numbers, not new ones.
    const again = await call(app, "GET", `/kiosk/orders/${order.json.data.order_id}/status`, { kiosk: true });
    assert.deepEqual(
      (again.json.data.tickets as { code: string; number: string }[]).map((t) => t.number).sort(),
      tickets.map((t) => t.number).sort(),
    );
  });

  it("numbers QPay sales too", async () => {
    const rink = await createRink();
    const order = await call(app, "POST", "/kiosk/orders", {
      kiosk: true,
      body: { event_id: rink.id, items: [{ zone_id: rink.sizes[0].zone_id, qty: 1 }], method: "qpay", buyer_phone: "99000004" },
    });
    const { rows } = await env.sql.query(`SELECT qpay_invoice_id FROM public.venue_orders WHERE id = $1`, [order.json.data.order_id]);
    env.qpay.pay(rows[0].qpay_invoice_id);
    const status = await call(app, "GET", `/kiosk/orders/${order.json.data.order_id}/status`, { kiosk: true });
    assert.equal(status.json.data.status, "paid");
    assert.match(status.json.data.tickets[0].number, /^\d{3,}$/);
  });

  it("never gives two tickets the same number when sales land together", async () => {
    const rink = await createRink({ sizes: [{ size: "38", count: 40, price: 15000 }] });
    const codes = (await Promise.all(Array.from({ length: 12 }, (_, i) => buy(rink, "38", 2, `9900${String(i).padStart(4, "0")}`)))).flat();
    const nums = await Promise.all(codes.map(async (c) => (await ticketRow(c)).day_no as number));
    assert.equal(new Set(nums).size, codes.length, `duplicate numbers: ${nums.join(",")}`);
    const { rows } = await env.sql.query(
      `SELECT day_no, count(*)::int n FROM public.venue_tickets t
         JOIN public.venue_orders o ON o.id = t.order_id
        WHERE t.day_no IS NOT NULL AND (o.paid_at AT TIME ZONE 'Asia/Ulaanbaatar')::date = $1::date
        GROUP BY day_no HAVING count(*) > 1`,
      [await ubToday()],
    );
    assert.deepEqual(rows, [], "a number used twice today");
  });

  it("starts again from 1 on a new day", async () => {
    // Yesterday's counter does not carry over: today's has its own row.
    const today = await ubToday();
    await env.sql.query(
      `INSERT INTO public.rink_day_counters (day, last) VALUES ($1::date - 1, 500) ON CONFLICT (day) DO NOTHING`,
      [today],
    );
    const before = await counter();
    const rink = await createRink();
    const [c] = await buy(rink, "38");
    assert.equal((await ticketRow(c)).day_no, before + 1);
    assert.ok(before + 1 < 500);
  });

  it("finds the skater by number on the scanner and keeps the SMS on their phone", async () => {
    const rink = await createRink();
    const [code] = await buy(rink, "38", 1, "88001122");
    const started = await scan(code);
    const t = started.json.data.ticket;
    assert.equal(Number(t.number), (await ticketRow(code)).day_no);
    await shiftSession(code, 112, 8);
    const { lines } = await captureLogs(() =>
      call(app, "POST", "/internal/rink/tick", { headers: { "x-internal-secret": INTERNAL_SECRET } }),
    );
    const sms = lines.filter((l) => l.startsWith("[sms:dev]") && l.includes("to=88001122"));
    assert.equal(sms.length, 1, "no reminder SMS to the buyer");
    assert.match(sms[0], /8 минут үлдлээ/);
  });
});

// ---------------------------------------------------------------- scanning

describe("scanning", () => {
  it("starts an old unscanned ticket on the first scan and ignores an accidental second scan", async () => {
    const rink = await createRink();
    const [code] = await buy(rink, "38");
    await legacy(code);
    const first = await scan(code);
    assert.equal(first.json.data.verdict, "started");
    const t = first.json.data.ticket;
    assert.equal(t.status, "active");
    assert.equal(t.size, "38");
    assert.match(t.number, /^\d{3}$/);
    assert.ok(!("phone_masked" in t), "the scanner page gets no phone");
    const mins = (new Date(t.ends_at).getTime() - new Date(t.started_at).getTime()) / 60000;
    assert.equal(mins, 120);
    assert.equal(t.remaining_minutes, 120);

    const again = await scan(code);
    assert.equal(again.json.data.verdict, "just_started");
    assert.equal((await ticketRow(code)).status, "active");
    assert.equal((await ticketRow(code)).started_by, scanner.id);
  });

  it("accepts the code in any case and with spaces", async () => {
    const rink = await createRink();
    const [code] = await buy(rink, "38");
    await legacy(code);
    const res = await scan(`  ${code.toLowerCase()} `);
    assert.equal(res.json.data.verdict, "started");
  });

  it("finishes on time and puts the pair back on sale", async () => {
    const rink = await createRink();
    const zone = rink.sizes[0].zone_id;
    const [code] = await buy(rink, "38");
    await scan(code);
    await shiftSession(code, 100, 20);
    assert.equal(await zoneSold(zone), 1);
    const end = await scan(code);
    assert.equal(end.json.data.verdict, "finished");
    assert.equal(end.json.data.ticket.status, "done");
    assert.equal(end.json.data.ticket.overtime_amount, 0);
    assert.equal(await zoneSold(zone), 0);
    const third = await scan(code);
    assert.equal(third.json.data.verdict, "already_done");
    assert.equal(await zoneSold(zone), 0, "released twice");
  });

  it("charges whole minutes when late and keeps the pair out until paid", async () => {
    const rink = await createRink();
    const zone = rink.sizes[0].zone_id;
    const [code] = await buy(rink, "38");
    await scan(code);
    await shiftSession(code, 132.5, -12.5);
    const end = await scan(code);
    assert.equal(end.json.data.verdict, "overdue");
    assert.equal(end.json.data.ticket.overtime_minutes, 13);
    assert.equal(end.json.data.ticket.overtime_amount, 39000);
    assert.equal(await zoneSold(zone), 1);

    // The amount is frozen at the exit scan; time spent paying is not billed.
    await env.sql.query(`UPDATE public.venue_tickets SET ended_at = ended_at - interval '30 minutes' WHERE code = $1`, [code]);
    const again = await scan(code);
    assert.equal(again.json.data.verdict, "overdue");
    assert.equal(again.json.data.ticket.overtime_amount, 39000);
  });

  it("bills a single late second as one minute", async () => {
    const rink = await createRink();
    const [code] = await buy(rink, "38");
    await scan(code);
    await shiftSession(code, 120.02, -0.02);
    const end = await scan(code);
    assert.equal(end.json.data.verdict, "overdue");
    assert.equal(end.json.data.ticket.overtime_minutes, 1);
    assert.equal(end.json.data.ticket.overtime_amount, 3000);
  });

  it("closes a late session straight away when the overtime rate is zero", async () => {
    const rink = await createRink({ overtime_per_minute: 0 });
    const zone = rink.sizes[0].zone_id;
    const [code] = await buy(rink, "38");
    await scan(code);
    await shiftSession(code, 150, -30);
    const end = await scan(code);
    assert.equal(end.json.data.verdict, "finished");
    assert.equal(await zoneSold(zone), 0);
  });

  it("settles overtime in cash once", async () => {
    const rink = await createRink();
    const zone = rink.sizes[0].zone_id;
    const [code] = await buy(rink, "38");
    await scan(code);
    await shiftSession(code, 125, -5);
    await scan(code);
    const pay = await call(app, "POST", `/scanner/tickets/${code}/overtime/cash`, { token: scanner.token });
    assert.equal(pay.status, 200, JSON.stringify(pay.json));
    assert.equal(pay.json.data.status, "done");
    assert.equal(pay.json.data.overtime_paid_via, "cash");
    assert.equal(await zoneSold(zone), 0);
    const twice = await call(app, "POST", `/scanner/tickets/${code}/overtime/cash`, { token: scanner.token });
    assert.equal(twice.status, 200);
    assert.equal(await zoneSold(zone), 0, "second cash call released again");
    assert.equal((await ticketRow(code)).overtime_settled_by, scanner.id);
  });

  it("refuses to settle a session that owes nothing", async () => {
    const rink = await createRink();
    const [code] = await buy(rink, "38");
    await scan(code);
    const pay = await call(app, "POST", `/scanner/tickets/${code}/overtime/cash`, { token: scanner.token });
    assert.equal(pay.status, 409);
    assert.equal(pay.json.error, "not_overdue");
    const qpay = await call(app, "POST", `/scanner/tickets/${code}/overtime/qpay`, { token: scanner.token });
    assert.equal(qpay.status, 409);
  });

  it("settles overtime through QPay, reusing one invoice", async () => {
    const rink = await createRink();
    const zone = rink.sizes[0].zone_id;
    const [code] = await buy(rink, "38");
    await scan(code);
    // 3.5 minutes late → billed as 4 whole minutes.
    await shiftSession(code, 123.5, -3.5);
    await scan(code);

    const before = env.qpay.invoices.size;
    const inv = await call(app, "POST", `/scanner/tickets/${code}/overtime/qpay`, { token: scanner.token });
    assert.equal(inv.status, 200, JSON.stringify(inv.json));
    assert.equal(inv.json.data.amount, 12000);
    assert.match(inv.json.data.qr_text, /^QR:inv-/);
    const inv2 = await call(app, "POST", `/scanner/tickets/${code}/overtime/qpay`, { token: scanner.token });
    assert.equal(inv2.json.data.qr_text, inv.json.data.qr_text);
    assert.equal(env.qpay.invoices.size, before + 1, "a second invoice was created");
    const invoiceId = inv.json.data.qr_text.slice(3);
    assert.equal(env.qpay.invoices.get(invoiceId)!.amount, 12000);

    const unpaid = await call(app, "GET", `/scanner/tickets/${code}/overtime/status`, { token: scanner.token });
    assert.equal(unpaid.json.data.status, "overdue");

    env.qpay.pay(invoiceId, 11000);
    const short = await call(app, "GET", `/scanner/tickets/${code}/overtime/status`, { token: scanner.token });
    assert.equal(short.json.data.status, "overdue", "underpayment settled the session");

    env.qpay.pay(invoiceId);
    const paid = await call(app, "GET", `/scanner/tickets/${code}/overtime/status`, { token: scanner.token });
    assert.equal(paid.json.data.status, "done");
    assert.equal(paid.json.data.overtime_paid_via, "qpay");
    assert.equal(await zoneSold(zone), 0);
  });

  describe("taking back a QPay invoice", () => {
    const late = async () => {
      const rink = await createRink();
      const [code] = await buy(rink, "38");
      await scan(code);
      await shiftSession(code, 122.5, -2.5);
      await scan(code);
      const inv = await call(app, "POST", `/scanner/tickets/${code}/overtime/qpay`, { token: scanner.token });
      assert.equal(inv.status, 200, JSON.stringify(inv.json));
      return { code, zone: rink.sizes[0].zone_id, invoiceId: inv.json.data.qr_text.slice(3) as string };
    };
    const post = (code: string, what: string) =>
      call(app, "POST", `/scanner/tickets/${code}/overtime/${what}`, { token: scanner.token });

    it("names the charge plainly, never after the event", async () => {
      const { invoiceId } = await late();
      const body = env.qpay.invoices.get(invoiceId)!.body;
      assert.equal(body.invoice_description, "Мөсөн гулгуур, хэтэрсэн 3 минут, Төв цэнгэлдэх хүрээлэн");
    });

    it("cancels at QPay, keeps the debt, and the next QR is a new invoice", async () => {
      const { code, zone, invoiceId } = await late();
      const first = env.qpay.invoices.get(invoiceId)!.body.sender_invoice_no;
      const res = await post(code, "qpay/cancel");
      assert.equal(res.status, 200, JSON.stringify(res.json));
      assert.equal(res.json.data.status, "overdue");
      assert.equal(res.json.data.overtime_amount, 9000);
      assert.ok(!env.qpay.invoices.has(invoiceId), "invoice still payable at QPay");
      assert.equal((await ticketRow(code)).overtime_invoice_id, null);
      assert.equal(await zoneSold(zone), 1, "pair released without payment");
      assert.equal((await post(code, "qpay/cancel")).status, 200, "cancelling twice is fine");

      const again = await post(code, "qpay");
      const id2 = again.json.data.qr_text.slice(3);
      assert.notEqual(id2, invoiceId);
      assert.notEqual(env.qpay.invoices.get(id2)!.body.sender_invoice_no, first);
      env.qpay.pay(id2);
      const paid = await call(app, "GET", `/scanner/tickets/${code}/overtime/status`, { token: scanner.token });
      assert.equal(paid.json.data.overtime_paid_via, "qpay");
    });

    it("paying cash takes the QR back first", async () => {
      const { code, zone, invoiceId } = await late();
      const res = await post(code, "cash");
      assert.equal(res.json.data.status, "done");
      assert.equal(res.json.data.overtime_paid_via, "cash");
      assert.ok(!env.qpay.invoices.has(invoiceId));
      assert.equal(await zoneSold(zone), 0);
    });

    it("money already sent by QPay wins over cancel and over cash", async () => {
      for (const what of ["qpay/cancel", "cash"]) {
        const { code, zone, invoiceId } = await late();
        env.qpay.pay(invoiceId);
        const res = await post(code, what);
        assert.equal(res.status, 200, what);
        assert.equal(res.json.data.status, "done", what);
        assert.equal(res.json.data.overtime_paid_via, "qpay", what);
        assert.equal(await zoneSold(zone), 0, what);
      }
    });

    it("a part payment blocks both until it is sorted out", async () => {
      const { code, invoiceId } = await late();
      env.qpay.pay(invoiceId, 4000);
      for (const what of ["qpay/cancel", "cash"]) {
        const res = await post(code, what);
        assert.equal(res.status, 409, what);
        assert.equal(res.json.error, "qpay_partly_paid", what);
      }
      assert.equal((await ticketRow(code)).status, "overdue");
    });

    it("when QPay is down cancel reports it, but cash still goes through", async () => {
      const { code, invoiceId } = await late();
      env.qpay.failCancel = true;
      try {
        const res = await post(code, "qpay/cancel");
        assert.equal(res.status, 502);
        assert.equal((await ticketRow(code)).overtime_invoice_id, invoiceId);
        const cash = await post(code, "cash");
        assert.equal(cash.json.data.overtime_paid_via, "cash");
      } finally {
        env.qpay.failCancel = false;
      }
    });

    it("needs rink staff", async () => {
      const { code } = await late();
      const anon = await call(app, "POST", `/scanner/tickets/${code}/overtime/qpay/cancel`);
      assert.equal(anon.status, 401);
    });
  });

  it("settles overtime from a signed QPay callback and rejects a forged one", async () => {
    const rink = await createRink();
    const [code] = await buy(rink, "38");
    await scan(code);
    await shiftSession(code, 121, -1);
    await scan(code);
    const inv = await call(app, "POST", `/scanner/tickets/${code}/overtime/qpay`, { token: scanner.token });
    const { id } = await ticketRow(code);
    env.qpay.pay(inv.json.data.qr_text.slice(3));

    const forged = await call(app, "POST", `/scanner/qpay-callback?ticket=${id}&sig=${"0".repeat(64)}`);
    assert.equal(forged.status, 401);
    assert.equal((await ticketRow(code)).status, "overdue");

    const { signTicket } = await import("../src/lib/qpay-signature");
    const real = await call(app, "POST", `/scanner/qpay-callback?ticket=${id}&sig=${signTicket(id, CALLBACK_SECRET)}`);
    assert.equal(real.status, 200, JSON.stringify(real.json));
    assert.equal(real.json.data.status, "done");
  });

  it("tells the scanner about unknown, voided and non-rink tickets", async () => {
    assert.equal((await scan("NS-DOESNOTEXIST000")).json.data.verdict, "not_found");

    const rink = await createRink();
    const [code] = await buy(rink, "38");
    await env.sql.query(`UPDATE public.venue_tickets SET status = 'void' WHERE code = $1`, [code]);
    assert.equal((await scan(code)).json.data.verdict, "voided");

    const { rows } = await env.sql.query(
      `SELECT t.code FROM public.venue_tickets t JOIN public.venue_orders o ON o.id = t.order_id
         JOIN public.events e ON e.id = o.event_id WHERE e.kind = 'event' LIMIT 1`,
    );
    assert.ok(rows[0], "backup has no match tickets to test with");
    assert.equal((await scan(rows[0].code)).json.data.verdict, "not_rink");
  });

  it("keeps the gate scanner from consuming a rink ticket", async () => {
    const rink = await createRink();
    const [code] = await buy(rink, "38");
    const gate = await call(app, "POST", "/kiosk/scan", { kiosk: true, body: { code } });
    assert.equal(gate.json.data.verdict, "wrong_event");
    assert.equal((await ticketRow(code)).status, "active");
  });

  it("expires a ticket bought on an earlier day and frees its pair", async () => {
    const rink = await createRink();
    const zone = rink.sizes[0].zone_id;
    const [code] = await buy(rink, "38");
    await legacy(code);
    await env.sql.query(
      `UPDATE public.venue_orders SET paid_at = now() - interval '1 day'
        WHERE id = (SELECT order_id FROM public.venue_tickets WHERE code = $1)`,
      [code],
    );
    const res = await scan(code);
    assert.equal(res.json.data.verdict, "expired");
    assert.equal(res.json.data.ticket.status, "void");
    assert.equal(await zoneSold(zone), 0);
    assert.equal((await scan(code)).json.data.verdict, "voided");
  });

  it("starts each old ticket of a multi-pair order separately", async () => {
    const rink = await createRink();
    const [a, b] = await buy(rink, "40", 2);
    await legacy(a, b);
    assert.equal((await scan(a)).json.data.verdict, "started");
    assert.equal((await ticketRow(b)).status, "valid");
    assert.equal((await scan(b)).json.data.verdict, "started");
  });
});

// ---------------------------------------------------------------- concurrency

describe("concurrent scans", () => {
  it("starts a ticket exactly once", async () => {
    const rink = await createRink();
    const [code] = await buy(rink, "38");
    await legacy(code);
    const results = await Promise.all(Array.from({ length: 10 }, () => scan(code)));
    const verdicts = results.map((r) => r.json.data?.verdict);
    assert.equal(verdicts.filter((v) => v === "started").length, 1, verdicts.join(","));
    assert.ok(verdicts.every((v) => v === "started" || v === "just_started"), verdicts.join(","));
  });

  it("ends a session and releases its pair exactly once", async () => {
    const rink = await createRink();
    const zone = rink.sizes[0].zone_id;
    const [code] = await buy(rink, "38");
    await scan(code);
    await shiftSession(code, 60, 60);
    const results = await Promise.all(Array.from({ length: 10 }, () => scan(code)));
    const verdicts = results.map((r) => r.json.data?.verdict);
    assert.equal(verdicts.filter((v) => v === "finished").length, 1, verdicts.join(","));
    assert.equal(await zoneSold(zone), 0);
  });

  it("settles cash exactly once", async () => {
    const rink = await createRink();
    const zone = rink.sizes[0].zone_id;
    const [code] = await buy(rink, "38");
    await scan(code);
    await shiftSession(code, 125, -5);
    await scan(code);
    await Promise.all(
      Array.from({ length: 8 }, () =>
        call(app, "POST", `/scanner/tickets/${code}/overtime/cash`, { token: scanner.token }),
      ),
    );
    assert.equal(await zoneSold(zone), 0);
    const { rows } = await env.sql.query(`SELECT sold FROM public.zones WHERE id = $1`, [zone]);
    assert.equal(rows[0].sold, 0);
  });
});

// ---------------------------------------------------------------- board

describe("who scanned", () => {
  it("names who let a skater in, who took the skates, and who took the cash", async () => {
    const rink = await createRink();
    const inBy = await makeUser("scanner");
    const outBy = await makeUser("scanner");
    const cashBy = await makeUser("admin");
    await env.sql.query(`UPDATE public.users SET full_name = 'Орох Бат' WHERE id = $1`, [inBy.id]);
    await env.sql.query(`UPDATE public.users SET full_name = 'Хураах Дорж' WHERE id = $1`, [outBy.id]);
    await env.sql.query(`UPDATE public.users SET full_name = '  ' WHERE id = $1`, [cashBy.id]);
    const [code] = await buy(rink, "38", 1, "88110077");
    await legacy(code);
    await scan(code, inBy.token);

    const live = await call(app, "GET", "/admin/rink/live", { token: admin.token });
    const on = live.json.data.active.find((s: { code: string }) => s.code === code);
    assert.equal(on.started_by_name, "Орох Бат");
    assert.equal(on.ended_by_name, null);

    const during = await call(app, "GET", `/admin/kiosk/scanned?q=${code}`, { token: admin.token });
    assert.equal(during.json.data.total, 1);
    assert.equal(during.json.data.rows[0].used_by_name, "Орох Бат");
    assert.equal(during.json.data.rows[0].returned_at, null);

    await shiftSession(code, 122.5, -2.5);
    await scan(code, outBy.token);
    await call(app, "POST", `/scanner/tickets/${code}/overtime/cash`, { token: cashBy.token });

    const after = await call(app, "GET", "/admin/rink/live", { token: admin.token });
    const done = after.json.data.done_today.find((s: { code: string }) => s.code === code);
    assert.equal(done.ended_by_name, "Хураах Дорж");
    assert.equal(done.settled_by_name, cashBy.phone.slice(1), "no name falls back to the sign-in phone");

    const list = await call(app, "GET", `/admin/kiosk/scanned?q=88110077&kind=rink`, { token: admin.token });
    const row = list.json.data.rows[0];
    assert.equal(row.code, code);
    assert.equal(row.kind, "rink");
    assert.equal(row.used_by_name, "Орох Бат");
    assert.equal(row.returned_by_name, "Хураах Дорж");
    assert.equal(row.settled_by_name, cashBy.phone.slice(1));
    assert.equal(row.overtime_amount, 9000);
    assert.ok(row.returned_at);
  });

  it("does not credit staff for a QPay payment", async () => {
    const rink = await createRink();
    const [code] = await buy(rink, "38");
    await scan(code);
    await shiftSession(code, 121, -1);
    await scan(code);
    const inv = await call(app, "POST", `/scanner/tickets/${code}/overtime/qpay`, { token: scanner.token });
    env.qpay.pay(inv.json.data.qr_text.slice(3));
    await call(app, "GET", `/scanner/tickets/${code}/overtime/status`, { token: scanner.token });
    const list = await call(app, "GET", `/admin/kiosk/scanned?q=${code}`, { token: admin.token });
    assert.equal(list.json.data.rows[0].overtime_paid_via, "qpay");
    assert.equal(list.json.data.rows[0].settled_by_name, null);
  });

  it("lists unscanned tickets nowhere, filters by event and kind, pages, and keeps rows of deleted staff", async () => {
    const rink = await createRink();
    const codes = await buy(rink, "38", 3);
    await legacy(...codes);
    const gone = await makeUser("scanner");
    await scan(codes[0], gone.token);
    await scan(codes[1]);
    const get = (qs: string) => call(app, "GET", `/admin/kiosk/scanned?eventId=${rink.id}${qs}`, { token: admin.token });
    const all = await get("");
    assert.equal(all.json.data.total, 2);
    assert.ok(!all.json.data.rows.some((r: { code: string }) => r.code === codes[2]));
    assert.equal((await get("&kind=event")).json.data.total, 0);
    const p1 = await get("&limit=1");
    const p2 = await get("&limit=1&offset=1");
    assert.equal(p1.json.data.total, 2);
    assert.notEqual(p1.json.data.rows[0].code, p2.json.data.rows[0].code);
    await env.sql.query(`DELETE FROM public.users WHERE id = $1`, [gone.id]);
    const left = await get("");
    assert.equal(left.json.data.total, 2);
    assert.equal(left.json.data.rows.find((r: { code: string }) => r.code === codes[0]).used_by_name, null);
    assert.equal((await call(app, "GET", "/admin/kiosk/scanned?eventId=nope", { token: admin.token })).json.data.total, 0);
    assert.equal((await call(app, "GET", "/admin/kiosk/scanned", { token: scanner.token })).status, 403);
  });

  it("records who let a gate ticket in, once", async () => {
    const { rows: ev } = await env.sql.query(
      `INSERT INTO public.events (title, kind, status, start_time, price, show_on_web, show_on_kiosk)
       VALUES ('Хаалга', 'event', 'upcoming', now() + interval '1 day', 0, false, true) RETURNING id`,
    );
    const { rows: zn } = await env.sql.query(
      `INSERT INTO public.zones (event_id, name_mn, name_en, price, capacity) VALUES ($1, 'VIP', 'VIP', 1000, 5) RETURNING id`,
      [ev[0].id],
    );
    const order = await call(app, "POST", "/kiosk/orders", {
      kiosk: true,
      body: { event_id: ev[0].id, items: [{ zone_id: zn[0].id, qty: 1 }], method: "card" },
    });
    const paid = await call(app, "POST", `/kiosk/orders/${order.json.data.order_id}/card-result`, { kiosk: true, body: { approved: true } });
    const code = paid.json.data.tickets[0].code;
    await env.sql.query(`UPDATE public.users SET full_name = 'Хаалгач' WHERE id = $1`, [admin.id]);
    const first = await call(app, "POST", "/admin/kiosk/scan", { token: admin.token, body: { code } });
    assert.equal(first.json.data.verdict, "admitted");
    const other = await makeUser("admin");
    const again = await call(app, "POST", "/admin/kiosk/scan", { token: other.token, body: { code } });
    assert.equal(again.json.data.verdict, "already_used");
    const list = await call(app, "GET", `/admin/kiosk/scanned?q=${code}&kind=event`, { token: admin.token });
    assert.equal(list.json.data.rows[0].used_by_name, "Хаалгач");
    assert.equal(list.json.data.rows[0].returned_at, null);
  });
});

describe("LED board", () => {
  it("shows only skaters on the ice, soonest first, by their day number", async () => {
    const rink = await createRink({ sizes: [{ size: "38", count: 10 }] });
    const [onTime, warn, late, done, notStarted] = await Promise.all([
      buy(rink, "38", 1, "99110001"),
      buy(rink, "38", 1, "99110002"),
      buy(rink, "38", 1, "99110003"),
      buy(rink, "38", 1, "99110004"),
      buy(rink, "38", 1, "99110005"),
    ]).then((x) => x.map((c) => c[0]));
    await legacy(notStarted);
    await shiftSession(onTime, 30, 90);
    await shiftSession(warn, 116, 4);
    await shiftSession(late, 126.5, -6.5);
    await shiftSession(done, 60, 60);
    await scan(done);

    const label = async (c: string) => String((await ticketRow(c)).day_no).padStart(3, "0");
    const mine = new Set([await label(onTime), await label(warn), await label(late), await label(done), await label(notStarted)]);
    const res = await call(app, "GET", "/scanner/board", { token: scanner.token });
    const rows = (res.json.data.rows as { number: string; status: string; remaining_minutes: number }[]).filter((r) =>
      mine.has(r.number),
    );
    assert.deepEqual(
      rows.map((r) => [r.number, r.status, r.remaining_minutes]),
      [
        [await label(late), "late", -7],
        [await label(warn), "warning", 4],
        [await label(onTime), "on_time", 90],
      ],
    );
    const raw = JSON.stringify(res.json);
    assert.ok(!raw.includes("phone"), "the board carries a phone field");
    for (const n of ["99110001", "99110002", "99110003", "99110004", "99110005"]) {
      assert.ok(!raw.includes(n) && !raw.includes(`99***${n.slice(5)}`), `phone ${n} on the board`);
    }
    assert.ok(notStarted);
  });
});

// ---------------------------------------------------------------- jobs

describe("tick job", () => {
  const tick = () =>
    call(app, "POST", "/internal/rink/tick", { headers: { "x-internal-secret": INTERNAL_SECRET } });

  it("needs the internal secret", async () => {
    assert.equal((await call(app, "POST", "/internal/rink/tick")).status, 401);
    assert.equal(
      (await call(app, "POST", "/internal/rink/tick", { headers: { "x-internal-secret": "nope" } })).status,
      401,
    );
  });

  it("texts a skater once, about 10 minutes before the end", async () => {
    const rink = await createRink({ sizes: [{ size: "38", count: 10 }] });
    const [soon] = await buy(rink, "38", 1, "88001100");
    const [later] = await buy(rink, "38", 1, "88001101");
    const [overdue] = await buy(rink, "38", 1, "88001102");
    for (const c of [soon, later, overdue]) await scan(c);
    await shiftSession(soon, 112, 8);
    await shiftSession(later, 100, 15);
    await shiftSession(overdue, 125, -5);
    await scan(overdue);

    const { lines } = await captureLogs(() => tick());
    const sms = lines.filter((l) => l.startsWith("[sms:dev]"));
    assert.equal(sms.filter((l) => l.includes("to=88001100")).length, 1, sms.join("\n"));
    assert.ok(!sms.some((l) => l.includes("to=88001101")), "texted 15 minutes early");
    assert.ok(!sms.some((l) => l.includes("to=88001102")), "texted an overdue session");
    assert.match(sms.find((l) => l.includes("to=88001100"))!, /8 минут үлдлээ/);

    const again = await captureLogs(() => tick());
    assert.ok(!again.lines.some((l) => l.includes("to=88001100")), "texted twice");
    assert.ok((await ticketRow(soon)).reminded_at);
  });

  it("retries a reminder whose SMS failed", async () => {
    const rink = await createRink();
    const [code] = await buy(rink, "38", 1, "88002200");
    await scan(code);
    await shiftSession(code, 115, 5);
    process.env.SMS_PROVIDER = "twilio"; // no credentials → the send throws
    const errors: string[] = [];
    const origErr = console.error;
    console.error = (...a: unknown[]) => errors.push(a.map(String).join(" "));
    try {
      const res = await tick();
      assert.ok(res.json.data.failed >= 1);
    } finally {
      console.error = origErr;
      process.env.SMS_PROVIDER = "dev";
    }
    assert.equal((await ticketRow(code)).reminded_at, null);
    assert.ok(errors.some((e) => e.includes("rink_reminder_failed")));
    const { lines } = await captureLogs(() => tick());
    assert.ok(lines.some((l) => l.includes("to=88002200")));
  });

  it("frees pairs of tickets never scanned on the day they were bought", async () => {
    const rink = await createRink({ sizes: [{ size: "38", count: 3 }] });
    const zone = rink.sizes[0].zone_id;
    const [old] = await buy(rink, "38");
    const [fresh] = await buy(rink, "38");
    await legacy(old, fresh);
    await env.sql.query(
      `UPDATE public.venue_orders SET paid_at = now() - interval '2 days'
        WHERE id = (SELECT order_id FROM public.venue_tickets WHERE code = $1)`,
      [old],
    );
    assert.equal(await zoneSold(zone), 2);
    const res = await tick();
    assert.ok(res.json.data.expired >= 1);
    assert.equal((await ticketRow(old)).status, "void");
    assert.equal((await ticketRow(fresh)).status, "valid");
    assert.equal(await zoneSold(zone), 1);
    await tick();
    assert.equal(await zoneSold(zone), 1, "expired twice");
  });
});

// ---------------------------------------------------------------- admin live

describe("admin live view", () => {
  it("splits sessions into on ice / owes / done today and sums overtime by method", async () => {
    const rink = await createRink({ sizes: [{ size: "38", count: 10 }] });
    const [onIce, owes, cash, qpay] = await Promise.all([
      buy(rink, "38", 1, "95000001"),
      buy(rink, "38", 1, "95000002"),
      buy(rink, "38", 1, "95000003"),
      buy(rink, "38", 1, "95000004"),
    ]).then((x) => x.map((c) => c[0]));
    for (const c of [onIce, owes, cash, qpay]) await scan(c);
    await shiftSession(owes, 122, -2);
    await shiftSession(cash, 123, -3);
    await shiftSession(qpay, 124, -4);
    for (const c of [owes, cash, qpay]) await scan(c);
    await call(app, "POST", `/scanner/tickets/${cash}/overtime/cash`, { token: scanner.token });
    const inv = await call(app, "POST", `/scanner/tickets/${qpay}/overtime/qpay`, { token: scanner.token });
    env.qpay.pay(inv.json.data.qr_text.slice(3));
    await call(app, "GET", `/scanner/tickets/${qpay}/overtime/status`, { token: scanner.token });

    const live = await call(app, "GET", "/admin/rink/live", { token: admin.token });
    assert.equal(live.status, 200);
    const d = live.json.data;
    const has = (list: { code: string }[], code: string) => list.some((s) => s.code === code);
    assert.ok(has(d.active, onIce));
    assert.ok(has(d.overdue, owes));
    assert.ok(has(d.done_today, cash) && has(d.done_today, qpay));
    assert.equal(d.overdue.find((s: { code: string }) => s.code === owes).phone, "95000002", "admin sees the full phone");
    assert.ok(d.totals.overtime_paid_cash >= 9000);
    assert.ok(d.totals.overtime_paid_qpay >= 12000);
    assert.ok(d.totals.sold_today >= 4);
    assert.equal(d.active.find((s: { code: string }) => s.code === onIce).payment_method, "card");
  });

  it("splits today's ticket sales into QPay and card", async () => {
    const before = (await call(app, "GET", "/admin/rink/live", { token: admin.token })).json.data.totals;
    const rink = await createRink({ sizes: [{ size: "38", count: 10, price: 15000 }, { size: "40", count: 10, price: 20000 }] });
    await buy(rink, "38", 2, "95100001");
    const order = await call(app, "POST", "/kiosk/orders", {
      kiosk: true,
      body: { event_id: rink.id, items: [{ zone_id: rink.sizes[1].zone_id, qty: 1 }], method: "qpay", buyer_phone: "95100002" },
    });
    const { rows } = await env.sql.query(`SELECT qpay_invoice_id FROM public.venue_orders WHERE id = $1`, [order.json.data.order_id]);
    env.qpay.pay(rows[0].qpay_invoice_id);
    const paid = await call(app, "GET", `/kiosk/orders/${order.json.data.order_id}/status`, { kiosk: true });
    const qpayCode = paid.json.data.tickets[0].code as string;
    // An unpaid QPay order counts nowhere.
    await call(app, "POST", "/kiosk/orders", {
      kiosk: true,
      body: { event_id: rink.id, items: [{ zone_id: rink.sizes[0].zone_id, qty: 1 }], method: "qpay", buyer_phone: "95100003" },
    });

    const live = await call(app, "GET", "/admin/rink/live", { token: admin.token });
    const t = live.json.data.totals;
    assert.equal(t.sales.card.count - before.sales.card.count, 2);
    assert.equal(t.sales.card.amount - before.sales.card.amount, 30000);
    assert.equal(t.sales.qpay.count - before.sales.qpay.count, 1);
    assert.equal(t.sales.qpay.amount - before.sales.qpay.amount, 20000);
    assert.equal(t.sold_today - before.sold_today, 3);

    await scan(qpayCode);
    const after = await call(app, "GET", "/admin/rink/live", { token: admin.token });
    assert.equal(after.json.data.active.find((s: { code: string }) => s.code === qpayCode).payment_method, "qpay");
  });
});

// ---------------------------------------------------------------- regressions

describe("overtime grace", () => {
  it("charges nothing up to 10 minutes late, then only the minutes after the 10", async () => {
    process.env.RINK_OVERTIME_GRACE_MINUTES = "10";
    try {
      const rink = await createRink({ sizes: [{ size: "38", count: 10 }] });
      const zone = rink.sizes.find((s) => s.size === "38")!;
      const [early, late] = await Promise.all([buy(rink, "38", 1, "95200001"), buy(rink, "38", 1, "95200002")]).then((x) => x.map((c) => c[0]));
      await shiftSession(early, 129.5, -9.5);
      await shiftSession(late, 134.5, -14.5);
      const a = await call(app, "POST", `/scanner/tickets/${early}/return`, { token: scanner.token });
      assert.equal(a.json.data.status, "done", "9.5 minutes late is free");
      assert.equal(a.json.data.overtime_amount, 0);
      const b = await call(app, "POST", `/scanner/tickets/${late}/return`, { token: scanner.token });
      assert.equal(b.json.data.status, "overdue");
      assert.equal(b.json.data.overtime_minutes, 15, "the real lateness is kept");
      assert.equal(b.json.data.overtime_amount, 5 * 3000, "only the 5 minutes after the grace are charged");
      const { rows } = await env.sql.query<{ sold: number }>(`SELECT sold FROM public.zones WHERE id = $1`, [zone.zone_id]);
      assert.equal(rows[0].sold, 1, "the free one's pair is back, the owing one's is still out");
    } finally {
      process.env.RINK_OVERTIME_GRACE_MINUTES = "0";
    }
  });
});

describe("admin day filter", () => {
  it("shows the money and the finished list of the chosen day, and refuses a bad date", async () => {
    const rink = await createRink({ sizes: [{ size: "38", count: 10 }] });
    const [code] = await buy(rink, "38", 1, "95100001");
    await call(app, "POST", `/scanner/tickets/${code}/return`, { token: scanner.token });
    // Move this sale and its end to yesterday.
    await env.sql.query(
      `UPDATE public.venue_orders SET paid_at = paid_at - interval '1 day'
        WHERE id = (SELECT order_id FROM public.venue_tickets WHERE code = $1)`,
      [code],
    );
    await env.sql.query(`UPDATE public.venue_tickets SET ended_at = ended_at - interval '1 day' WHERE code = $1`, [code]);
    const today = (await call(app, "GET", "/admin/rink/live", { token: admin.token })).json.data;
    const { rows } = await env.sql.query<{ d: string }>(
      `SELECT to_char((now() AT TIME ZONE 'Asia/Ulaanbaatar')::date - 1, 'YYYY-MM-DD') AS d`,
    );
    const y = (await call(app, "GET", `/admin/rink/live?date=${rows[0].d}`, { token: admin.token })).json.data;
    assert.equal(y.day, rows[0].d);
    assert.ok(y.done_today.some((s: { code: string }) => s.code === code));
    assert.ok(!today.done_today.some((s: { code: string }) => s.code === code));
    assert.ok(y.totals.sold_today >= 1);
    assert.equal((await call(app, "GET", "/admin/rink/live?date=2026-13-45", { token: admin.token })).status, 400);
    assert.equal((await call(app, "GET", "/admin/rink/live?date=nope", { token: admin.token })).status, 400);
  });
});

describe("time starts at purchase", () => {
  it("starts a kiosk ticket the moment it is paid, puts it on the board, and prints the end time", async () => {
    const rink = await createRink();
    const [code] = await buy(rink, "38", 1, "88220011");
    const t = await ticketRow(code);
    assert.equal(t.status, "active");
    assert.equal(t.started_by, null, "nobody let a kiosk buyer in");
    assert.equal(t.duration_minutes, 120);
    assert.equal((new Date(t.ends_at).getTime() - new Date(t.started_at).getTime()) / 60000, 120);
    const board = await call(app, "GET", "/scanner/board", { token: scanner.token });
    const label = String(t.day_no).padStart(3, "0");
    const row = board.json.data.rows.find((r: { number: string }) => r.number === label);
    assert.equal(row.remaining_minutes, 120);
    const jobs = await call(app, "GET", "/kiosk/print-jobs", { kiosk: true });
    const job = jobs.json.data.find((j: { tickets: { code: string }[] }) => j.tickets.some((x) => x.code === code));
    assert.ok(job, "the kiosk must still print an already-started ticket");
    assert.equal(job.tickets[0].ends_at, new Date(t.ends_at).toISOString());
  });

  it("hands the kiosk the end time with the paid order", async () => {
    const rink = await createRink();
    const order = await call(app, "POST", "/kiosk/orders", {
      kiosk: true,
      body: { event_id: rink.id, items: [{ zone_id: rink.sizes[0].zone_id, qty: 1 }], method: "card", buyer_phone: "99112234" },
    });
    const paid = await call(app, "POST", `/kiosk/orders/${order.json.data.order_id}/card-result`, {
      kiosk: true,
      body: { approved: true },
    });
    const tk = paid.json.data.tickets[0];
    assert.ok(tk.ends_at);
    const again = await call(app, "GET", `/kiosk/orders/${order.json.data.order_id}/status`, { kiosk: true });
    assert.equal(again.json.data.tickets[0].ends_at, tk.ends_at);
    assert.equal(again.json.data.tickets[0].number, tk.number);
  });

  it("never lets the kiosk take cash", async () => {
    const rink = await createRink();
    const res = await call(app, "POST", "/kiosk/orders", {
      kiosk: true,
      body: { event_id: rink.id, items: [{ zone_id: rink.sizes[0].zone_id, qty: 1 }], method: "cash", buyer_phone: "99112234" },
    });
    assert.equal(res.status, 400);
  });
});

// ---------------------------------------------------------------- cashier (Касс)

describe("cashier", () => {
  type Sale = {
    order_id: string;
    status: string;
    method: string;
    amount: number;
    size: string;
    hours: number;
    qr_text: string | null;
    phone_masked: string | null;
    ticket: { code: string; number: string; status: string; started_at: string; ends_at: string; duration_minutes: number } | null;
  };
  const sell = (body: Record<string, unknown>, token = scanner.token) =>
    call(app, "POST", "/scanner/cashier/sales", { token, body });

  async function cashierRink(over: Partial<Record<string, unknown>> = {}) {
    return createRink({
      sizes: [
        { size: "38", count: 5, price: 15000 },
        { size: "40", count: 1, price: 20000 },
      ],
      ...over,
    });
  }
  const zoneOf = (rink: Rink, size: string) => rink.sizes.find((s) => s.size === size)!.zone_id;

  it("is for scanners and admins only", async () => {
    await cashierRink();
    assert.equal((await call(app, "GET", "/scanner/cashier", { token: customer.token })).status, 403);
    assert.equal((await call(app, "GET", "/scanner/cashier")).status, 401);
    assert.equal((await call(app, "GET", "/scanner/cashier", { token: admin.token })).status, 200);
  });

  it("hands the admin every ticket sold in a span for the Excel file, without phones", async () => {
    const rink = await cashierRink();
    const [kioskCode] = await buy(rink, "38", 1, "95100002");
    const sold = await sell({ phone: "88334456", zone_id: zoneOf(rink, "40"), hours: 3, method: "cash" });
    const cashCode = (sold.json.data as Sale).ticket!.code;
    const { rows: d } = await env.sql.query<{ today: string; y: string }>(
      `SELECT to_char((now() AT TIME ZONE 'Asia/Ulaanbaatar')::date, 'YYYY-MM-DD') AS today,
              to_char((now() AT TIME ZONE 'Asia/Ulaanbaatar')::date - 1, 'YYYY-MM-DD') AS y`,
    );
    const { today, y } = d[0];
    const res = await call(app, "GET", `/admin/rink/export?from=${y}&to=${today}`, { token: admin.token });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(res.json.data.from, y);
    const rows = res.json.data.rows as Record<string, unknown>[];
    const k = rows.find((r) => r.code === kioskCode)!;
    const c = rows.find((r) => r.code === cashCode)!;
    assert.ok(k && c);
    assert.deepEqual(
      [k.sale_day, k.channel, k.size, k.price, k.payment_method, k.sold_by_name, k.status],
      [today, "kiosk", "38", 15000, "card", null, "active"],
    );
    assert.deepEqual([c.channel, c.size, c.hours, c.price, c.payment_method], ["cashier", "40", 3, 30000, "cash"]);
    assert.ok(c.sold_by_name, "the cashier who sold it");
    assert.ok(rows.every((r) => !("phone" in r) && !JSON.stringify(r).includes("8833")), "no phones in the file");
    // Only yesterday: today's sales are not in it.
    const old = await call(app, "GET", `/admin/rink/export?from=${y}&to=${y}`, { token: admin.token });
    assert.ok(!old.json.data.rows.some((r: { code: string }) => r.code === kioskCode));
    for (const q of ["from=2026-13-01&to=2026-12-01", `from=${today}&to=${y}`, "from=2025-01-01&to=2026-12-31", "from=x&to=y"]) {
      assert.equal((await call(app, "GET", `/admin/rink/export?${q}`, { token: admin.token })).status, 400, q);
    }
    assert.equal((await call(app, "GET", `/admin/rink/export?from=${today}&to=${today}`, { token: scanner.token })).status, 403);
  });

  it("offers the newest rink on sale with each size's hourly price and pairs left", async () => {
    const rink = await cashierRink();
    const res = await call(app, "GET", "/scanner/cashier", { token: scanner.token });
    assert.equal(res.status, 200);
    const d = res.json.data;
    assert.equal(d.rink.id, rink.id);
    assert.equal(d.rink.overtime_per_minute, 3000);
    assert.deepEqual(
      d.sizes.map((s: { size: string; price: number; available: number }) => [s.size, s.price, s.available]),
      [["38", 15000, 5], ["40", 20000, 1]],
    );
    assert.equal(d.min_hours, 1);
    assert.ok(d.max_hours >= 3);
  });

  it("sells one hour at half the two-hour price", async () => {
    const rink = await cashierRink();
    await env.sql.query("UPDATE public.events SET rink_duration_minutes = 120 WHERE id = $1", [rink.id]);
    const res = await sell({ phone: "88334454", zone_id: zoneOf(rink, "38"), hours: 1, method: "cash" });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(res.json.data.amount, 7500);
    assert.equal((await ticketRow(res.json.data.ticket.code)).duration_minutes, 60);
  });

  it("sells for cash: the size price is for the set time, hours pro rata, starts the time now, numbers it, and texts the number", async () => {
    const rink = await cashierRink();
    const { lines, result: res } = await captureLogs(() =>
      sell({ phone: "+976 8833-4455", zone_id: zoneOf(rink, "40"), hours: 3, method: "cash" }),
    );
    assert.equal(res.status, 200, JSON.stringify(res.json));
    const sale = res.json.data as Sale;
    assert.equal(sale.status, "paid");
    assert.equal(sale.method, "cash");
    assert.equal(sale.amount, 30000);
    assert.equal(sale.size, "40");
    assert.equal(sale.hours, 3);
    assert.equal(sale.phone_masked, "88***455");
    assert.ok(sale.ticket);
    assert.equal(sale.ticket!.status, "active");
    assert.equal(sale.ticket!.duration_minutes, 180);
    assert.equal((new Date(sale.ticket!.ends_at).getTime() - new Date(sale.ticket!.started_at).getTime()) / 60000, 180);
    assert.match(sale.ticket!.number, /^\d{3}$/);

    const t = await ticketRow(sale.ticket!.code);
    assert.equal(t.started_by, scanner.id, "the cashier is who let them in");
    assert.equal(t.duration_minutes, 180);
    const { rows } = await env.sql.query(
      `SELECT channel, sold_by, payment_method, buyer_phone, total FROM public.venue_orders WHERE id = $1`,
      [sale.order_id],
    );
    assert.deepEqual(rows[0], { channel: "cashier", sold_by: scanner.id, payment_method: "cash", buyer_phone: "88334455", total: 30000 });
    assert.equal(await zoneSold(zoneOf(rink, "40")), 1);

    const sms = lines.filter((l) => l.startsWith("[sms:dev]") && l.includes("to=88334455"));
    assert.equal(sms.length, 1, lines.join("\n"));
    assert.ok(sms[0].includes(`дугаар ${sale.ticket!.number}`), sms[0]);
    assert.match(sms[0], /\d\d:\d\d-д дуусна/);

    const board = await call(app, "GET", "/scanner/board", { token: scanner.token });
    const row = board.json.data.rows.find((r: { number: string }) => r.number === sale.ticket!.number);
    assert.equal(row.remaining_minutes, 180);
    assert.equal(row.size, "40");
  });

  it("sells several pairs of one size in one sale: a ticket and number each, one total, one SMS", async () => {
    const rink = await cashierRink();
    const { lines, result: res } = await captureLogs(() =>
      sell({ phone: "88334477", zone_id: zoneOf(rink, "38"), hours: 3, qty: 3, method: "cash" }),
    );
    assert.equal(res.status, 200, JSON.stringify(res.json));
    const sale = res.json.data as Sale & { qty: number; tickets: NonNullable<Sale["ticket"]>[] };
    assert.equal(sale.qty, 3);
    assert.equal(sale.amount, 3 * 22500);
    assert.equal(sale.tickets.length, 3);
    assert.equal(sale.ticket!.code, sale.tickets[0].code);
    const nums = sale.tickets.map((t) => Number(t.number));
    assert.deepEqual(nums, [nums[0], nums[0] + 1, nums[0] + 2], "consecutive numbers");
    assert.ok(sale.tickets.every((t) => t.status === "active" && t.duration_minutes === 180));
    assert.equal(await zoneSold(zoneOf(rink, "38")), 3);
    const sms = lines.filter((l) => l.startsWith("[sms:dev]") && l.includes("to=88334477"));
    assert.equal(sms.length, 1, lines.join("\n"));
    assert.ok(sms[0].includes(`дугаар ${sale.tickets.map((t) => t.number).join(", ")}.`), sms[0]);

    // One reminder for the group, not one per pair.
    await env.sql.query(
      `UPDATE public.venue_tickets SET ends_at = now() + interval '8 minutes 30 seconds' WHERE order_id = $1`,
      [sale.order_id],
    );
    const { lines: rl } = await captureLogs(() => rinkLib.sendRinkReminders());
    assert.equal(rl.filter((l) => l.startsWith("[sms:dev]") && l.includes("to=88334477")).length, 1, rl.join("\n"));
    const { rows: reminded } = await env.sql.query<{ n: string }>(
      `SELECT count(*) AS n FROM public.venue_tickets WHERE order_id = $1 AND reminded_at IS NOT NULL`,
      [sale.order_id],
    );
    assert.equal(Number(reminded[0].n), 3);

    // More than the shelf holds, or more than 10: refused, nothing taken.
    assert.equal((await sell({ phone: "88334478", zone_id: zoneOf(rink, "40"), hours: 2, qty: 2, method: "cash" })).status, 409);
    assert.equal((await sell({ phone: "88334478", zone_id: zoneOf(rink, "38"), hours: 2, qty: 11, method: "cash" })).status, 400);
    assert.equal(await zoneSold(zoneOf(rink, "40")), 0);
  });

  it("sells by card the same way, with no terminal link", async () => {
    const rink = await cashierRink();
    const res = await sell({ phone: "88334456", zone_id: zoneOf(rink, "38"), hours: 2, method: "card" });
    const sale = res.json.data as Sale;
    assert.equal(sale.status, "paid");
    assert.equal(sale.method, "card");
    assert.equal(sale.amount, 15000);
    assert.equal(sale.ticket!.duration_minutes, 120);
  });

  it("sells by QPay: a QR first, the ticket once paid, and the bank sees the size and hours", async () => {
    const rink = await cashierRink();
    const res = await sell({ phone: "88334457", zone_id: zoneOf(rink, "38"), hours: 2, method: "qpay" });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    const sale = res.json.data as Sale;
    assert.equal(sale.status, "pending");
    assert.equal(sale.amount, 15000);
    assert.ok(sale.qr_text);
    assert.equal(sale.ticket, null);
    assert.equal(await zoneSold(zoneOf(rink, "38")), 1, "the pair is held while the QR is open");

    const { rows } = await env.sql.query(`SELECT qpay_invoice_id FROM public.venue_orders WHERE id = $1`, [sale.order_id]);
    const inv = env.qpay.invoices.get(rows[0].qpay_invoice_id)!;
    assert.equal(inv.amount, 15000);
    const desc = JSON.stringify(inv.body);
    assert.ok(desc.includes("Мөсөн гулгуур, размер 38, 2 цаг"), desc);
    assert.ok(!desc.includes(rink.id));

    const waiting = await call(app, "GET", `/scanner/cashier/sales/${sale.order_id}`, { token: scanner.token });
    assert.equal(waiting.json.data.status, "pending");
    assert.equal(waiting.json.data.ticket, null);

    env.qpay.pay(rows[0].qpay_invoice_id);
    const paid = await call(app, "GET", `/scanner/cashier/sales/${sale.order_id}`, { token: scanner.token });
    assert.equal(paid.json.data.status, "paid");
    assert.equal(paid.json.data.qr_text, null);
    assert.equal(paid.json.data.ticket.status, "active");
    assert.equal(paid.json.data.ticket.duration_minutes, 120);
    const again = await call(app, "GET", `/scanner/cashier/sales/${sale.order_id}`, { token: scanner.token });
    assert.equal(again.json.data.ticket.code, paid.json.data.ticket.code, "paid once, one ticket");
    const { rows: n } = await env.sql.query(
      `SELECT count(*)::int AS n FROM public.venue_tickets WHERE order_id = $1`,
      [sale.order_id],
    );
    assert.equal(n[0].n, 1);
  });

  it("a QPay sale carries its e-barimt; one QPay could not issue at first follows; POS and cash carry none", async () => {
    const rink = await cashierRink();
    const poll = async (id: string) => (await call(app, "GET", `/scanner/cashier/sales/${id}`, { token: scanner.token })).json.data;
    const invoice = async (id: string) =>
      (await env.sql.query(`SELECT qpay_invoice_id FROM public.venue_orders WHERE id = $1`, [id])).rows[0].qpay_invoice_id as string;
    try {
      env.qpay.ebarimt = true;
      const a = (await sell({ phone: "88334495", zone_id: zoneOf(rink, "38"), hours: 1, method: "qpay" })).json.data;
      assert.equal(a.ebarimt, null);
      const inv = await invoice(a.order_id);
      env.qpay.pay(inv);
      const paid = await poll(a.order_id);
      assert.equal(paid.status, "paid");
      assert.deepEqual([paid.ebarimt.qr_data, paid.ebarimt.lottery, paid.ebarimt.ddtd], [`EBQR:pay-${inv}`, "AB 12345678", `eb-pay-${inv}`]);

      env.qpay.ebarimt = false;
      const b = (await sell({ phone: "88334496", zone_id: zoneOf(rink, "38"), hours: 1, method: "qpay" })).json.data;
      env.qpay.pay(await invoice(b.order_id));
      const first = await poll(b.order_id);
      assert.deepEqual([first.status, first.ebarimt], ["paid", null], "the sale stands without it");
      env.qpay.ebarimt = true;
      assert.equal((await poll(b.order_id)).ebarimt, null, "not asked twice at once");
      await env.sql.query(`UPDATE public.venue_orders SET paid_at = paid_at - interval '11 seconds' WHERE id = $1`, [b.order_id]);
      assert.equal((await poll(b.order_id)).ebarimt.lottery, "AB 12345678");

      for (const method of ["card", "cash"]) {
        const c = (await sell({ phone: "88334497", zone_id: zoneOf(rink, "38"), hours: 1, method })).json.data;
        assert.deepEqual([c.status, c.ebarimt], ["paid", null]);
      }
    } finally {
      env.qpay.ebarimt = false;
    }
  });

  it("takes a bank transfer: paid at once, counted apart, never mixed with cash or sold at the kiosk", async () => {
    const rink = await cashierRink();
    const zone = zoneOf(rink, "38");
    const live = async () => (await call(app, "GET", "/admin/rink/live", { token: admin.token })).json.data.totals;
    const before = await live();
    const res = await sell({ phone: "88335599", zone_id: zone, hours: 2, qty: 2, method: "transfer" });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    const s = res.json.data;
    assert.deepEqual([s.status, s.method, s.amount, s.qr_text, s.ebarimt], ["paid", "transfer", 30000, null, null]);
    assert.ok(s.tickets.every((t: { number: string; status: string }) => t.number && t.status === "active"));
    const after = await live();
    assert.deepEqual(after.sales.transfer, { count: before.sales.transfer.count + 2, amount: before.sales.transfer.amount + 30000 });
    for (const k of ["qpay", "card", "pos", "cash"]) assert.deepEqual(after.sales[k], before.sales[k], k);

    // Refunded: shown as a transfer, and out of the day's money.
    const found = await call(app, "GET", `/scanner/cashier/refund/${Number(s.ticket.number)}`, { token: scanner.token });
    assert.deepEqual([found.json.data.payment_method, found.json.data.amount], ["transfer", 15000]);
    await call(app, "POST", "/scanner/cashier/refund", { token: scanner.token, body: { code: s.ticket.code } });
    assert.equal((await live()).sales.transfer.amount, before.sales.transfer.amount + 15000);

    const sold = await zoneSold(zone);
    assert.equal((await sell({ phone: "88335599", zone_id: zone, hours: 2, method: "transfer", cash_amount: 5000 })).status, 400);
    const kiosk = await call(app, "POST", "/kiosk/orders", {
      kiosk: true,
      body: { event_id: rink.id, items: [{ zone_id: zone, qty: 1 }], method: "transfer", buyer_phone: "99112234" },
    });
    assert.equal(kiosk.status, 400);
    assert.equal(await zoneSold(zone), sold);
  });

  it("sells the sled + skating package: each half starts with its own scan", async () => {
    const rink = await cashierRink();
    const zone = zoneOf(rink, "38");
    const day = async () => (await env.sql.query(`SELECT to_char((now() AT TIME ZONE 'Asia/Ulaanbaatar')::date, 'YYYY-MM-DD') AS d`)).rows[0].d;
    const board = async () => (await call(app, "GET", "/scanner/board", { token: scanner.token })).json.data.rows.map((r: { number: string }) => r.number);
    const get = async (code: string) => (await call(app, "GET", `/scanner/tickets/${code}`, { token: scanner.token })).json.data;
    const act = (path: string, body?: unknown) => call(app, "POST", path, { token: scanner.token, body: body ?? {} });
    const mins = (iso: string) => Math.round((new Date(iso).getTime() - Date.now()) / 60_000);

    const info = (await call(app, "GET", "/scanner/cashier", { token: scanner.token })).json.data;
    assert.deepEqual([info.package.price, info.package.sled_hours, info.package.skate_hours], [20000, 1, 2]);

    const lines: string[] = [];
    const log = console.log;
    console.log = (...a: unknown[]) => void lines.push(a.join(" "));
    let res;
    try {
      // `hours` is ignored: the package has its own.
      res = await sell({ phone: "88335588", zone_id: zone, hours: 5, package: true, qty: 2, method: "card", cash_amount: 10000 });
    } finally {
      console.log = log;
    }
    assert.equal(res.status, 200, JSON.stringify(res.json));
    const s = res.json.data;
    assert.deepEqual([s.status, s.amount, s.cash_amount, s.package, s.hours, s.tickets.length], ["paid", 40000, 10000, true, 2, 2]);
    assert.equal(await zoneSold(zone), 2, "the skates are kept from the sale on");
    const [a, b] = s.tickets;
    assert.deepEqual([a.status, a.package, a.ends_at, a.sled_ends_at, a.duration_minutes], ["valid", true, null, null, 120]);
    const sms = lines.filter((l) => l.startsWith("[sms:dev]") && l.includes("88335588"));
    assert.equal(sms.length, 1, lines.join("\n"));
    assert.ok(sms[0].includes(`${a.number}, ${b.number}`) && /уншуулахад цаг тань эхэлнэ/.test(sms[0]), sms[0]);

    // Not started: on no board, and "Буцааж өгсөн" cannot lose the skating.
    assert.ok(!(await board()).includes(a.number));
    const live = (await call(app, "GET", "/scanner/cashier/live", { token: scanner.token })).json.data.tickets;
    assert.ok(live.find((t: { code: string }) => t.code === a.code)?.package);
    const back = await act(`/scanner/tickets/${a.code}/return`);
    assert.deepEqual([back.status, back.json.error], [409, "package_not_started"]);

    // The sled desk: its own role, which gets nowhere else.
    const sledUser = await makeUser("sled");
    const sled = (method: string, path: string, token = sledUser.token) => call(app, method, `/scanner/sled${path}`, { token });
    for (const [m, p] of [["GET", "/scanner/cashier"], ["GET", "/scanner/cashier/live"], ["GET", `/scanner/tickets/${a.code}`], ["GET", "/scanner/board"], ["GET", "/admin/rink/live"]]) {
      assert.equal((await call(app, m, p, { token: sledUser.token })).status, 403, p);
    }
    assert.equal((await call(app, "POST", "/scanner/scan", { token: sledUser.token, body: { code: a.code } })).status, 403);
    assert.equal((await sled("GET", "/live", customer.token)).status, 403);
    assert.equal((await sled("GET", "/live", scanner.token)).status, 200);
    const codes = async (k: "out" | "waiting") => (await sled("GET", "/live")).json.data[k].map((t: { code: string }) => t.code);
    assert.ok((await codes("waiting")).includes(a.code) && !(await codes("out")).includes(a.code));
    assert.deepEqual(Object.keys((await sled("GET", `/tickets/${a.code}`)).json.data).sort(), ["code", "ends_at", "minutes", "number", "phone", "returned_at", "state"], "nothing but the sled");
    assert.equal((await sled("POST", `/tickets/${a.code}/return`)).json.error, "sled_not_out");

    const out = (await sled("POST", `/tickets/${a.code}/give`)).json.data;
    assert.deepEqual([out.state, mins(out.ends_at)], ["out", 60]);
    await env.sql.query(`UPDATE public.venue_tickets SET sled_ends_at = now() + interval '30 minutes' WHERE code = $1`, [a.code]);
    assert.equal(mins((await sled("POST", `/tickets/${a.code}/give`)).json.data.ends_at), 30, "the hour starts once");
    assert.ok((await codes("out")).includes(a.code));
    assert.ok(!(await board()).includes(a.number), "a sled is never on the LED");
    assert.equal((await get(a.code)).status, "valid", "the skating has not started");
    assert.equal((await sled("POST", `/tickets/${a.code}/return`)).json.data.state, "returned");
    assert.equal((await sled("POST", `/tickets/${a.code}/give`)).json.data.state, "returned", "one sled per ticket");
    assert.ok(!(await codes("out")).includes(a.code) && !(await codes("waiting")).includes(a.code));
    // The other one keeps its sled past the hour, and still gets its skating.
    await sled("POST", `/tickets/${b.code}/give`);
    await env.sql.query(`UPDATE public.venue_tickets SET sled_ends_at = now() - interval '20 minutes' WHERE code = $1`, [b.code]);
    assert.ok((await codes("out")).includes(b.code));

    // Scanned at the rink: a full 2 hours from now.
    const scan = await act("/scanner/scan", { code: a.code });
    assert.equal(scan.json.data.verdict, "started");
    assert.equal(mins(scan.json.data.ticket.ends_at), 120);
    assert.ok((await board()).includes(a.number));
    assert.ok(!(await board()).includes(b.number));
    assert.equal((await act("/scanner/scan", { code: a.code })).json.data.verdict, "just_started", "the 2 hours start once");

    // Used in part: no whole refund, for the one skating or the one whose sled went out.
    for (const t of [a, b]) {
      const r = await act("/scanner/cashier/refund", { code: t.code });
      assert.deepEqual([r.status, r.json.error], [409, "refund_sled_used"]);
    }
    await act(`/scanner/tickets/${a.code}/return`);
    assert.equal((await get(a.code)).status, "done");
    assert.equal(await zoneSold(zone), 1);

    // A fresh one is refunded whole; Excel tells packages apart.
    const c = (await sell({ phone: "88335588", zone_id: zone, hours: 2, package: true, method: "cash" })).json.data.ticket;
    assert.equal((await act("/scanner/cashier/refund", { code: c.code })).json.data.amount, 20000);
    assert.equal((await sled("POST", `/tickets/${c.code}/give`)).json.error, "sled_void", "refunded: no sled");
    const d = await day();
    const file = (await call(app, "GET", `/admin/rink/export?from=${d}&to=${d}`, { token: admin.token })).json.data;
    const row = file.rows.find((r: { code: string }) => r.code === a.code);
    assert.deepEqual([row.package, row.price, row.hours, row.cash_part], [true, 20000, 2, 5000]);
    assert.equal(file.refunds.find((r: { code: string }) => r.code === c.code).package, true);
    const plain = (await sell({ phone: "88335588", zone_id: zone, hours: 2, method: "cash" })).json.data;
    assert.deepEqual([plain.package, plain.amount, plain.ticket.status, plain.ticket.sled_ends_at], [false, 15000, "active", null]);
    assert.equal((await sled("GET", `/tickets/${plain.ticket.code}`)).json.error, "no_sled");

  });

  it("sells the package at the kiosk, next to plain hours of the same size", async () => {
    const rink = await cashierRink();
    const zone = zoneOf(rink, "38");
    const listed = (await call(app, "GET", "/kiosk/events", { kiosk: true })).json.data.find((e: { id: string }) => e.id === rink.id);
    assert.deepEqual(listed.rink_package, { price: 20000, sled_hours: 1, skate_hours: 2 });

    const lines: string[] = [];
    const log = console.log;
    console.log = (...a: unknown[]) => void lines.push(a.join(" "));
    let order, paid;
    try {
      // The same size as plain 2 hours, and twice as a package (its `hours` is ignored).
      order = await call(app, "POST", "/kiosk/orders", {
        kiosk: true,
        body: {
          event_id: rink.id,
          items: [{ zone_id: zone, qty: 1, hours: 2 }, { zone_id: zone, qty: 2, hours: 5, package: true }],
          method: "card",
          buyer_phone: "99112277",
        },
      });
      assert.equal(order.status, 200, JSON.stringify(order.json));
      assert.equal(order.json.data.total, 15000 + 2 * 20000);
      paid = await call(app, "POST", `/kiosk/orders/${order.json.data.order_id}/card-result`, { kiosk: true, body: { approved: true } });
    } finally {
      console.log = log;
    }
    assert.ok(!lines.some((l) => l.includes("99112277")), "the kiosk sends no SMS at the sale");

    type Out = { code: string; number?: string; ends_at?: string | null; package?: boolean };
    const status = await call(app, "GET", `/kiosk/orders/${order.json.data.order_id}/status`, { kiosk: true });
    for (const view of [paid.json.data.tickets, status.json.data.tickets] as Out[][]) {
      assert.equal(view.length, 3);
      assert.ok(view.every((t) => /^\d{3}$/.test(t.number ?? "")), "every ticket has its number, packages too");
      assert.deepEqual(view.map((t) => [t.package === true, !!t.ends_at]).sort(), [[false, true], [true, false], [true, false]]);
    }
    const tickets = paid.json.data.tickets as Out[];
    const plain = tickets.find((t) => !t.package)!;
    const [a, b] = tickets.filter((t) => t.package);

    const jobs = await call(app, "GET", "/kiosk/print-jobs", { kiosk: true });
    const job = jobs.json.data.find((j: { order_id: string }) => j.order_id === order.json.data.order_id);
    const printed = (code: string) => {
      const t = job.tickets.find((x: Out) => x.code === code);
      return [t.unit_price, t.duration_minutes, t.sled_minutes, !!t.ends_at];
    };
    assert.deepEqual(printed(plain.code), [15000, 120, null, true]);
    assert.deepEqual(printed(a.code), [20000, 120, 60, false]);
    assert.deepEqual(job.items.map((i: { sled_hours?: number; hours: number }) => [i.hours, i.sled_hours ?? null]), [[2, null], [2, 1]]);

    // Only the plain one is on the board; the admin names the kiosk.
    const board = (await call(app, "GET", "/scanner/board", { token: scanner.token })).json.data.rows.map((r: { number: string }) => r.number);
    assert.ok(board.includes(plain.number) && !board.includes(a.number));
    const live = (await call(app, "GET", "/admin/rink/live", { token: admin.token })).json.data;
    const seen = [...live.active, ...live.waiting].filter((s: Out) => tickets.some((t) => t.code === s.code));
    assert.deepEqual(seen.map((s: { channel: string }) => s.channel), ["kiosk", "kiosk", "kiosk"]);

    // The sled desk and the rink take it like the Касс's.
    const given = await call(app, "POST", `/scanner/sled/tickets/${a.code}/give`, { token: scanner.token, body: {} });
    assert.equal(given.json.data?.state, "out", JSON.stringify(given.json));
    assert.equal((await scan(a.code)).json.data.verdict, "started");

    // Each ticket gives back its own price, and the Excel prices them so.
    const back = async (code: string) => (await call(app, "POST", "/scanner/cashier/refund", { token: scanner.token, body: { code } })).json;
    assert.equal((await back(a.code)).error, "refund_sled_used");
    const d = (await env.sql.query(`SELECT to_char((now() AT TIME ZONE 'Asia/Ulaanbaatar')::date, 'YYYY-MM-DD') AS d`)).rows[0].d;
    const rows = (await call(app, "GET", `/admin/rink/export?from=${d}&to=${d}`, { token: admin.token })).json.data.rows;
    const priced = tickets.map((t) => rows.find((r: Out) => r.code === t.code)).map((r) => [r.package, r.price]);
    assert.deepEqual(priced.sort(), [[false, 15000], [true, 20000], [true, 20000]]);
    assert.equal((await back(b.code)).data.amount, 20000);
    assert.equal((await back(plain.code)).data.amount, 15000);
  });

  describe("refund by the day's number", () => {
    const find = (n: string | number, token = scanner.token) =>
      call(app, "GET", `/scanner/cashier/refund/${Number(n)}`, { token });
    const refund = (code: string, token = scanner.token) =>
      call(app, "POST", "/scanner/cashier/refund", { token, body: { code } });
    const liveNow = async () => (await call(app, "GET", "/admin/rink/live", { token: admin.token })).json.data;
    const exported = async (key: "rows" | "refunds" = "rows") => {
      const { rows } = await env.sql.query(`SELECT to_char((now() AT TIME ZONE 'Asia/Ulaanbaatar')::date, 'YYYY-MM-DD') AS d`);
      return (await call(app, "GET", `/admin/rink/export?from=${rows[0].d}&to=${rows[0].d}`, { token: admin.token })).json.data[key];
    };

    it("voids the ticket, frees the pair, leaves the board and the day's money, and names who did it", async () => {
      const rink = await cashierRink();
      const zone = zoneOf(rink, "38");
      const before = await liveNow();
      const t = (await sell({ phone: "88335501", zone_id: zone, hours: 2, method: "cash" })).json.data.ticket;
      assert.equal(await zoneSold(zone), 1);
      const found = await find(t.number);
      assert.equal(found.status, 200, JSON.stringify(found.json));
      const f = found.json.data;
      assert.deepEqual([f.ticket.code, f.amount, f.cash_part, f.payment_method, f.channel, f.blocked], [t.code, 15000, 0, "cash", "cashier", null]);
      assert.equal(await zoneSold(zone), 1, "looking changes nothing");

      const done = await refund(t.code);
      assert.equal(done.status, 200, JSON.stringify(done.json));
      assert.deepEqual([done.json.data.blocked, done.json.data.amount, done.json.data.ticket.status], ["refunded", 15000, "void"]);
      assert.equal(await zoneSold(zone), 0);
      const row = await ticketRow(t.code);
      assert.ok(row.refunded_at && row.refunded_by);

      const after = await liveNow();
      assert.equal(after.totals.sold_today, before.totals.sold_today);
      assert.deepEqual(after.totals.sales, before.totals.sales);
      assert.equal(after.totals.refunds.count, before.totals.refunds.count + 1);
      assert.equal(after.totals.refunds.amount, before.totals.refunds.amount + 15000);
      assert.equal(after.refunded[0].code, t.code);
      assert.ok(after.refunded[0].refunded_by_name);
      assert.ok(!after.active.some((x: { code: string }) => x.code === t.code));
      const board = await call(app, "GET", "/scanner/board", { token: scanner.token });
      assert.ok(!board.json.data.rows.some((x: { number: string }) => x.number === t.number));
      assert.ok(!(await exported()).some((x: { code: string }) => x.code === t.code));
      const listed = (await exported("refunds")).find((x: { code: string }) => x.code === t.code);
      assert.deepEqual([listed.amount, listed.payment_method, listed.channel, listed.hours], [15000, "cash", "cashier", 2]);
      assert.ok(listed.refunded_by_name);
      assert.equal((await scan(t.code)).json.data.verdict, "voided");
    });

    it("refunds once, even pressed twice at the same time", async () => {
      const rink = await cashierRink();
      const zone = zoneOf(rink, "38");
      const s = (await sell({ phone: "88335502", zone_id: zone, hours: 1, qty: 2, method: "card" })).json.data;
      const res = await Promise.all([refund(s.tickets[0].code), refund(s.tickets[0].code)]);
      assert.deepEqual(res.map((r) => r.status).sort(), [200, 409]);
      assert.equal(await zoneSold(zone), 1, "one pair back, the other still out");
      assert.equal((await find(s.tickets[0].number)).json.data.blocked, "refunded");
      assert.equal((await find(s.tickets[1].number)).json.data.blocked, null);
    });

    it("a kiosk cart: each ticket gives back its own hours' price, and the Excel prices them so", async () => {
      const rink = await createRink({ sizes: [{ size: "38", count: 5, price: 10000 }] });
      const zone = rink.sizes[0].zone_id;
      const order = await call(app, "POST", "/kiosk/orders", {
        kiosk: true,
        body: { event_id: rink.id, items: [{ zone_id: zone, qty: 1, hours: 1 }, { zone_id: zone, qty: 1, hours: 4 }], method: "card", buyer_phone: "99112234" },
      });
      const paid = await call(app, "POST", `/kiosk/orders/${order.json.data.order_id}/card-result`, { kiosk: true, body: { approved: true } });
      const rows = await Promise.all((paid.json.data.tickets as { code: string }[]).map((t) => ticketRow(t.code)));
      const one = rows.find((r) => r.duration_minutes === 60)!;
      const four = rows.find((r) => r.duration_minutes === 240)!;
      const a = (await find(one.day_no)).json.data;
      const b = (await find(four.day_no)).json.data;
      assert.equal(a.channel, "kiosk");
      assert.equal(b.amount, a.amount * 4);
      assert.equal(a.amount + b.amount, order.json.data.total);
      const kioskStats = async () => (await call(app, "GET", "/admin/kiosk/stats", { token: admin.token })).json.data.revenue;
      const recon = async () => (await call(app, "GET", "/admin/kiosk/reconciliation", { token: admin.token })).json.data.totals;
      const [statsBefore, reconBefore] = [await kioskStats(), await recon()];
      const before = await liveNow();
      assert.equal((await refund(four.code)).status, 200);
      assert.equal(statsBefore - (await kioskStats()), b.amount, "the kiosk's sales leave it out too");
      const reconAfter = await recon();
      assert.deepEqual([reconBefore.revenue - reconAfter.revenue, reconBefore.byMethod.card - reconAfter.byMethod.card, reconBefore.tickets - reconAfter.tickets], [b.amount, b.amount, 1]);
      const after = await liveNow();
      assert.equal(before.totals.sales.card.amount - after.totals.sales.card.amount, b.amount);
      const left = (await exported()).filter((x: { code: string }) => x.code === one.code || x.code === four.code);
      assert.deepEqual(left.map((x: { code: string; price: number }) => [x.code, x.price]), [[one.code, a.amount]]);
    });

    it("a mixed payment: the cash and POS parts come back in shares that add up", async () => {
      const rink = await cashierRink();
      const zero = await liveNow();
      const s = (await sell({ phone: "88335503", zone_id: zoneOf(rink, "38"), hours: 2, qty: 3, method: "card", cash_amount: 5000 })).json.data;
      const first = (await find(s.tickets[0].number)).json.data;
      assert.deepEqual([first.amount, first.cash_part], [15000, 1667]);
      assert.equal((await refund(s.tickets[0].code)).status, 200);
      const mid = await liveNow();
      assert.equal(mid.refunded[0].cash_amount, 1667);
      assert.equal(mid.totals.sales.cash.amount - zero.totals.sales.cash.amount, 3333);
      assert.equal(mid.totals.sales.pos.amount - zero.totals.sales.pos.amount, 26667);
      const ex = (await exported()).filter((x: { code: string }) => s.tickets.some((t: { code: string }) => t.code === x.code));
      assert.equal(ex.length, 2);
      assert.equal(ex.reduce((n: number, x: { cash_part: number }) => n + x.cash_part, 0), 3333);
      await refund(s.tickets[1].code);
      await refund(s.tickets[2].code);
      assert.deepEqual((await liveNow()).totals.sales, zero.totals.sales);
    });

    it("refuses a finished, late or yesterday's ticket, an unknown number, a bad number and a customer", async () => {
      const rink = await cashierRink();
      const zone = zoneOf(rink, "38");
      const s = (await sell({ phone: "88335504", zone_id: zone, hours: 1, qty: 3, method: "cash" })).json.data;
      const [done, late, old] = s.tickets as { code: string; number: string }[];
      await call(app, "POST", `/scanner/tickets/${done.code}/return`, { token: scanner.token });
      assert.equal((await find(done.number)).json.data.blocked, "returned");
      assert.equal((await refund(done.code)).status, 409);
      await shiftSession(late.code, 90, -1);
      assert.equal((await find(late.number)).json.data.blocked, "time_over");
      assert.equal((await refund(late.code)).json.error, "refund_time_over");
      await env.sql.query(`UPDATE public.venue_orders SET paid_at = paid_at - interval '1 day' WHERE id = $1`, [s.order_id]);
      assert.equal((await find(old.number)).status, 404);
      assert.equal((await refund(old.code)).status, 404);
      assert.equal((await find(99999)).status, 404);
      assert.equal((await call(app, "GET", "/scanner/cashier/refund/abc", { token: scanner.token })).status, 400);
      assert.equal((await find(done.number, customer.token)).status, 403);
      assert.equal((await refund(old.code, customer.token)).status, 403);
      assert.equal(await zoneSold(zone), 2, "nothing was freed by a refusal");
    });
  });

  it("takes a mixed payment: part in cash, the rest by POS, and splits it in the money and the Excel", async () => {
    const rink = await cashierRink();
    const before = (await call(app, "GET", "/admin/rink/live", { token: admin.token })).json.data.totals.sales;
    // 2 pairs × 15,000₮ = 30,000₮: 5,000₮ in cash, 25,000₮ on the POS.
    const res = await sell({ phone: "88334490", zone_id: zoneOf(rink, "38"), hours: 2, qty: 2, method: "card", cash_amount: 5000 });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    const sale = res.json.data as Sale & { cash_amount: number; tickets: unknown[] };
    assert.deepEqual([sale.status, sale.method, sale.amount, sale.cash_amount, sale.tickets.length], ["paid", "card", 30000, 5000, 2]);
    const { rows } = await env.sql.query(`SELECT payment_method, total, cash_amount FROM public.venue_orders WHERE id = $1`, [sale.order_id]);
    assert.deepEqual(rows[0], { payment_method: "card", total: 30000, cash_amount: 5000 });

    const live = await call(app, "GET", "/admin/rink/live", { token: admin.token });
    assert.equal(live.json.data.totals.sales.pos.amount - before.pos.amount, 25000);
    assert.equal(live.json.data.totals.sales.cash.amount - before.cash.amount, 5000);
    const s = [...live.json.data.active].find((x: { code: string }) => x.code === sale.ticket!.code);
    assert.deepEqual([s.payment_method, s.cash_amount], ["pos", 5000]);

    const { rows: d } = await env.sql.query<{ today: string }>(
      `SELECT to_char((now() AT TIME ZONE 'Asia/Ulaanbaatar')::date, 'YYYY-MM-DD') AS today`,
    );
    const ex = await call(app, "GET", `/admin/rink/export?from=${d[0].today}&to=${d[0].today}`, { token: admin.token });
    const mine = ex.json.data.rows.filter((r: { code: string }) => (sale.tickets as { code: string }[]).some((t) => t.code === r.code));
    assert.equal(mine.length, 2);
    assert.equal(mine.reduce((a: number, r: { cash_part: number }) => a + r.cash_part, 0), 5000, "the cash parts add up");
    assert.ok(mine.every((r: { payment_method: string; cash_part: number }) => r.payment_method === "pos" && r.cash_part > 0));
  });

  it("takes a mixed payment with QPay for the rest: the QR bills only the remainder", async () => {
    const rink = await cashierRink();
    const res = await sell({ phone: "88334491", zone_id: zoneOf(rink, "38"), hours: 2, method: "qpay", cash_amount: 5000 });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    const sale = res.json.data;
    assert.deepEqual([sale.status, sale.amount, sale.cash_amount], ["pending", 15000, 5000]);
    const { rows } = await env.sql.query(`SELECT qpay_invoice_id FROM public.venue_orders WHERE id = $1`, [sale.order_id]);
    const inv = env.qpay.invoices.get(rows[0].qpay_invoice_id)!;
    assert.equal(inv.amount, 10000);
    assert.ok(JSON.stringify(inv.body).includes("бэлнээс үлдсэн"));
    env.qpay.pay(rows[0].qpay_invoice_id);
    const paid = await call(app, "GET", `/scanner/cashier/sales/${sale.order_id}`, { token: scanner.token });
    assert.equal(paid.json.data.status, "paid");
    assert.equal(paid.json.data.ticket.status, "active");
  });

  it("refuses a mixed payment whose cash part is not less than the price, or with cash as the rest", async () => {
    const rink = await cashierRink();
    const zone = zoneOf(rink, "38");
    for (const [method, cash] of [["card", 15000], ["card", 20000], ["qpay", 15000]] as const) {
      const r = await sell({ phone: "88334492", zone_id: zone, hours: 2, method, cash_amount: cash });
      assert.equal(r.status, 400, `${method} ${cash}`);
      assert.equal(r.json.error, "invalid_cash_amount");
    }
    assert.equal((await sell({ phone: "88334492", zone_id: zone, hours: 2, method: "cash", cash_amount: 5000 })).status, 400);
    assert.equal((await sell({ phone: "88334492", zone_id: zone, hours: 2, method: "card", cash_amount: 0 })).status, 400);
    assert.equal(await zoneSold(zone), 0, "nothing held");
  });

  it("cancels an unpaid QPay sale: the QR is withdrawn and the pair goes back", async () => {
    const rink = await cashierRink();
    const zone = zoneOf(rink, "40");
    const res = await sell({ phone: "88334458", zone_id: zone, hours: 2, method: "qpay" });
    const id = res.json.data.order_id;
    assert.equal(await zoneSold(zone), 1);
    // The only pair of 40 is held, so it cannot be sold twice meanwhile.
    assert.equal((await sell({ phone: "88334459", zone_id: zone, hours: 2, method: "cash" })).status, 409);
    const { rows } = await env.sql.query(`SELECT qpay_invoice_id FROM public.venue_orders WHERE id = $1`, [id]);
    const cancelled = await call(app, "POST", `/scanner/cashier/sales/${id}/cancel`, { token: scanner.token });
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.json));
    assert.equal(cancelled.json.data.status, "cancelled");
    assert.equal(env.qpay.invoices.has(rows[0].qpay_invoice_id), false, "invoice withdrawn at QPay");
    assert.equal(await zoneSold(zone), 0);
    const twice = await call(app, "POST", `/scanner/cashier/sales/${id}/cancel`, { token: scanner.token });
    assert.equal(twice.json.data.status, "cancelled");
    assert.equal(await zoneSold(zone), 0, "released twice");
  });

  it("keeps a QPay sale that was paid just before the cancel", async () => {
    const rink = await cashierRink();
    const res = await sell({ phone: "88334460", zone_id: zoneOf(rink, "38"), hours: 2, method: "qpay" });
    const id = res.json.data.order_id;
    const { rows } = await env.sql.query(`SELECT qpay_invoice_id FROM public.venue_orders WHERE id = $1`, [id]);
    env.qpay.pay(rows[0].qpay_invoice_id);
    const cancelled = await call(app, "POST", `/scanner/cashier/sales/${id}/cancel`, { token: scanner.token });
    assert.equal(cancelled.json.data.status, "paid");
    assert.ok(cancelled.json.data.ticket);
    assert.equal(await zoneSold(zoneOf(rink, "38")), 1);
  });

  it("refuses a bad phone, size, hours or method, and a size that is out", async () => {
    const rink = await cashierRink();
    const other = await createRink();
    const ok = { phone: "88334461", zone_id: zoneOf(rink, "38"), hours: 2, method: "cash" };
    assert.equal((await sell({ ...ok, phone: "1234" })).status, 400);
    assert.equal((await sell({ ...ok, phone: "59112234" })).json.error, "phone_required");
    assert.equal((await sell({ ...ok, hours: 0 })).status, 400);
    assert.equal((await sell({ ...ok, hours: 1.5 })).status, 400);
    assert.equal((await sell({ ...ok, hours: 99 })).status, 400);
    assert.equal((await sell({ ...ok, method: "bitcoin" })).status, 400);
    assert.equal((await sell({ ...ok, zone_id: "nope" })).status, 400);
    // A size of another rink: the cashier sells the newest rink only.
    assert.equal((await sell({ ...ok, zone_id: other.sizes[0].zone_id })).status, 200);
    const fresh = await cashierRink();
    assert.equal((await sell({ ...ok, zone_id: zoneOf(rink, "38") })).json.error, "invalid_zone");
    await sell({ ...ok, zone_id: zoneOf(fresh, "40") });
    const out = await sell({ ...ok, zone_id: zoneOf(fresh, "40") });
    assert.equal(out.status, 409);
    assert.equal(out.json.error, "sold_out");
  });

  it("says when there is no rink on sale", async () => {
    const { rows } = await env.sql.query(
      `UPDATE public.events SET show_on_kiosk = false WHERE kind = 'rink' AND show_on_kiosk RETURNING id`,
    );
    try {
      const info = await call(app, "GET", "/scanner/cashier", { token: scanner.token });
      assert.equal(info.json.data.rink, null);
      const res = await sell({ phone: "88334462", zone_id: rows[0]?.id ?? "00000000-0000-0000-0000-000000000000", hours: 2, method: "cash" });
      assert.equal(res.status, 409);
      assert.equal(res.json.error, "no_rink_on_sale");
    } finally {
      await env.sql.query(`UPDATE public.events SET show_on_kiosk = true WHERE id = ANY($1)`, [rows.map((r) => r.id)]);
    }
  });

  it("shares one day counter with the kiosk, so no two skaters get the same number", async () => {
    const rink = await cashierRink({ sizes: [{ size: "38", count: 40, price: 15000 }] });
    const zone = zoneOf(rink, "38");
    const results = await Promise.all(
      Array.from({ length: 16 }, (_, i) =>
        i % 2 === 0
          ? sell({ phone: `8844${String(i).padStart(4, "0")}`, zone_id: zone, hours: 2, method: i % 4 === 0 ? "cash" : "card" }).then(
              (r) => [r.json.data.ticket.code as string],
            )
          : buy(rink, "38", 2),
      ),
    );
    const codes = results.flat();
    assert.equal(codes.length, 8 + 8 * 2);
    const nums = await Promise.all(codes.map(async (c) => (await ticketRow(c)).day_no as number));
    assert.equal(new Set(nums).size, nums.length, `duplicate numbers: ${nums.join(",")}`);
    const sorted = [...nums].sort((a, b) => a - b);
    assert.equal(sorted[sorted.length - 1] - sorted[0], nums.length - 1, "numbers have a gap");
  });

  it("never sends a cashier sale to the kiosk printer", async () => {
    const rink = await cashierRink();
    const res = await sell({ phone: "88334463", zone_id: zoneOf(rink, "38"), hours: 2, method: "cash" });
    const code = res.json.data.ticket.code;
    const jobs = await call(app, "GET", "/kiosk/print-jobs", { kiosk: true });
    assert.ok(!JSON.stringify(jobs.json).includes(code));
    assert.ok(!jobs.json.data.some((j: { order_id: string }) => j.order_id === res.json.data.order_id));
  });

  it("lists who is on the ice and who owes, by number, with the phone to call them", async () => {
    const rink = await cashierRink();
    const a = (await sell({ phone: "88550001", zone_id: zoneOf(rink, "38"), hours: 2, method: "cash" })).json.data.ticket;
    const [b] = await buy(rink, "38", 1, "88550002");
    await shiftSession(b, 125, -5);
    await call(app, "POST", `/scanner/tickets/${b}/return`, { token: scanner.token });
    const live = await call(app, "GET", "/scanner/cashier/live", { token: scanner.token });
    assert.equal(live.status, 200);
    const tickets = live.json.data.tickets as { code: string; status: string; number: string }[];
    assert.equal(tickets.find((t) => t.code === a.code)!.status, "active");
    assert.equal(tickets.find((t) => t.code === b)!.status, "overdue");
    const phones = tickets as unknown as { code: string; phone: string }[];
    assert.equal(phones.find((t) => t.code === a.code)!.phone, "88550001");
    assert.equal(phones.find((t) => t.code === b)!.phone, "88550002");
    const nums = tickets.map((t) => Number(t.number));
    assert.deepEqual(nums, [...nums].sort((x, y) => x - y));
    assert.equal((await call(app, "GET", "/scanner/cashier/live", { token: customer.token })).status, 403);
  });

  describe("Буцааж өгсөн", () => {
    const ret = (code: string, token = scanner.token) =>
      call(app, "POST", `/scanner/tickets/${code}/return`, { token });

    it("on time: done at once (no two-minute wait), off the board, the pair back on the shelf", async () => {
      const rink = await cashierRink();
      const zone = zoneOf(rink, "38");
      const sale = (await sell({ phone: "88660001", zone_id: zone, hours: 2, method: "cash" })).json.data;
      const outBy = await makeUser("scanner");
      const res = await ret(sale.ticket.code, outBy.token);
      assert.equal(res.status, 200, JSON.stringify(res.json));
      assert.equal(res.json.data.status, "done");
      assert.equal(res.json.data.overtime_amount, 0);
      assert.equal(await zoneSold(zone), 0);
      assert.equal((await ticketRow(sale.ticket.code)).ended_by, outBy.id);
      const board = await call(app, "GET", "/scanner/board", { token: scanner.token });
      assert.ok(!board.json.data.rows.some((r: { number: string }) => r.number === sale.ticket.number));
      // Pressed twice: nothing changes.
      const again = await ret(sale.ticket.code);
      assert.equal(again.json.data.status, "done");
      assert.equal(await zoneSold(zone), 0);
      assert.equal((await ticketRow(sale.ticket.code)).ended_by, outBy.id);
    });

    it("late: owes whole minutes; paid by card it is done and the cashier is named", async () => {
      const rink = await cashierRink();
      const zone = zoneOf(rink, "38");
      const sale = (await sell({ phone: "88660002", zone_id: zone, hours: 2, method: "card" })).json.data;
      const code = sale.ticket.code;
      await shiftSession(code, 62.5, -2.5);
      const res = await ret(code);
      assert.equal(res.json.data.status, "overdue");
      assert.equal(res.json.data.overtime_minutes, 3);
      assert.equal(res.json.data.overtime_amount, 9000);
      assert.equal(await zoneSold(zone), 1, "kept out until paid");
      const board = await call(app, "GET", "/scanner/board", { token: scanner.token });
      assert.ok(!board.json.data.rows.some((r: { number: string }) => r.number === sale.ticket.number), "left the board");

      const cardBy = await makeUser("scanner");
      await env.sql.query(`UPDATE public.users SET full_name = 'Карт Болд' WHERE id = $1`, [cardBy.id]);
      const paid = await call(app, "POST", `/scanner/tickets/${code}/overtime/card`, { token: cardBy.token });
      assert.equal(paid.status, 200, JSON.stringify(paid.json));
      assert.equal(paid.json.data.status, "done");
      assert.equal(paid.json.data.overtime_paid_via, "card");
      assert.equal(await zoneSold(zone), 0);
      const twice = await call(app, "POST", `/scanner/tickets/${code}/overtime/card`, { token: cardBy.token });
      assert.equal(twice.json.data.overtime_paid_via, "card");
      assert.equal(await zoneSold(zone), 0);

      const list = await call(app, "GET", `/admin/kiosk/scanned?q=${code}`, { token: admin.token });
      assert.equal(list.json.data.rows[0].settled_by_name, "Карт Болд");
      assert.equal(list.json.data.rows[0].overtime_paid_via, "card");
      const live = await call(app, "GET", "/admin/rink/live", { token: admin.token });
      assert.ok(live.json.data.totals.overtime_paid_pos >= 9000, "overtime by card is the Касс POS");
      assert.equal(live.json.data.done_today.find((s: { code: string }) => s.code === code).settled_by_name, "Карт Болд");
    });

    it("cancels an open overtime QR when the late skater pays by card instead", async () => {
      const rink = await cashierRink();
      const sale = (await sell({ phone: "88660003", zone_id: zoneOf(rink, "38"), hours: 2, method: "cash" })).json.data;
      const code = sale.ticket.code;
      await shiftSession(code, 61, -1);
      await ret(code);
      const inv = await call(app, "POST", `/scanner/tickets/${code}/overtime/qpay`, { token: scanner.token });
      const invoiceId = inv.json.data.qr_text.slice(3);
      assert.ok(env.qpay.invoices.has(invoiceId));
      const paid = await call(app, "POST", `/scanner/tickets/${code}/overtime/card`, { token: scanner.token });
      assert.equal(paid.json.data.overtime_paid_via, "card");
      assert.equal(env.qpay.invoices.has(invoiceId), false);
    });

    it("lists today's never-started tickets in the admin and at the cashier, until handed back", async () => {
      const rink = await cashierRink();
      const [code] = await buy(rink, "38");
      await legacy(code);
      const admin1 = (await call(app, "GET", "/admin/rink/live", { token: admin.token })).json.data;
      assert.ok(admin1.waiting.some((s: { code: string }) => s.code === code), "admin shows it as not started");
      assert.ok(!admin1.active.some((s: { code: string }) => s.code === code));
      const cashier1 = (await call(app, "GET", "/scanner/cashier/live", { token: scanner.token })).json.data;
      const row = cashier1.tickets.find((t: { code: string }) => t.code === code);
      assert.equal(row.status, "valid");
      assert.equal(row.phone, "99112234", "the cashier sees the phone to call");
      await ret(code);
      const admin2 = (await call(app, "GET", "/admin/rink/live", { token: admin.token })).json.data;
      assert.ok(!admin2.waiting.some((s: { code: string }) => s.code === code));
      const cashier2 = (await call(app, "GET", "/scanner/cashier/live", { token: scanner.token })).json.data;
      assert.ok(!cashier2.tickets.some((t: { code: string }) => t.code === code));
    });

    it("closes an old unscanned ticket, and refuses unknown and voided ones", async () => {
      const rink = await cashierRink();
      const zone = zoneOf(rink, "38");
      const [code] = await buy(rink, "38");
      await legacy(code);
      const res = await ret(code);
      assert.equal(res.json.data.status, "done");
      assert.equal(await zoneSold(zone), 0);
      assert.equal((await ret("NOPE123")).status, 404);
      const [v] = await buy(rink, "38");
      await env.sql.query(`UPDATE public.venue_tickets SET status = 'void' WHERE code = $1`, [v]);
      assert.equal((await ret(v)).status, 409);
      assert.equal((await ret(code, customer.token)).status, 403);
    });

    it("ends a session and frees its pair exactly once when pressed many times at once", async () => {
      const rink = await cashierRink();
      const zone = zoneOf(rink, "38");
      const sale = (await sell({ phone: "88660004", zone_id: zone, hours: 2, method: "cash" })).json.data;
      await Promise.all(Array.from({ length: 8 }, () => ret(sale.ticket.code)));
      assert.equal(await zoneSold(zone), 0);
      assert.equal((await ticketRow(sale.ticket.code)).status, "done");
    });
  });

  it("counts cashier sales in the admin by QPay, POS and cash, apart from the kiosk's card", async () => {
    const before = (await call(app, "GET", "/admin/rink/live", { token: admin.token })).json.data.totals;
    const kioskBefore = (await call(app, "GET", "/admin/kiosk/stats", { token: admin.token })).json.data;
    const rink = await cashierRink();
    await sell({ phone: "88770001", zone_id: zoneOf(rink, "38"), hours: 2, method: "cash" });
    await sell({ phone: "88770002", zone_id: zoneOf(rink, "38"), hours: 2, method: "card" });
    const live = await call(app, "GET", "/admin/rink/live", { token: admin.token });
    const t = live.json.data.totals;
    assert.equal(t.sales.cash.count - (before.sales.cash?.count ?? 0), 1);
    assert.equal(t.sales.cash.amount - (before.sales.cash?.amount ?? 0), 15000);
    assert.equal(t.sales.pos.count - (before.sales.pos?.count ?? 0), 1);
    assert.equal(t.sales.pos.amount - (before.sales.pos?.amount ?? 0), 15000);
    assert.equal(t.sales.card.amount - before.sales.card.amount, 0, "the kiosk's card is not the Касс POS");
    const s = live.json.data.active.find((x: { payment_method: string; phone: string }) => x.phone === "88770001");
    assert.equal(s.payment_method, "cash");
    assert.equal(s.started_by_name !== undefined, true);
    const pos = live.json.data.active.find((x: { phone: string }) => x.phone === "88770002");
    assert.equal(pos.payment_method, "pos");
    // A kiosk card sale stays "card".
    const [kioskCode] = await buy(rink, "40", 1, "88770003");
    const again = (await call(app, "GET", "/admin/rink/live", { token: admin.token })).json.data;
    assert.equal(again.active.find((x: { code: string }) => x.code === kioskCode).payment_method, "card");
    // The kiosk page leaves the Касс out: only the kiosk sale shows there.
    const kioskAfter = (await call(app, "GET", "/admin/kiosk/stats", { token: admin.token })).json.data;
    assert.equal(kioskAfter.revenue - kioskBefore.revenue, 20000);
    const orders = (await call(app, "GET", `/admin/kiosk/orders?eventId=${rink.id}`, { token: admin.token })).json.data;
    assert.equal(orders.length, 1);
  });
});

describe("match tickets are unchanged", () => {
  it("still sells and admits a normal event ticket without a phone", async () => {
    const { rows: ev } = await env.sql.query(
      `INSERT INTO public.events (title, status, start_time, show_on_kiosk, show_on_web)
       VALUES ('Регресс тоглолт', 'upcoming', now() + interval '2 days', true, true) RETURNING id`,
    );
    const { rows: z } = await env.sql.query(
      `INSERT INTO public.zones (event_id, name_mn, name_en, price, capacity)
       VALUES ($1, 'VIP', 'VIP', 50000, 10) RETURNING id`,
      [ev[0].id],
    );
    const list = await call(app, "GET", "/kiosk/events", { kiosk: true });
    const listed = (list.json.data as { id: string; kind: string }[]).find((e) => e.id === ev[0].id);
    assert.equal(listed?.kind, "event");
    assert.equal((listed as { rink_package?: unknown }).rink_package, null);
    const sledAtMatch = await call(app, "POST", "/kiosk/orders", {
      kiosk: true,
      body: { event_id: ev[0].id, items: [{ zone_id: z[0].id, qty: 1, package: true }], method: "card" },
    });
    assert.deepEqual([sledAtMatch.status, sledAtMatch.json.error], [400, "invalid_input"]);

    const order = await call(app, "POST", "/kiosk/orders", {
      kiosk: true,
      body: { event_id: ev[0].id, items: [{ zone_id: z[0].id, qty: 2 }], method: "card" },
    });
    assert.equal(order.status, 200, JSON.stringify(order.json));
    const paid = await call(app, "POST", `/kiosk/orders/${order.json.data.order_id}/card-result`, {
      kiosk: true,
      body: { approved: true },
    });
    const code = paid.json.data.tickets[0].code;
    const gate = await call(app, "POST", "/kiosk/scan", { kiosk: true, body: { code } });
    assert.equal(gate.json.data.verdict, "admitted");
    const again = await call(app, "POST", "/kiosk/scan", { kiosk: true, body: { code } });
    assert.equal(again.json.data.verdict, "already_used");
    assert.equal((await scan(code)).json.data.verdict, "not_rink");

    const jobs = await call(app, "GET", "/kiosk/print-jobs", { kiosk: true });
    const job = (jobs.json.data as { order_id: string; kind: string; buyer_phone_masked: string | null }[]).find(
      (j) => j.order_id === order.json.data.order_id,
    );
    assert.equal(job?.kind, "event");
    assert.equal(job?.buyer_phone_masked, null);
    assert.equal((await ticketRow(code)).day_no, null, "a match ticket got a rink number");
  });

  it("keeps normal users and admins logging in with their own roles", async () => {
    for (const u of [customer, admin]) {
      const login = await call(app, "POST", "/auth/login", {
        body: { identifier: u.phone.replace("+976", ""), password: u.password },
      });
      assert.equal(login.status, 200);
      assert.equal(login.json.data.user.role, u === admin ? "admin" : "user");
    }
  });
});

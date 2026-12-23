import type { AdminRinkExport, AdminRinkExportRefund, AdminRinkExportRow, RinkPayKind, VenueTicketStatus } from "@cs360/shared";
import { buildXlsx, type XlsxCell, type XlsxSheet } from "./xlsx";

/** "Карт" is the kiosk's card reader, "POS" the Касс's terminal. */
const PAY: Record<RinkPayKind, string> = { qpay: "QPay", card: "Карт", pos: "POS", cash: "Бэлэн", transfer: "Дансаар" };

const STATUS: Partial<Record<VenueTicketStatus, string>> = {
  valid: "Эхлээгүй",
  active: "Мөсөн дээр",
  overdue: "Төлбөр хүлээж буй",
  done: "Дууссан",
  used: "Дууссан",
};

/** Ulaanbaatar is UTC+8 all year: the Date's UTC fields become the wall-clock time. */
function ubTime(iso: string | null): Date | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : new Date(t + 8 * 3_600_000);
}

function ymd(day: string): Date {
  return new Date(`${day}T00:00:00Z`);
}

/** "POS + Бэлэн" for a mixed payment, else the one method. */
function payLabel(r: Pick<AdminRinkExportRow, "payment_method" | "cash_part">): string {
  const m = PAY[r.payment_method] ?? r.payment_method;
  return r.cash_part > 0 ? `${m} + Бэлэн` : m;
}

/** Overtime money actually taken (an unpaid overdue ticket owes, but has not paid). */
function overtimePaid(r: AdminRinkExportRow): number {
  return r.overtime_paid_via ? r.overtime_amount ?? 0 : 0;
}

function ticketsSheet(rows: AdminRinkExportRow[]): XlsxSheet {
  const sum = (f: (r: AdminRinkExportRow) => number) => rows.reduce((s, r) => s + f(r), 0);
  return {
    name: "Тасалбар",
    filter: true,
    columns: [
      { header: "Огноо", kind: "date", width: 11 },
      { header: "Зарсан цаг", kind: "datetime", width: 16 },
      { header: "Дугаар", kind: "text", width: 8 },
      { header: "Суваг", kind: "text", width: 8 },
      { header: "Төрөл", kind: "text", width: 14 },
      { header: "Размер", kind: "text", width: 8 },
      { header: "Хугацаа (цаг)", kind: "decimal", width: 9 },
      { header: "Үнэ ₮", kind: "int", width: 10 },
      { header: "Төлбөр", kind: "text", width: 12 },
      { header: "Үүнээс бэлэн ₮", kind: "int", width: 10 },
      { header: "Зарсан ажилтан", kind: "text", width: 18 },
      { header: "Төлөв", kind: "text", width: 16 },
      { header: "Эхэлсэн", kind: "datetime", width: 16 },
      { header: "Дууссан", kind: "datetime", width: 16 },
      { header: "Гутал хураасан", kind: "text", width: 18 },
      { header: "Хэтэрсэн (мин)", kind: "int", width: 9 },
      { header: "Хэтэрсэн төлбөр ₮", kind: "int", width: 11 },
      { header: "Хэтэрсэн төлбөрийн төрөл", kind: "text", width: 11 },
      { header: "Хэтэрсэн төлбөр авсан", kind: "text", width: 18 },
    ],
    rows: rows.map((r): XlsxCell[] => [
      ymd(r.sale_day),
      ubTime(r.paid_at),
      r.day_no == null ? null : String(r.day_no).padStart(3, "0"),
      r.channel === "cashier" ? "Касс" : "Киоск",
      r.package ? "Чарга + конки" : "Конки",
      r.size,
      r.hours,
      r.price,
      payLabel(r),
      r.cash_part || null,
      r.sold_by_name,
      STATUS[r.status] ?? r.status,
      ubTime(r.started_at),
      ubTime(r.ended_at),
      r.ended_by_name,
      r.overtime_minutes || null,
      r.overtime_amount || null,
      r.overtime_paid_via ? PAY[r.overtime_paid_via] : r.overtime_amount ? "Төлөөгүй" : null,
      r.settled_by_name,
    ]),
    footer: rows.length
      ? ["Нийт", `${rows.length} тасалбар`, null, null, null, null, null, sum((r) => r.price), null, sum((r) => r.cash_part) || null, null, null, null, null, null, null, sum(overtimePaid), "төлсөн дүн"]
      : undefined,
  };
}

/**
 * Money a staff member took in one day: their Касс sales (by how they were
 * paid) and the overtime they collected at the Касс. Kiosk sales have no staff,
 * and overtime paid by QPay is taken by QPay, so neither belongs to anyone.
 */
type Takings = { name: string; tickets: number; sales: number; overtime: number; by: Record<RinkPayKind, number> };

function staffTakings(rows: AdminRinkExportRow[]): Map<string, Map<string, Takings>> {
  const days = new Map<string, Map<string, Takings>>();
  const get = (day: string, name: string): Takings => {
    let d = days.get(day);
    if (!d) days.set(day, (d = new Map()));
    let t = d.get(name);
    if (!t) d.set(name, (t = { name, tickets: 0, sales: 0, overtime: 0, by: { qpay: 0, card: 0, pos: 0, cash: 0, transfer: 0 } }));
    return t;
  };
  for (const r of rows) {
    if (r.channel === "cashier" && r.sold_by_name) {
      const t = get(r.sale_day, r.sold_by_name);
      t.tickets += 1;
      t.sales += r.price;
      // Mixed payment: the cash part is cash, the rest the sale's method.
      t.by[r.payment_method] += r.price - r.cash_part;
      t.by.cash += r.cash_part;
    }
    const ot = overtimePaid(r);
    if (ot && r.overtime_paid_via && r.settled_by_name) {
      const t = get(r.sale_day, r.settled_by_name);
      t.overtime += ot;
      t.by[r.overtime_paid_via] += ot;
    }
  }
  return days;
}

const mntText = (n: number) => `${n.toLocaleString("en-US")}₮`;
const byName = (a: Takings, b: Takings) => a.name.localeCompare(b.name, "mn");

/** One line per day and staff member: what they sold and collected, by payment. */
function staffSheet(rows: AdminRinkExportRow[]): XlsxSheet {
  const days = staffTakings(rows);
  const out: XlsxCell[][] = [];
  const all = { tickets: 0, sales: 0, overtime: 0, by: { qpay: 0, card: 0, pos: 0, cash: 0, transfer: 0 } as Record<RinkPayKind, number> };
  for (const [day, people] of [...days.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    for (const t of [...people.values()].sort(byName)) {
      out.push([ymd(day), t.name, t.tickets, t.sales, t.overtime, t.sales + t.overtime, t.by.qpay, t.by.pos, t.by.cash, t.by.transfer]);
      all.tickets += t.tickets;
      all.sales += t.sales;
      all.overtime += t.overtime;
      for (const k of ["qpay", "pos", "cash", "transfer"] as const) all.by[k] += t.by[k];
    }
  }
  return {
    name: "Кассын ажилтан",
    filter: true,
    columns: [
      { header: "Огноо", kind: "date", width: 11 },
      { header: "Ажилтан", kind: "text", width: 22 },
      { header: "Зарсан тасалбар", kind: "int", width: 10 },
      { header: "Тасалбарын орлого ₮", kind: "int", width: 13 },
      { header: "Хэтэрсэн төлбөр ₮", kind: "int", width: 13 },
      { header: "Нийт ₮", kind: "int", width: 13 },
      { header: "QPay ₮", kind: "int", width: 12 },
      { header: "POS ₮", kind: "int", width: 12 },
      { header: "Бэлэн ₮", kind: "int", width: 12 },
      { header: "Дансаар ₮", kind: "int", width: 12 },
    ],
    rows: out,
    footer: out.length
      ? ["Нийт", null, all.tickets, all.sales, all.overtime, all.sales + all.overtime, all.by.qpay, all.by.pos, all.by.cash, all.by.transfer]
      : undefined,
  };
}

/** Refunded tickets, apart from the takings: which, how much, who and when. */
function refundsSheet(refunds: AdminRinkExportRefund[]): XlsxSheet {
  const sum = (f: (r: AdminRinkExportRefund) => number) => refunds.reduce((s, r) => s + f(r), 0);
  return {
    name: "Буцаалт",
    filter: true,
    columns: [
      { header: "Огноо", kind: "date", width: 11 },
      { header: "Буцаасан цаг", kind: "datetime", width: 16 },
      { header: "Дугаар", kind: "text", width: 8 },
      { header: "Зарсан цаг", kind: "datetime", width: 16 },
      { header: "Суваг", kind: "text", width: 8 },
      { header: "Төрөл", kind: "text", width: 14 },
      { header: "Размер", kind: "text", width: 8 },
      { header: "Хугацаа (цаг)", kind: "decimal", width: 9 },
      { header: "Буцаасан дүн ₮", kind: "int", width: 12 },
      { header: "Төлсөн хэлбэр", kind: "text", width: 14 },
      { header: "Үүнээс бэлэн ₮", kind: "int", width: 10 },
      { header: "Буцаасан ажилтан", kind: "text", width: 20 },
    ],
    rows: refunds.map((r): XlsxCell[] => [
      ymd(r.day),
      ubTime(r.refunded_at),
      r.day_no == null ? null : String(r.day_no).padStart(3, "0"),
      ubTime(r.paid_at),
      r.channel === "cashier" ? "Касс" : "Киоск",
      r.package ? "Чарга + конки" : "Конки",
      r.size,
      r.hours,
      r.amount,
      payLabel(r),
      r.cash_part || null,
      r.refunded_by_name,
    ]),
    footer: refunds.length
      ? ["Нийт", `${refunds.length} тасалбар`, null, null, null, null, null, null, sum((r) => r.amount), null, sum((r) => r.cash_part) || null, null]
      : undefined,
  };
}

function summarySheet(rows: AdminRinkExportRow[], refunds: AdminRinkExportRefund[]): XlsxSheet {
  const staff = staffTakings(rows);
  // "Бат 45,000₮, Дорж 30,000₮": who worked the Касс that day and what they took.
  const staffOf = (day: string): string | null => {
    const people = [...(staff.get(day)?.values() ?? [])].sort(byName);
    return people.length ? people.map((t) => `${t.name} ${mntText(t.sales + t.overtime)}`).join(", ") : null;
  };
  type Day = { count: number; kiosk: number; cashier: number; packages: number; tickets: number; overtime: number; by: Record<RinkPayKind, number>; refunds: number; refunded: number };
  const none = (): Day => ({ count: 0, kiosk: 0, cashier: 0, packages: 0, tickets: 0, overtime: 0, by: { qpay: 0, card: 0, pos: 0, cash: 0, transfer: 0 }, refunds: 0, refunded: 0 });
  const days = new Map<string, Day>();
  const get = (day: string): Day => {
    let d = days.get(day);
    if (!d) days.set(day, (d = none()));
    return d;
  };
  // In their own columns only: the takings already leave refunded tickets out.
  for (const r of refunds) {
    const d = get(r.day);
    d.refunds += 1;
    d.refunded += r.amount;
  }
  for (const r of rows) {
    const d = get(r.sale_day);
    d.count += 1;
    d[r.channel] += 1;
    if (r.package) d.packages += 1;
    d.tickets += r.price;
    d.by[r.payment_method] = (d.by[r.payment_method] ?? 0) + r.price - r.cash_part;
    d.by.cash += r.cash_part;
    const ot = overtimePaid(r);
    d.overtime += ot;
    if (ot && r.overtime_paid_via) d.by[r.overtime_paid_via] = (d.by[r.overtime_paid_via] ?? 0) + ot;
  }
  const line = (d: Day): XlsxCell[] => [
    d.count,
    d.kiosk,
    d.cashier,
    d.packages,
    d.tickets,
    d.overtime,
    d.tickets + d.overtime,
    d.by.qpay,
    d.by.card,
    d.by.pos,
    d.by.cash,
    d.by.transfer,
    d.refunds,
    d.refunded,
  ];
  const all = [...days.values()].reduce<Day>(
    (a, d) => ({
      count: a.count + d.count,
      kiosk: a.kiosk + d.kiosk,
      cashier: a.cashier + d.cashier,
      packages: a.packages + d.packages,
      tickets: a.tickets + d.tickets,
      overtime: a.overtime + d.overtime,
      by: { qpay: a.by.qpay + d.by.qpay, card: a.by.card + d.by.card, pos: a.by.pos + d.by.pos, cash: a.by.cash + d.by.cash, transfer: a.by.transfer + d.by.transfer },
      refunds: a.refunds + d.refunds,
      refunded: a.refunded + d.refunded,
    }),
    none(),
  );
  return {
    name: "Өдрийн нэгтгэл",
    columns: [
      { header: "Огноо", kind: "date", width: 11 },
      { header: "Зарсан тасалбар", kind: "int", width: 10 },
      { header: "Киоск", kind: "int", width: 8 },
      { header: "Касс", kind: "int", width: 8 },
      { header: "Үүнээс багц", kind: "int", width: 8 },
      { header: "Тасалбарын орлого ₮", kind: "int", width: 13 },
      { header: "Хэтэрсэн төлбөр ₮", kind: "int", width: 13 },
      { header: "Нийт орлого ₮", kind: "int", width: 13 },
      { header: "QPay ₮", kind: "int", width: 12 },
      { header: "Карт (киоск) ₮", kind: "int", width: 12 },
      { header: "POS ₮", kind: "int", width: 12 },
      { header: "Бэлэн ₮", kind: "int", width: 12 },
      { header: "Дансаар ₮", kind: "int", width: 12 },
      { header: "Буцаасан тасалбар", kind: "int", width: 10 },
      { header: "Буцаалт ₮ (орлогод ороогүй)", kind: "int", width: 15 },
      { header: "Кассын ажилтан (авсан дүн)", kind: "text", width: 40 },
    ],
    rows: [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, d]) => [ymd(day), ...line(d), staffOf(day)]),
    footer: ["Нийт", ...line(all), null],
  };
}

/** The file name, e.g. "Мөсөн гулгуур 2026.12.01–2026.12.08.xlsx". */
export function rinkExportFilename(from: string, to: string): string {
  const f = from.replaceAll("-", ".");
  const t = to.replaceAll("-", ".");
  return `Мөсөн гулгуур ${f === t ? f : `${f}–${t}`}.xlsx`;
}

export function buildRinkWorkbook(data: AdminRinkExport): Uint8Array {
  return buildXlsx([
    summarySheet(data.rows, data.refunds ?? []),
    staffSheet(data.rows),
    ticketsSheet(data.rows),
    refundsSheet(data.refunds ?? []),
  ]);
}

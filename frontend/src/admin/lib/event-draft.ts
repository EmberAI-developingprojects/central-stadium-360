import type { EventRecord } from "../../data/store";

// What the event form edits, as the plain strings its fields hold.
export type EventDraft = {
  title: string;
  desc: string;
  titleEn: string;
  descEn: string;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  priceStandard: string;
  priceMulti3: string;
  priceMulti5: string;
  replayPrice: string;
  replayDays: string;
  image: string;
};

export type EventErrors = Partial<Record<keyof EventDraft | "zones", string>>;

export const EMPTY_DRAFT: EventDraft = {
  title: "",
  desc: "",
  titleEn: "",
  descEn: "",
  startDate: "",
  startTime: "",
  endDate: "",
  endTime: "",
  priceStandard: "",
  priceMulti3: "",
  priceMulti5: "",
  replayPrice: "",
  replayDays: "",
  image: "",
};

const DAY_MS = 24 * 60 * 60 * 1000;

function localParts(iso: string | null | undefined): [date: string, time: string] {
  if (!iso) return ["", ""];
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return ["", ""];
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString();
  return [local.slice(0, 10), local.slice(11, 16)];
}

function toIso(date: string, time: string): string | null {
  if (!date) return null;
  const d = new Date(`${date}T${time || "00:00"}`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function replayDaysOf(e: EventRecord): string {
  if (!e.live_end_at || !e.replay_available_until) return "";
  const days = Math.round(
    (new Date(e.replay_available_until).getTime() - new Date(e.live_end_at).getTime()) / DAY_MS,
  );
  return days > 0 ? String(days) : "";
}

const digits = (n: number | null | undefined) => (n ? String(n) : "");

export function toDraft(e: EventRecord): EventDraft {
  const [startDate, startTime] = localParts(e.start_time);
  const [endDate, endTime] = localParts(e.live_end_at);
  return {
    title: e.title,
    desc: e.desc ?? "",
    titleEn: e.titleEn ?? "",
    descEn: e.descEn ?? "",
    startDate,
    startTime,
    endDate,
    endTime,
    priceStandard: digits(e.price_standard),
    priceMulti3: digits(e.price_multi3),
    priceMulti5: digits(e.price_multi5),
    replayPrice: digits(e.replay_price),
    replayDays: replayDaysOf(e),
    image: e.image ?? "",
  };
}

export function validateDraft(d: EventDraft, web: boolean): EventErrors {
  const errors: EventErrors = {};
  if (!d.title.trim()) errors.title = "Нэрийг оруулна уу.";
  if (!d.startDate) errors.startDate = "Эхлэх өдрийг сонгоно уу.";
  if (!d.startTime) errors.startTime = "Эхлэх цагийг оруулна уу.";
  if (web) {
    if (d.endTime && !d.endDate) errors.endDate = "Дуусах өдрийг сонгоно уу.";
    const start = toIso(d.startDate, d.startTime);
    const end = d.endDate && d.endTime ? toIso(d.endDate, d.endTime) : null;
    if (d.endDate && !d.endTime) errors.endTime = "Дуусах цагийг оруулна уу.";
    if (start && end && end <= start) errors.endTime = "Дуусах цаг эхлэх цагаас хойш байх ёстой.";
    if (Number(d.replayDays) > 0 && !end && !errors.endTime)
      errors.replayDays = "Эхлээд дуусах өдөр, цагийг оруулна уу.";
  }
  return errors;
}

/** Fields shared by create and update. */
export function draftToEvent(d: EventDraft, web: boolean) {
  const start = toIso(d.startDate, d.startTime);
  const end = web && d.endDate && d.endTime ? toIso(d.endDate, d.endTime) : null;
  const days = Number(d.replayDays) || 0;
  return {
    title: d.title.trim(),
    desc: d.desc.trim(),
    titleEn: d.titleEn.trim(),
    descEn: d.descEn.trim(),
    start_time: start ?? "",
    live_end_at: end,
    replay_available_until:
      end && days > 0 ? new Date(new Date(end).getTime() + days * DAY_MS).toISOString() : null,
    price_standard: Number(d.priceStandard) || null,
    price_multi3: Number(d.priceMulti3) || null,
    price_multi5: Number(d.priceMulti5) || null,
    replay_price: Number(d.replayPrice) || 0,
    image: d.image.trim(),
  };
}

/** Only what the admin really changed moves; everything else stays as stored. */
export function applyDraft(e: EventRecord, before: EventDraft, d: EventDraft): EventRecord {
  const web = !!e.showOnWeb;
  const v = draftToEvent(d, web);
  const changed = (...keys: (keyof EventDraft)[]) => keys.some((k) => before[k] !== d[k]);
  const next: EventRecord = {
    ...e,
    title: v.title,
    desc: v.desc,
    titleEn: v.titleEn,
    descEn: v.descEn,
  };
  if (changed("startDate", "startTime")) {
    // The live start follows the event start unless it was set apart.
    if (!e.live_start_at || e.live_start_at === e.start_time || sameInstant(e.live_start_at, e.start_time))
      next.live_start_at = e.live_start_at ? v.start_time : e.live_start_at;
    next.start_time = v.start_time;
  }
  if (web) {
    if (changed("endDate", "endTime")) next.live_end_at = v.live_end_at;
    if (changed("endDate", "endTime", "replayDays")) next.replay_available_until = v.replay_available_until;
    if (changed("priceStandard")) {
      next.price_standard = v.price_standard;
      next.live_price = v.price_standard ?? 0;
      next.base = v.price_standard ?? 0;
    }
    if (changed("priceMulti3")) next.price_multi3 = v.price_multi3;
    if (changed("priceMulti5")) next.price_multi5 = v.price_multi5;
    if (changed("replayPrice")) next.replay_price = v.replay_price;
  }
  if (changed("image")) {
    next.image = v.image;
    next.thumbnail_url = v.image || null;
  }
  return next;
}

function sameInstant(a: string, b: string): boolean {
  return new Date(a).getTime() === new Date(b).getTime();
}

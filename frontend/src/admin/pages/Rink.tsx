import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  Columns,
  FormBar,
  ImageField,
  INPUT_CLS,
  NumberField,
  NumberInput,
  PageHeader,
  Section,
  TextField,
  Toggle,
} from "../components/Form";
import { Stats } from "../components/Stats";
import { Link } from "react-router-dom";
import type {
  AdminRink,
  AdminRinkInput,
  AdminRinkLive,
  AdminRinkRefund,
  AdminRinkSession,
  RinkPayKind,
} from "@cs360/shared";
import { api } from "../../lib/api";
import {
  mnt,
  minutesLabel,
  minutesLeft,
  ubClock,
} from "../../pages/Rink/format";
import { useConfirm } from "../components/ConfirmDialog";
import { useToast } from "../components/Toast";
import { LoadingState } from "../components/Skeleton";
import DatePicker from "../components/DatePicker";
import { RinkExportDialog } from "../components/RinkExportDialog";
import {
  ADMIN_ALERT_CLS,
  ADMIN_BADGE_CLS,
  ADMIN_BADGE_PAID_CLS,
  ADMIN_BTN_CLS,
  ADMIN_BTN_DANGER_CLS,
  ADMIN_BTN_PRIMARY_CLS,
  ADMIN_BTN_SM_CLS,
  ADMIN_EMPTY_CLS,
  ADMIN_TABLE_CLS,
  ADMIN_TABLE_WRAP_CLS,
  ADMIN_TABS_CLS,
} from "../_adminStyles";

const LIVE_REFRESH_MS = 10_000;

const ERRORS: Record<string, string> = {
  count_below_out:
    "Гутлын тоог одоо гадуур байгаа тооноос бага болгох боломжгүй.",
  invalid_price: "Размер бүрийн үнийг оруулна уу.",
  duplicate_size: "Размер давхардсан байна.",
  sizes_required: "Дор хаяж нэг размер оруулна уу.",
  invalid_input: "Мэдээлэл буруу байна. Талбаруудаа шалгана уу.",
  title_required: "Нэр оруулна уу.",
};

type SizeRow = { size: string; price: string; count: string };
type Form = {
  title: string;
  image: string;
  duration: string;
  overtime: string;
  on_sale: boolean;
  sizes: SizeRow[];
};

const EMPTY_FORM: Form = {
  title: "Мөсөн гулгуур",
  image: "",
  duration: "120",
  overtime: "3000",
  on_sale: true,
  sizes: [],
};

function toForm(r: AdminRink): Form {
  return {
    title: r.title,
    image: r.image ?? "",
    duration: String(r.duration_minutes),
    overtime: String(r.overtime_per_minute),
    on_sale: r.on_sale,
    sizes: r.sizes.map((s) => ({
      size: s.size,
      price: String(s.price),
      count: String(s.count),
    })),
  };
}

function toInput(f: Form): AdminRinkInput | string {
  const int = (s: string) => (/^\d+$/.test(s.trim()) ? Number(s.trim()) : NaN);
  const duration = int(f.duration);
  const overtime = int(f.overtime);
  if (!f.title.trim()) return "Нэр оруулна уу.";
  if (Number.isNaN(duration) || duration < 1)
    return "Гулгах хугацааг минутаар оруулна уу.";
  if (Number.isNaN(overtime)) return "Хэтэрсэн минутын төлбөрийг оруулна уу.";
  const sizes = f.sizes
    .filter((s) => s.size.trim() || s.price.trim() || s.count.trim())
    .map((s) => ({
      size: s.size.trim(),
      price: int(s.price),
      count: int(s.count || "0"),
    }));
  if (sizes.length === 0) return "Дор хаяж нэг размер оруулна уу.";
  if (sizes.some((s) => !s.size || Number.isNaN(s.count)))
    return "Размер бүрийн дугаар, тоог оруулна уу.";
  const unpriced = sizes.find((s) => Number.isNaN(s.price) || s.price < 1);
  if (unpriced) return `Размер ${unpriced.size}: үнийг оруулна уу.`;
  return {
    title: f.title.trim(),
    image: f.image.trim(),
    duration_minutes: duration,
    overtime_per_minute: overtime,
    on_sale: f.on_sale,
    sizes,
  };
}

function RinkSettings({
  rink,
  onSaved,
}: {
  rink: AdminRink | null;
  onSaved: (r: AdminRink) => void;
}) {
  const toast = useToast();
  const [form, setForm] = useState<Form>(rink ? toForm(rink) : EMPTY_FORM);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const outBySize = new Map(rink?.sizes.map((s) => [s.size, s]) ?? []);

  useEffect(() => {
    if (rink) setForm(toForm(rink));
  }, [rink]);

  const set = <K extends keyof Form>(k: K, v: Form[K]) =>
    setForm((f) => ({ ...f, [k]: v }));
  const setSize = (i: number, patch: Partial<SizeRow>) =>
    setForm((f) => ({
      ...f,
      sizes: f.sizes.map((s, j) => (j === i ? { ...s, ...patch } : s)),
    }));

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    const input = toInput(form);
    if (typeof input === "string") return setError(input);
    setBusy(true);
    const res = rink
      ? await api.admin.rink.update(rink.id, input)
      : await api.admin.rink.create(input);
    setBusy(false);
    if (!res.ok)
      return setError(ERRORS[res.error] ?? `Хадгалж чадсангүй (${res.error}).`);
    toast.success("Өөрчлөлт хадгалагдлаа.");
    onSaved(res.data);
  };

  return (
    <form
      onSubmit={onSubmit}
      noValidate
      className="flex max-w-[860px] flex-col gap-5"
    >
      <Section title="Киоск дээр зарах">
        <Toggle
          label="Мөсөн гулгуурын тасалбар зарж байна"
          hint="Унтраавал киоск дээрээс алга болно. Аль хэдийн авсан тасалбарт нөлөөлөхгүй."
          checked={form.on_sale}
          onChange={(v) => set("on_sale", v)}
        />
        <TextField
          label="Нэр"
          required
          value={form.title}
          onChange={(v) => set("title", v)}
          hint="Киоск болон тасалбар дээр харагдана."
        />
        <ImageField
          label="Kiosk-ийн баннер зураг"
          hint="Kiosk-ийн нүүр болон мөсөн гулгуурын хуудасны дээд хэсэгт гарна. Хэвтээ зураг (жишээ нь 1920×720). Захууд нь бага зэрэг тайрагдаж болох тул гол хэсгийг голд нь байрлуулна. Оруулахгүй бол энгийн дэвсгэр гарна."
          value={form.image}
          onChange={(v) => set("image", v)}
          ratio="3 / 1"
          maxWidth={560}
          disabled={busy}
        />
      </Section>

      <Section title="Хугацаа">
        <Columns>
          <NumberField
            label="Гулгах хугацаа"
            required
            value={form.duration}
            onChange={(v) => set("duration", v)}
            unit="минут"
            placeholder="120"
            hint="Киоскоос авсан тасалбарын хугацаа. Худалдан авмагц эхэлнэ."
          />
          <NumberField
            label="Хэтэрсэн минут бүрийн төлбөр"
            required
            value={form.overtime}
            onChange={(v) => set("overtime", v)}
            unit="₮"
            placeholder="3,000"
            hint={
              form.overtime
                ? `Эхний 10 минут үнэгүй. Жишээ: 25 минут хэтэрвэл 15 минутынх, ${mnt(Number(form.overtime) * 15)}.`
                : "Эхний 10 минут хэтэрвэл төлбөргүй."
            }
          />
        </Columns>
      </Section>

      <Section
        title="Гутал ба үнэ"
        hint="Размер бүрийн үнэ, хэдэн хос байгааг оруулна. Бүгд гадуур байгаа размер киоск дээр зарагдахгүй."
      >
        {form.sizes.length > 0 && (
          <div>
            <div
              className={`${SIZE_ROW_CLS} border-b border-[#e6e8ee] pb-2 text-[12.5px] text-zinc-600 max-[640px]:hidden`}
              aria-hidden="true"
            >
              <span>Размер</span>
              <span>Үнэ</span>
              <span>Нийт хос</span>
              <span>Одоо гадуур</span>
              <span>Үлдсэн</span>
              <span />
            </div>
            {form.sizes.map((s, i) => {
              const live = outBySize.get(s.size.trim());
              const out = live?.out ?? 0;
              return (
                <div
                  key={i}
                  className={`${SIZE_ROW_CLS} border-b border-[#eceef3] py-3`}
                >
                  <div>
                    <span className={SIZE_LABEL_CLS}>Размер</span>
                    <input
                      aria-label={`${i + 1}-р размер`}
                      inputMode="numeric"
                      className={INPUT_CLS}
                      value={s.size}
                      placeholder="38"
                      onChange={(e) => setSize(i, { size: e.target.value })}
                    />
                  </div>
                  <div>
                    <span className={SIZE_LABEL_CLS}>Үнэ</span>
                    <NumberInput
                      aria-label={`Размер ${s.size || i + 1}: үнэ`}
                      value={s.price}
                      onChange={(v) => setSize(i, { price: v })}
                      unit="₮"
                      placeholder="15,000"
                    />
                  </div>
                  <div>
                    <span className={SIZE_LABEL_CLS}>Нийт хос</span>
                    <NumberInput
                      aria-label={`Размер ${s.size || i + 1}: нийт хос`}
                      value={s.count}
                      onChange={(v) => setSize(i, { count: v })}
                      placeholder="0"
                    />
                  </div>
                  <span className="text-[14px] tabular-nums text-zinc-700">
                    <span className={SIZE_LABEL_CLS}>Одоо гадуур</span>
                    {out}
                  </span>
                  <span className="text-[14px] tabular-nums text-zinc-700">
                    <span className={SIZE_LABEL_CLS}>Үлдсэн</span>
                    {live ? live.available : "—"}
                  </span>
                  <div className="text-right max-[640px]:!col-span-6 max-[640px]:text-left">
                    <button
                      type="button"
                      className={`${ADMIN_BTN_CLS} ${ADMIN_BTN_SM_CLS} ${ADMIN_BTN_DANGER_CLS}`}
                      disabled={out > 0}
                      title={
                        out > 0
                          ? "Гадуур байгаа гутал буцаж ирсний дараа хасна"
                          : undefined
                      }
                      aria-label={`Размер ${s.size || i + 1}: хасах`}
                      onClick={() =>
                        set(
                          "sizes",
                          form.sizes.filter((_, j) => j !== i),
                        )
                      }
                    >
                      Хасах
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        <div>
          <button
            type="button"
            className={ADMIN_BTN_CLS}
            onClick={() =>
              set("sizes", [...form.sizes, { size: "", price: "", count: "" }])
            }
          >
            Размер нэмэх
          </button>
        </div>
      </Section>

      <FormBar error={error}>
        <button
          type="submit"
          disabled={busy}
          className={`${ADMIN_BTN_CLS} ${ADMIN_BTN_PRIMARY_CLS}`}
        >
          {busy
            ? "Хадгалж байна…"
            : rink
              ? "Өөрчлөлтийг хадгалах"
              : "Мөсөн гулгуур нээх"}
        </button>
      </FormBar>
    </form>
  );
}

const SIZE_ROW_CLS =
  "grid grid-cols-[110px_160px_110px_1fr_1fr_84px] items-center gap-4 max-[640px]:grid-cols-6 max-[640px]:items-start max-[640px]:gap-3 max-[640px]:[&>*]:col-span-2 max-[640px]:[&>*:nth-child(-n+2)]:col-span-3";
const SIZE_LABEL_CLS =
  "hidden max-[640px]:block mb-1 text-[12.5px] text-zinc-600";

type PayFilter = "all" | RinkPayKind;
/** "Карт" is the kiosk's card reader; "POS" is the Касс's terminal. */
const PAY_LABEL: Record<RinkPayKind, string> = {
  qpay: "QPay",
  card: "Карт",
  pos: "POS",
  cash: "Бэлэн",
  transfer: "Дансаар",
};

/** Overtime by card is always taken on the Касс's POS. */
const overtimeLabel = (via: "qpay" | "cash" | "card") => (via === "card" ? "POS" : PAY_LABEL[via]);

/** Бүгд / QPay / Карт / POS / Бэлэн: how the ticket was paid (POS and cash only at the Касс). */
function PayFilterBar({
  value,
  onChange,
  rows,
}: {
  value: PayFilter;
  onChange: (v: PayFilter) => void;
  rows: AdminRinkSession[];
}) {
  const count = (v: PayFilter) =>
    v === "all"
      ? rows.length
      : rows.filter((r) => r.payment_method === v).length;
  return (
    <div
      role="group"
      aria-label="Тасалбарыг юугаар төлснөөр шүүх"
      className="flex flex-wrap items-center gap-2"
    >
      <span className="text-[13px] text-zinc-600 mr-1">Тасалбарын төлбөр:</span>
      <div className="inline-flex rounded-lg border border-[#e4e4e7] bg-zinc-50 p-0.5">
        {(["all", "qpay", "card", "pos", "cash", "transfer"] as PayFilter[]).map((v) => (
          <button
            key={v}
            type="button"
            aria-pressed={value === v}
            onClick={() => onChange(v)}
            className={`cursor-pointer rounded-md border-0 px-3.5 py-1.5 font-[inherit] text-[13px] font-medium transition-colors max-[640px]:min-h-[40px] ${
              value === v
                ? "bg-white text-[#1A26A0] shadow-[0_1px_2px_rgba(16,24,40,0.08)]"
                : "bg-transparent text-zinc-600 hover:text-zinc-900"
            }`}
          >
            {v === "all" ? "Бүгд" : PAY_LABEL[v]}{" "}
            <span className="tabular-nums text-zinc-400">{count(v)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function PayBadge({ method, cash = 0 }: { method: AdminRinkSession["payment_method"]; cash?: number }) {
  if (!method) return <span className="text-zinc-400">—</span>;
  return (
    <span className="inline-flex flex-wrap gap-1">
      <span
        className={`${ADMIN_BADGE_CLS} ${method === "qpay" ? "!bg-blue-50 !text-[#1A26A0]" : method === "cash" ? "!bg-emerald-50 !text-emerald-800" : method === "pos" ? "!bg-amber-50 !text-amber-800" : method === "transfer" ? "!bg-violet-50 !text-violet-800" : "!bg-zinc-100 !text-zinc-700"}`}
      >
        {PAY_LABEL[method]}
      </span>
      {/* Mixed payment: part was taken in cash. */}
      {cash > 0 && (
        <span className={`${ADMIN_BADGE_CLS} !bg-emerald-50 !text-emerald-800`} title={`Үүнээс бэлнээр ${mnt(cash)}`}>
          + Бэлэн {mnt(cash)}
        </span>
      )}
    </span>
  );
}

/** Sold as the sled + skating package. */
function PackageBadge() {
  return <span className={`${ADMIN_BADGE_CLS} !bg-sky-50 !text-sky-800 ml-1.5`}>Багц</span>;
}

/** A time with the staff member underneath; `none` names who it was when nobody was. */
function Scanned({
  at,
  by,
  none = "Тодорхойгүй",
}: {
  at: string | null;
  by: string | null;
  none?: string;
}) {
  if (!at) return <>—</>;
  return (
    <>
      <span className="block tabular-nums text-zinc-900">{ubClock(at)}</span>
      <span className="block text-[12.5px] text-zinc-600">{by ?? none}</span>
    </>
  );
}

function SessionTable({
  title,
  rows,
  now,
  kind,
  onCash,
  onStart,
  filtered,
}: {
  title: string;
  rows: AdminRinkSession[];
  now: number;
  kind: "active" | "overdue" | "done" | "waiting";
  onCash?: (s: AdminRinkSession) => void;
  /** Start the time by hand on a ticket that never started. */
  onStart?: (s: AdminRinkSession) => void;
  /** A payment filter is on: an empty list says so. */
  filtered?: boolean;
}) {
  return (
    <section>
      <h3 className="m-0 mb-2.5 text-[14px] font-semibold text-zinc-900">
        {title}{" "}
        <span className="text-zinc-400 font-normal">({rows.length})</span>
      </h3>
      {rows.length === 0 ? (
        <div className={ADMIN_EMPTY_CLS}>
          {filtered
            ? "Энэ төлбөрөөр авсан тасалбар алга."
            : kind === "active" || kind === "waiting"
              ? "Одоогоор гулгаж буй хүн алга."
              : kind === "overdue"
                ? "Нэмэлт төлбөр төлөх хүн алга."
                : "Энэ өдөр дууссан тасалбар алга."}
        </div>
      ) : (
        <div className={ADMIN_TABLE_WRAP_CLS}>
          <table className={ADMIN_TABLE_CLS}>
            <thead>
              <tr>
                <th>Дугаар</th>
                <th>Гутал</th>
                <th className="max-[640px]:hidden">Төлбөр</th>
                <th className="max-[640px]:hidden">Эхэлсэн (зарсан)</th>
                {kind === "active" || kind === "waiting" ? (
                  <th>Дуусах</th>
                ) : (
                  <th className="max-[640px]:hidden">Гутал хураасан</th>
                )}
                <th>
                  {kind === "active" || kind === "waiting"
                    ? "Үлдсэн"
                    : "Нэмэлт төлбөр"}
                </th>
                {kind !== "active" && kind !== "waiting" && (
                  <th>{kind === "overdue" ? "" : "Төлсөн"}</th>
                )}
                {kind === "waiting" && <th />}
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => {
                const left = s.ends_at ? minutesLeft(s.ends_at, now) : 0;
                return (
                  <tr
                    key={s.code}
                    className={
                      kind === "active"
                        ? left < 0
                          ? "bg-red-50"
                          : left <= 5
                            ? "bg-amber-50"
                            : undefined
                        : undefined
                    }
                  >
                    <td>
                      <span className="block text-[16px] font-bold leading-tight tabular-nums text-zinc-900">
                        {s.number ?? "—"}
                      </span>
                      <span className="block text-[12.5px] tabular-nums text-zinc-600">
                        {s.phone ?? "—"}
                      </span>
                      <span className="hidden max-[640px]:block mt-1">
                        <PayBadge method={s.payment_method} cash={s.cash_amount} />
                      </span>
                      <span className="hidden max-[640px]:block mt-1 text-[12.5px] text-zinc-600">
                        {kind === "waiting"
                          ? `Зарсан: ${ubClock(s.paid_at)} ${s.channel === "cashier" ? "касс" : "киоск"}`
                          : `Эхэлсэн: ${ubClock(s.started_at)} ${s.started_by_name ?? "киоск"}`}
                      </span>
                      {kind !== "active" && kind !== "waiting" && (
                        <span className="hidden max-[640px]:block text-[12.5px] text-zinc-600">
                          Хураасан: {ubClock(s.ended_at)}{" "}
                          {s.ended_by_name ?? "тодорхойгүй"}
                        </span>
                      )}
                    </td>
                    <td>
                      {s.size}
                      {s.package && <PackageBadge />}
                    </td>
                    <td className="max-[640px]:hidden">
                      <PayBadge method={s.payment_method} cash={s.cash_amount} />
                    </td>
                    <td className="max-[640px]:hidden">
                      {/* Time starts at purchase: no staff name means the kiosk sold it. */}
                      <Scanned
                        at={kind === "waiting" ? s.paid_at : s.started_at}
                        by={s.started_by_name}
                        none={s.channel === "cashier" ? "Касс" : "Киоск"}
                      />
                    </td>
                    {kind === "waiting" ? (
                      <td>—</td>
                    ) : kind === "active" ? (
                      <td className="tabular-nums">{ubClock(s.ends_at)}</td>
                    ) : (
                      <td className="max-[640px]:hidden">
                        <Scanned at={s.ended_at} by={s.ended_by_name} />
                      </td>
                    )}
                    <td
                      className={
                        kind === "active" && left < 0
                          ? "text-red-600 font-semibold"
                          : undefined
                      }
                    >
                      {kind === "waiting"
                        ? s.package
                          ? s.sled_returned_at
                            ? "Чаргаа буцаасан"
                            : s.sled_ends_at
                              ? `Чарга ${ubClock(s.sled_ends_at)} хүртэл`
                              : "Чарга аваагүй"
                          : "Цаг эхлээгүй"
                        : kind === "active"
                          ? minutesLabel(left)
                          : s.overtime_amount
                            ? `${s.overtime_minutes} мин · ${mnt(s.overtime_amount)}`
                            : "—"}
                    </td>
                    {kind === "waiting" && (
                      <td className="!pl-0">
                        <button
                          type="button"
                          className={`${ADMIN_BTN_CLS} ${ADMIN_BTN_SM_CLS} whitespace-nowrap`}
                          onClick={() => onStart?.(s)}
                        >
                          Эхлүүлэх
                        </button>
                      </td>
                    )}
                    {kind === "overdue" && (
                      <td className="!pl-0">
                        <button
                          type="button"
                          className={`${ADMIN_BTN_CLS} ${ADMIN_BTN_SM_CLS} whitespace-nowrap`}
                          onClick={() => onCash?.(s)}
                        >
                          <span className="max-[640px]:hidden">
                            Бэлнээр төлсөн
                          </span>
                          <span className="hidden max-[640px]:inline">
                            Бэлэн
                          </span>
                        </button>
                      </td>
                    )}
                    {kind === "done" && (
                      <td>
                        {s.overtime_paid_via ? (
                          <>
                            <span
                              className={`${ADMIN_BADGE_CLS} ${ADMIN_BADGE_PAID_CLS}`}
                            >
                              {overtimeLabel(s.overtime_paid_via)}
                            </span>
                            {s.settled_by_name && (
                              <span className="block mt-0.5 text-[12.5px] text-zinc-600">
                                {s.settled_by_name}
                              </span>
                            )}
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** Tickets refunded at the Касс that day; none of this money is in the takings. */
function RefundTable({ title, rows, filtered }: { title: string; rows: AdminRinkRefund[]; filtered: boolean }) {
  return (
    <section>
      <h3 className="m-0 mb-2.5 text-[14px] font-semibold text-zinc-900">
        {title}{" "}
        <span className="text-zinc-400 font-normal">({rows.length})</span>
      </h3>
      {rows.length === 0 ? (
        <div className={ADMIN_EMPTY_CLS}>
          {filtered ? "Энэ төлбөрөөр авсан тасалбар алга." : "Энэ өдөр буцаасан тасалбар алга."}
        </div>
      ) : (
        <div className={ADMIN_TABLE_WRAP_CLS}>
          <table className={ADMIN_TABLE_CLS}>
            <thead>
              <tr>
                <th>Дугаар</th>
                <th>Гутал</th>
                <th className="max-[640px]:hidden">Төлбөр</th>
                <th className="max-[640px]:hidden">Зарсан</th>
                <th>Буцаасан</th>
                <th>Буцаасан дүн</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.code}>
                  <td>
                    <span className="block text-[16px] font-bold leading-tight tabular-nums text-zinc-900">
                      {s.number ?? "—"}
                    </span>
                    <span className="block text-[12.5px] tabular-nums text-zinc-600">{s.phone ?? "—"}</span>
                    <span className="hidden max-[640px]:block mt-1">
                      <PayBadge method={s.payment_method} cash={s.cash_amount} />
                    </span>
                  </td>
                  <td>
                    {s.size}
                    {s.package && <PackageBadge />}
                  </td>
                  <td className="max-[640px]:hidden">
                    <PayBadge method={s.payment_method} cash={s.cash_amount} />
                  </td>
                  <td className="max-[640px]:hidden">
                    <Scanned at={s.paid_at} by={s.started_by_name} none="Киоск" />
                  </td>
                  <td>
                    <Scanned at={s.refunded_at} by={s.refunded_by_name} />
                  </td>
                  <td className="tabular-nums">{mnt(s.refund_amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

type TabId = "now" | "done" | "refunded" | "settings";

const DAY_STEP_CLS =
  "h-10 w-10 grid place-items-center rounded-md border border-solid border-[#e4e4e7] bg-white text-zinc-600 cursor-pointer hover:border-zinc-300 hover:text-zinc-900 disabled:opacity-35 disabled:cursor-not-allowed max-[640px]:h-11 max-[640px]:w-11";

/** YYYY-MM-DD moved by `n` days. */
function shiftDay(ymd: string, n: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Today's date in Ulaanbaatar as YYYY-MM-DD. */
function ubToday(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ulaanbaatar",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export default function Rink() {
  const [tab, setTab] = useState<TabId>("now");
  const [pay, setPay] = useState<PayFilter>("all");
  const confirm = useConfirm();
  const toast = useToast();
  const [rinks, setRinks] = useState<AdminRink[] | null>(null);
  const [live, setLive] = useState<AdminRinkLive | null>(null);
  const [loadError, setLoadError] = useState("");
  const [now, setNow] = useState(Date.now());
  // The day for the money and the finished list; null is today.
  const [day, setDay] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const loadRinks = useCallback(async () => {
    const res = await api.admin.rink.list();
    if (!res.ok)
      return setLoadError(
        "Мөсөн гулгуурын мэдээлэл ачаалагдсангүй. Хуудсыг дахин ачаална уу.",
      );
    setRinks(res.data);
  }, []);

  const loadLive = useCallback(async () => {
    const res = await api.admin.rink.live(day);
    if (res.ok) {
      setLive(res.data);
      setNow(Date.now());
    }
  }, [day]);

  useEffect(() => {
    void loadRinks();
    void loadLive();
    const t = setInterval(() => void loadLive(), LIVE_REFRESH_MS);
    const clock = setInterval(() => setNow(Date.now()), 15_000);
    return () => {
      clearInterval(t);
      clearInterval(clock);
    };
  }, [loadRinks, loadLive]);

  const onCash = async (s: AdminRinkSession) => {
    const ok = await confirm({
      title: "Бэлэн мөнгө авсан уу?",
      message: `${s.number ? `№${s.number}` : s.code}${s.phone ? ` (${s.phone})` : ""} — ${mnt(s.overtime_amount)} бэлнээр авсан гэж бүртгэж, гутлыг буцаан зарна.`,
      confirmLabel: "Авсан, бүртгэх",
      cancelLabel: "Болих",
    });
    if (!ok) return;
    const res = await api.scanner.overtimeCash(s.code);
    if (!res.ok)
      return toast.error(
        res.error === "qpay_partly_paid"
          ? "QPay-ээр дутуу төлсөн байна. Бэлнээр бүртгэхээс өмнө шалгана уу."
          : "Бүртгэж чадсангүй.",
      );
    if (res.data.overtime_paid_via === "qpay")
      toast.error("QPay-ээр аль хэдийн төлсөн байна. Бэлэн мөнгө бүү аваарай.");
    else toast.success("Бүртгэлээ.");
    void loadLive();
    void loadRinks();
  };

  const onStart = async (s: AdminRinkSession) => {
    const ok = await confirm({
      title: "Цагийг эхлүүлэх үү?",
      message: `${s.number ? `№${s.number}` : s.code}, размер ${s.size}: цаг одооноос эхэлж, ${s.duration_minutes} минутын дараа дуусна.`,
      confirmLabel: "Эхлүүлэх",
      cancelLabel: "Болих",
    });
    if (!ok) return;
    const res = await api.scanner.scan(s.code);
    if (!res.ok) return toast.error("Эхлүүлж чадсангүй.");
    if (res.data.verdict === "started")
      toast.success(
        `${s.number ?? s.code}: цаг эхэллээ, ${ubClock(res.data.ticket?.ends_at)}-д дуусна.`,
      );
    else if (res.data.verdict === "expired")
      toast.error("Өмнөх өдрийн тасалбар тул хүчингүй боллоо.");
    else toast.error("Энэ тасалбарын цаг аль хэдийн эхэлсэн байна.");
    void loadLive();
  };

  if (loadError) return <div className={ADMIN_ALERT_CLS}>{loadError}</div>;
  if (!rinks) return <LoadingState />;

  const rink = rinks[0] ?? null;
  const byPay = (rows: AdminRinkSession[]) =>
    pay === "all" ? rows : rows.filter((r) => r.payment_method === pay);
  const filtered = pay !== "all";
  const sales = live?.totals.sales;
  const today = ubToday();
  const shownDay = live?.day ?? day ?? today;
  const isToday = shownDay === today;
  const dayLabel = shownDay.replaceAll("-", ".");
  const pickDay = (v: string) => setDay(v >= today ? null : v);

  return (
    <>
      <PageHeader
        title="Мөсөн гулгуур"
        lead="Гулгаж буй хүмүүс, хэтэрсэн хугацааны төлбөр, үнэ ба гутлын тохиргоо."
      >
        <button type="button" className={ADMIN_BTN_CLS} onClick={() => setExporting(true)}>
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M12 3v12" />
            <polyline points="7 10 12 15 17 10" />
            <path d="M5 21h14" />
          </svg>
          Excel татах
        </button>
        <Link to="/scanner" className={ADMIN_BTN_CLS}>
          Касс, LED
        </Link>
      </PageHeader>

      {exporting && (
        <RinkExportDialog today={today} day={shownDay} onClose={() => setExporting(false)} />
      )}

      {rink && (
        <div className="flex flex-wrap items-center gap-2 mb-3 text-[14px]">
          <span className="text-zinc-600 mr-1">Орлого, дууссан тасалбар</span>
          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              aria-label="Өмнөх өдөр"
              onClick={() => pickDay(shiftDay(shownDay, -1))}
              className={DAY_STEP_CLS}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <polyline points="15 18 9 12 15 6" />
              </svg>
            </button>
            <DatePicker
              aria-label="Өдөр сонгох"
              value={shownDay}
              onChange={(v) => v && pickDay(v)}
              max={today}
              allowPast
              clearable={false}
              className="w-[150px]"
            />
            <button
              type="button"
              aria-label="Дараагийн өдөр"
              disabled={isToday}
              onClick={() => pickDay(shiftDay(shownDay, 1))}
              className={DAY_STEP_CLS}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <polyline points="9 18 15 12 9 6" />
              </svg>
            </button>
          </div>
          {!isToday && (
            <button
              type="button"
              className={`${ADMIN_BTN_CLS} ${ADMIN_BTN_SM_CLS}`}
              onClick={() => setDay(null)}
            >
              Өнөөдөр рүү буцах
            </button>
          )}
        </div>
      )}

      {live && (
        <Stats
          items={[
            { label: "Мөсөн талбай дээр", value: String(live.totals.on_ice) },
            {
              label: "Төлбөр хүлээж буй",
              value: String(live.totals.overdue),
              tone: live.totals.overdue > 0 ? "bad" : undefined,
            },
            {
              label: isToday ? "Өнөөдөр зарсан" : `${dayLabel}-нд зарсан`,
              value: String(live.totals.sold_today),
              sub: sales
                ? `QPay ${sales.qpay.count} · Карт ${sales.card.count} · POS ${sales.pos?.count ?? 0} · Бэлэн ${sales.cash?.count ?? 0} · Дансаар ${sales.transfer?.count ?? 0}`
                : undefined,
            },
            {
              label: "Тасалбарын орлого",
              value: mnt(
                (sales?.qpay.amount ?? 0) +
                  (sales?.card.amount ?? 0) +
                  (sales?.pos?.amount ?? 0) +
                  (sales?.cash?.amount ?? 0) +
                  (sales?.transfer?.amount ?? 0),
              ),
              sub: sales
                ? `QPay ${mnt(sales.qpay.amount)} · Карт ${mnt(sales.card.amount)} · POS ${mnt(sales.pos?.amount ?? 0)} · Бэлэн ${mnt(sales.cash?.amount ?? 0)} · Дансаар ${mnt(sales.transfer?.amount ?? 0)}`
                : undefined,
            },
            {
              label: "Нэмэлт төлбөр",
              value: mnt(
                live.totals.overtime_paid_qpay +
                  live.totals.overtime_paid_cash +
                  (live.totals.overtime_paid_pos ?? 0),
              ),
              sub: `QPay ${mnt(live.totals.overtime_paid_qpay)} · POS ${mnt(live.totals.overtime_paid_pos ?? 0)} · Бэлэн ${mnt(live.totals.overtime_paid_cash)}`,
            },
            {
              label: "Буцаалт (орлогод ороогүй)",
              value: mnt(live.totals.refunds?.amount ?? 0),
              sub: `${live.totals.refunds?.count ?? 0} тасалбар`,
            },
          ]}
        />
      )}

      {rink && (
        <div className={ADMIN_TABS_CLS}>
          {(
            [
              [
                "now",
                `Одоо${live ? ` (${live.active.length + live.overdue.length + (live.waiting?.length ?? 0)})` : ""}`,
              ],
              [
                "done",
                `${isToday ? "Дууссан" : `${dayLabel} дууссан`}${live ? ` (${live.done_today.length})` : ""}`,
              ],
              ["refunded", `Буцаасан${live ? ` (${live.refunded?.length ?? 0})` : ""}`],
              ["settings", "Тохиргоо"],
            ] as [TabId, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={tab === id ? "is-active" : undefined}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {rink && live && tab === "now" && (
        <div className="flex flex-col gap-4">
          <PayFilterBar
            value={pay}
            onChange={setPay}
            rows={[...live.overdue, ...live.active, ...(live.waiting ?? [])]}
          />
          {live.overdue.length > 0 && (
            <SessionTable
              title="Нэмэлт төлбөр төлөх хүмүүс"
              rows={byPay(live.overdue)}
              now={now}
              kind="overdue"
              onCash={onCash}
              filtered={filtered}
            />
          )}
          <SessionTable
            title="Мөсөн талбайд"
            rows={byPay(live.active)}
            now={now}
            kind="active"
            filtered={filtered}
          />
          {(live.waiting?.length ?? 0) > 0 && (
            <SessionTable
              title="Зарагдсан, цаг эхлээгүй"
              rows={byPay(live.waiting)}
              now={now}
              kind="waiting"
              onStart={onStart}
              filtered={filtered}
            />
          )}
        </div>
      )}
      {rink && live && tab === "done" && (
        <div className="flex flex-col gap-4">
          <PayFilterBar value={pay} onChange={setPay} rows={live.done_today} />
          <SessionTable
            title={isToday ? "Өнөөдөр дууссан" : `${dayLabel}-нд дууссан`}
            rows={byPay(live.done_today)}
            now={now}
            kind="done"
            filtered={filtered}
          />
        </div>
      )}

      {rink && live && tab === "refunded" && (
        <div className="flex flex-col gap-4">
          <PayFilterBar value={pay} onChange={setPay} rows={live.refunded ?? []} />
          <RefundTable
            title={isToday ? "Өнөөдөр буцаасан" : `${dayLabel}-нд буцаасан`}
            rows={(live.refunded ?? []).filter((r) => pay === "all" || r.payment_method === pay)}
            filtered={filtered}
          />
        </div>
      )}

      {/* Kept mounted so unsaved edits survive switching tabs. */}
      <div className={rink && tab !== "settings" ? "hidden" : undefined}>
        <RinkSettings
          rink={rink}
          onSaved={(r) =>
            setRinks((list) => [
              r,
              ...(list ?? []).filter((x) => x.id !== r.id),
            ])
          }
        />
      </div>
    </>
  );
}

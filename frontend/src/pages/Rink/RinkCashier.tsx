import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { QRCodeSVG } from "qrcode.react";
import type {
  PaymentMethod,
  RinkCashierInfo,
  RinkCashierLive,
  RinkCashierSale,
  RinkOvertimeInvoice,
  RinkRefundTicket,
  RinkTicketView,
} from "@cs360/shared";
import { rinkHoursPrice } from "@cs360/shared";
import { api } from "../../lib/api";
import { RinkPrintSlip } from "./RinkPrintSlip";
import { minutesLabel, minutesLeft, mnt, ubClock } from "./format";

// Касс: rink staff sell skating time at the desk. Phone, skate size, hours,
// then QPay (a QR on this screen), card (the stadium's own terminal, not
// linked), cash or a bank transfer the staff have seen arrive. The time starts as soon as it is paid; the customer gets
// their number here, by SMS, and on the LED board. "Мөсөн гулгуур дээр" lists who is
// skating; "Буцааж өгсөн" takes them off the board when the skates come back.
// "Тасалбар буцаах" refunds one of today's tickets by its number.

const METHOD_LABEL: Record<PaymentMethod, string> = {
  qpay: "QPay",
  card: "POS",
  cash: "Бэлэн мөнгө",
  transfer: "Дансаар",
};

const ERRORS: Record<string, string> = {
  phone_required: "Утасны дугаар буруу байна (8 оронтой, 6–9-өөр эхэлнэ).",
  sold_out: "Энэ размерын гутал дууссан байна. Өөр размер сонгоно уу.",
  invalid_zone: "Размерын жагсаалт шинэчлэгдсэн байна. Дахин сонгоно уу.",
  no_rink_on_sale: "Худалдаалж буй мөсөн гулгуур алга. Админ хэсгээс асаана уу.",
  event_not_on_sale: "Мөсөн гулгуур худалдаанаас хасагдсан байна.",
  qpay_not_configured: "QPay тохируулагдаагүй байна. POS эсвэл бэлнээр авна уу.",
  qpay_invoice_failed: "QPay QR үүсгэж чадсангүй. Дахин оролдох эсвэл POS, бэлнээр авна уу.",
  qpay_cancel_failed: "QPay-г цуцалж чадсангүй. Дахин оролдоно уу.",
  qpay_check_failed: "QPay-с хариу ирсэнгүй. Хэсэг хүлээгээд дахин оролдоно уу.",
  invalid_input: "Мэдээлэл дутуу байна.",
  refund_refunded: "Энэ тасалбарыг аль хэдийн буцаасан байна. Мөнгө дахин бүү өгөөрэй.",
  refund_time_over: "Цаг нь дууссан тул буцаах боломжгүй.",
  refund_returned: "Гутлаа өгч, цаг нь хаагдсан тул буцаах боломжгүй.",
  refund_sled_used: "Багцын чарга эсвэл конкийг ашигласан тул буцаах боломжгүй.",
  sled_void: "Мөнгийг нь буцаасан эсвэл өмнөх өдрийн тасалбар. Чарга өгөхгүй.",
  sled_not_out: "Энэ тасалбарт чарга өгөөгүй байна.",
  package_not_started: "Энэ багцын конкины цаг эхлээгүй байна. Гулгахад нь цагийг эхлүүлнэ үү.",
  refund_void: "Энэ тасалбар хүчингүй болсон байна.",
};

export function errorText(error: string, status: number): string {
  if (ERRORS[error]) return ERRORS[error];
  if (status === 0) return "Сүлжээнд холбогдож чадсангүй. Дахин оролдоно уу.";
  if (status === 401 || status === 403) return "Эрх хүрэлцэхгүй байна. Дахин нэвтэрнэ үү.";
  return "Алдаа гарлаа. Дахин оролдоно уу.";
}

const isPhone = (s: string) => /^[6-9]\d{7}$/.test(s);

function hoursLabel(minutes: number): string {
  return minutes % 60 === 0 ? `${minutes / 60} цаг` : `${minutes} минут`;
}

/** Server clock, so a wrong tablet clock cannot show wrong minutes. */
export function useServerNow(serverTime: string | null): number {
  const offset = useRef(0);
  const [, tick] = useState(0);
  useEffect(() => {
    if (serverTime) offset.current = new Date(serverTime).getTime() - Date.now();
  }, [serverTime]);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 10_000);
    return () => clearInterval(t);
  }, []);
  return Date.now() + offset.current;
}

/** Most pairs one sale can take; the backend allows the same. */
const MAX_QTY = 10;
/** The hours picked for a new sale; the fewest on sale come from the backend. */
const DEFAULT_HOURS = 2;
/** How long the paper waits for QPay's e-barimt; then the ticket prints without it. */
const EBARIMT_WAIT_MS = 20_000;
/** Then stop asking, so a page left open does not ask all day. */
const EBARIMT_GIVE_UP_MS = 5 * 60_000;

type Step =
  | { kind: "form" }
  | { kind: "confirm"; method: "card" | "cash" | "transfer"; cash?: number }
  /** Mixed payment: the cashier types the cash taken, then the rest goes on POS or QPay. */
  | { kind: "mixed" }
  | { kind: "qpay"; sale: RinkCashierSale }
  | { kind: "done"; sale: RinkCashierSale };

export default function RinkCashier() {
  const [tab, setTab] = useState<"sell" | "ice" | "refund">("sell");
  const [info, setInfo] = useState<RinkCashierInfo | null>(null);
  const [infoError, setInfoError] = useState("");
  const [live, setLive] = useState<RinkCashierLive | null>(null);

  const loadInfo = useCallback(async () => {
    const res = await api.scanner.cashier();
    if (!res.ok) return setInfoError(errorText(res.error, res.status));
    setInfoError("");
    setInfo(res.data);
  }, []);

  const loadLive = useCallback(async () => {
    const res = await api.scanner.cashierLive();
    if (res.ok) setLive(res.data);
  }, []);

  useEffect(() => {
    void loadInfo();
    void loadLive();
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void loadLive();
    }, 10_000);
    return () => clearInterval(t);
  }, [loadInfo, loadLive]);

  const owing = live?.tickets.filter((t) => t.status === "overdue").length ?? 0;

  return (
    <div className="min-h-[100svh] bg-white text-zinc-950 flex flex-col">
      <header className="flex items-center gap-3 px-4 py-3 border-b border-solid border-x-0 border-t-0 border-zinc-200">
        <Link to="/scanner" className="rounded-lg border border-solid border-zinc-300 px-3 py-2 text-[13px] text-zinc-700 no-underline">
          ← Буцах
        </Link>
        <h1 className="text-[17px] font-bold m-0">Касс</h1>
      </header>

      <nav className="grid grid-cols-3 gap-2 px-4 pt-3 w-full max-w-[640px] mx-auto" aria-label="Касс">
        {(
          [
            ["sell", "Шинэ борлуулалт"],
            ["ice", `Мөсөн гулгуур дээр${live ? ` (${live.tickets.filter((t) => !(t.package && t.status === "valid")).length})` : ""}`],
            ["refund", "Тасалбар буцаах"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => {
              setTab(key);
              if (key === "ice") void loadLive();
            }}
            aria-pressed={tab === key}
            className={`relative rounded-xl border border-solid px-1 py-3 text-[15px] max-[480px]:text-[13.5px] leading-tight font-semibold cursor-pointer font-[inherit] ${
              tab === key ? "bg-zinc-950 text-white border-zinc-950" : "bg-white text-zinc-700 border-zinc-300"
            }`}
          >
            {label}
            {key === "ice" && owing > 0 && (
              <span className="absolute -top-2 -right-1 rounded-full bg-amber-400 text-amber-950 text-[12px] font-bold px-2 py-0.5">
                {owing} төлөөгүй
              </span>
            )}
          </button>
        ))}
      </nav>

      <main className="flex-1 w-full max-w-[640px] mx-auto px-4 py-4 flex flex-col gap-4">
        {infoError && (
          <div role="alert" className="rounded-2xl bg-red-500 text-white p-4 text-[15px] font-medium">
            {infoError}{" "}
            <button type="button" onClick={() => void loadInfo()} className="underline bg-transparent border-0 text-white cursor-pointer font-[inherit]">
              Дахин ачаалах
            </button>
          </div>
        )}
        {tab === "sell" ? (
          <SellPanel info={info} reloadInfo={loadInfo} onSold={loadLive} />
        ) : tab === "refund" ? (
          <RefundPanel
            onRefunded={async () => {
              await Promise.all([loadLive(), loadInfo()]);
            }}
          />
        ) : (
          <IcePanel live={live} reload={loadLive} perMinute={info?.rink?.overtime_per_minute ?? 0} />
        )}
      </main>
    </div>
  );
}

// ------------------------------------------------------------------ selling

function SellPanel({
  info,
  reloadInfo,
  onSold,
}: {
  info: RinkCashierInfo | null;
  reloadInfo: () => Promise<void>;
  onSold: () => Promise<void>;
}) {
  const [phone, setPhone] = useState("");
  const [zoneId, setZoneId] = useState<string | null>(null);
  const [hours, setHours] = useState(DEFAULT_HOURS);
  // The sled + skating package: its own price and hours, any size.
  const [pack, setPack] = useState(false);
  const [qty, setQty] = useState(1);
  const [cashText, setCashText] = useState("");
  const [step, setStep] = useState<Step>({ kind: "form" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const size = info?.sizes.find((s) => s.zone_id === zoneId) ?? null;
  const maxQty = Math.max(1, Math.min(MAX_QTY, size?.available ?? MAX_QTY));
  const ready = isPhone(phone) && !!size && size.available >= qty && hours >= (info?.min_hours ?? 1);
  // A size's price is for the rink's set time (e.g. 120 minutes); hours pro rata.
  const offer = info?.package ?? null;
  const isPack = pack && !!offer;
  const amount = size ? (isPack ? offer.price : rinkHoursPrice(size.price, hours, info?.rink?.duration_minutes)) * qty : 0;

  const reset = () => {
    setPhone("");
    setZoneId(null);
    setHours(DEFAULT_HOURS);
    setPack(false);
    setQty(1);
    setCashText("");
    setError("");
    setStep({ kind: "form" });
  };

  // Mixed payment: the cash part must leave something for POS or QPay.
  const cashPart = Number(cashText) || 0;
  const cashOk = cashPart >= 1 && cashPart < amount;

  const sell = async (method: PaymentMethod, cash?: number) => {
    if (busyRef.current || !ready || !size) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    const res = await api.scanner.sell({ phone, zone_id: size.zone_id, hours, qty, method, ...(isPack ? { package: true } : {}), ...(cash ? { cash_amount: cash } : {}) });
    busyRef.current = false;
    setBusy(false);
    void reloadInfo();
    if (!res.ok) {
      setStep({ kind: "form" });
      setError(errorText(res.error, res.status));
      if (res.error === "invalid_zone" || res.error === "sold_out") setZoneId(null);
      return;
    }
    if (res.data.status === "paid") {
      setStep({ kind: "done", sale: res.data });
      navigator.vibrate?.(60);
      void onSold();
    } else {
      setStep({ kind: "qpay", sale: res.data });
    }
  };

  // While the QR is open, poll until QPay says it is paid.
  const qpaySale = step.kind === "qpay" ? step.sale : null;
  useEffect(() => {
    if (!qpaySale) return;
    let alive = true;
    const timer = setInterval(async () => {
      const res = await api.scanner.sale(qpaySale.order_id);
      if (!alive || !res.ok) return;
      if (res.data.status === "paid") {
        setStep({ kind: "done", sale: res.data });
        navigator.vibrate?.(60);
        void onSold();
        void reloadInfo();
      } else if (res.data.status === "cancelled") {
        setStep({ kind: "form" });
        setError(
          `QPay хугацаа дууссан тул цуцлагдлаа. Дахин сонгоно уу.${
            qpaySale.cash_amount ? ` Бэлнээр авсан ${mnt(qpaySale.cash_amount)}-ийг буцааж өгөх эсвэл дахин сонгохдоо тооцоорой.` : ""
          }`,
        );
        void reloadInfo();
      }
    }, 3000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [qpaySale, onSold, reloadInfo]);

  // QPay issues the e-barimt just after the payment: follow the sale until it is here.
  const doneSale = step.kind === "done" ? step.sale : null;
  const ebarimtFor = doneSale && doneSale.method === "qpay" && !doneSale.ebarimt ? doneSale.order_id : null;
  const [ebarimtLate, setEbarimtLate] = useState<string | null>(null);
  useEffect(() => {
    if (!ebarimtFor) return;
    let alive = true;
    const timer = setInterval(async () => {
      const res = await api.scanner.sale(ebarimtFor);
      if (alive && res.ok && res.data.ebarimt) setStep({ kind: "done", sale: res.data });
    }, 3000);
    const late = setTimeout(() => setEbarimtLate(ebarimtFor), EBARIMT_WAIT_MS);
    const giveUp = setTimeout(() => clearInterval(timer), EBARIMT_GIVE_UP_MS);
    return () => {
      alive = false;
      clearInterval(timer);
      clearTimeout(late);
      clearTimeout(giveUp);
    };
  }, [ebarimtFor]);

  const cancelQPay = async () => {
    if (!qpaySale || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    const res = await api.scanner.cancelSale(qpaySale.order_id);
    busyRef.current = false;
    setBusy(false);
    void reloadInfo();
    if (!res.ok) return setError(errorText(res.error, res.status));
    if (res.data.status === "paid") {
      // Paid a moment before the cancel: the sale stands.
      setStep({ kind: "done", sale: res.data });
      void onSold();
      return;
    }
    // Back to the form with everything kept, to take card or cash instead.
    setStep({ kind: "form" });
    if (qpaySale.cash_amount)
      setError(`QPay цуцлагдлаа. Бэлнээр авсан ${mnt(qpaySale.cash_amount)}-ийг буцааж өгөх эсвэл дахин сонгохдоо тооцоорой.`);
  };

  if (step.kind === "done") {
    return (
      <div className="flex flex-col gap-4">
        <Slip sale={step.sale} venue="Төв цэнгэлдэх хүрээлэн" />
        {step.sale.phone_masked && (
          <p className="m-0 text-center text-[14px] text-zinc-600">
            {step.sale.package ? "Дугаарыг" : "Дугаар болон дуусах цагийг"} <strong className="text-zinc-950">{step.sale.phone_masked}</strong> руу SMS-ээр илгээлээ.
          </p>
        )}
        {ebarimtFor && (
          <p role="status" className="m-0 rounded-xl bg-amber-50 px-4 py-3 text-center text-[14.5px] text-amber-900">
            {ebarimtLate === ebarimtFor
              ? "QPay и-баримт хараахан ирээгүй. Ирмэгц энд гарна, тасалбарыг дахин хэвлэж болно."
              : "QPay и-баримт үүсгэж байна…"}
          </p>
        )}
        <RinkPrintSlip
          ready={!ebarimtFor || ebarimtLate === ebarimtFor}
          sale={step.sale}
          venue="Төв цэнгэлдэх хүрээлэн"
          methodLabel={METHOD_LABEL[step.sale.method]}
          durationLabel={step.sale.ticket ? hoursLabel(step.sale.ticket.duration_minutes) : `${step.sale.hours} цаг`}
          purchased={ubDateTime(step.sale.paid_at)}
        />
        <button type="button" onClick={reset} className="rounded-xl bg-zinc-950 text-white border-0 cursor-pointer font-bold py-4 text-[17px] font-[inherit]">
          Шинэ борлуулалт
        </button>
      </div>
    );
  }

  if (step.kind === "qpay") {
    return (
      <section className="rounded-2xl bg-white text-zinc-950 p-5 flex flex-col items-center gap-3">
        <div className="text-[15px] font-semibold text-zinc-600">
          Размер {step.sale.size} · {step.sale.package ? "багц" : `${step.sale.hours} цаг`}{step.sale.qty > 1 ? ` · ${step.sale.qty} тасалбар` : ""} · {mnt(step.sale.amount)}
        </div>
        {step.sale.cash_amount > 0 && (
          <div className="w-full rounded-xl bg-emerald-50 text-emerald-900 px-4 py-3 text-center text-[15px]">
            Бэлнээр {mnt(step.sale.cash_amount)} авсан. Үлдэгдэл{" "}
            <strong className="text-[18px]">{mnt(step.sale.amount - step.sale.cash_amount)}</strong>-ийг QPay-ээр
          </div>
        )}
        {step.sale.qr_text ? (
          <div className="bg-white p-3 rounded-xl border border-solid border-zinc-200">
            <QRCodeSVG value={step.sale.qr_text} size={260} level="M" />
          </div>
        ) : (
          <p className="m-0 text-zinc-500">QR ачаалж байна…</p>
        )}
        <p className="m-0 text-[14.5px] text-zinc-600 text-center">
          Банкны аппаар уншуулж төлнө үү. Төлөгдмөгц автоматаар баримт гарна.
        </p>
        {error && (
          <p role="alert" className="m-0 w-full rounded-xl bg-red-100 px-4 py-3 text-[14.5px] font-medium text-red-800">
            {error}
          </p>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={() => void cancelQPay()}
          className="w-full rounded-xl bg-white text-red-700 border border-solid border-red-300 font-semibold py-3.5 text-[15px] cursor-pointer disabled:opacity-60 font-[inherit]"
        >
          {busy ? "Цуцалж байна…" : "QPay цуцлах"}
        </button>
      </section>
    );
  }

  if (!info) return <p className="text-center text-zinc-500 m-0">Ачаалж байна…</p>;
  if (!info.rink)
    return (
      <div className="rounded-2xl bg-zinc-50 border border-solid border-zinc-200 p-6 text-center text-zinc-700">
        Худалдаалж буй мөсөн гулгуур алга. Админ хэсгийн "Мөсөн гулгуур"-аас киоскт харуулахыг асаана уу.
      </div>
    );

  const minHours = info.min_hours ?? 1;
  const hourChoices = Array.from({ length: info.max_hours - minHours + 1 }, (_, i) => i + minHours);
  // What a size's price buys: the rink's set time, e.g. "2 цаг".
  const perLabel = hoursLabel(info.rink?.duration_minutes ?? 60);

  return (
    <div className="flex flex-col gap-5">
      <label className="flex flex-col gap-2">
        <span className="text-[14px] font-semibold text-zinc-700">Утасны дугаар</span>
        <input
          value={phone}
          onChange={(e) => {
            setPhone(e.target.value.replace(/\D+/g, "").slice(0, 8));
            setError("");
          }}
          inputMode="numeric"
          autoComplete="off"
          placeholder="99112233"
          aria-invalid={phone.length === 8 && !isPhone(phone)}
          className="rounded-xl bg-white border border-solid border-zinc-300 px-4 py-4 text-[24px] font-semibold tracking-[0.12em] tabular-nums text-zinc-950 placeholder:text-zinc-300 font-[inherit]"
        />
        {phone.length === 8 && !isPhone(phone) && (
          <span className="text-[13.5px] text-red-600">6, 7, 8, 9-өөр эхэлсэн 8 оронтой дугаар оруулна уу.</span>
        )}
      </label>

      {offer && (
        <fieldset className="m-0 p-0 border-0">
          <legend className="text-[14px] font-semibold text-zinc-700 mb-2">Тасалбар</legend>
          <div className="grid grid-cols-2 gap-2">
            {[false, true].map((p) => (
              <button
                key={String(p)}
                type="button"
                aria-pressed={p === isPack}
                onClick={() => {
                  setPack(p);
                  setStep({ kind: "form" });
                }}
                className={`rounded-xl border-2 border-solid px-2 py-3 cursor-pointer font-[inherit] ${
                  p === isPack ? "bg-zinc-950 text-white border-zinc-950" : "bg-white text-zinc-950 border-zinc-300"
                }`}
              >
                <span className="block text-[16px] font-bold leading-tight">{p ? offer.name : "Зөвхөн конки"}</span>
                <span className={`block mt-1 text-[13px] ${p === isPack ? "text-white/75" : "text-zinc-500"}`}>
                  {p ? mnt(offer.price) : "Цагаар"}
                </span>
              </button>
            ))}
          </div>
        </fieldset>
      )}

      <fieldset className="m-0 p-0 border-0 flex flex-col gap-2">
        <legend className="text-[14px] font-semibold text-zinc-700 mb-2">Гутлын размер</legend>
        {info.sizes.length === 0 ? (
          <p className="m-0 text-zinc-500">Размер бүртгэгдээгүй байна.</p>
        ) : (
          <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
            {info.sizes.map((s) => {
              const on = s.zone_id === zoneId;
              const out = s.available <= 0;
              return (
                <button
                  key={s.zone_id}
                  type="button"
                  disabled={out}
                  aria-pressed={on}
                  aria-label={`Размер ${s.size}, ${isPack ? mnt(offer.price) : `${mnt(s.price)} / ${perLabel}`}, ${out ? "дууссан" : `${s.available} үлдсэн`}`}
                  onClick={() => {
                    setZoneId(s.zone_id);
                    setQty((q) => Math.min(q, Math.max(1, Math.min(MAX_QTY, s.available))));
                    setError("");
                  }}
                  className={`rounded-xl border-2 border-solid px-2 py-3 cursor-pointer font-[inherit] flex flex-col items-center gap-0.5 disabled:cursor-not-allowed disabled:opacity-35 ${
                    on ? "bg-zinc-950 text-white border-zinc-950" : "bg-white text-zinc-950 border-zinc-300"
                  }`}
                >
                  <span className="text-[24px] font-extrabold leading-none tabular-nums">{s.size}</span>
                  <span className={`text-[12px] ${on ? "text-white/75" : "text-zinc-500"}`}>{isPack ? mnt(offer.price) : `${mnt(s.price)} / ${perLabel}`}</span>
                  <span className={`text-[11.5px] ${on ? "text-white/60" : "text-zinc-400"}`}>
                    {out ? "дууссан" : `${s.available} үлдсэн`}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </fieldset>

      {isPack ? (
        <p className="m-0 rounded-xl bg-sky-50 px-4 py-3 text-[14.5px] text-sky-950">
          Чарганы {offer.sled_hours} цаг чарга өгөхөд, конкины {offer.skate_hours} цаг мөсөн гулгуур дээр, тус бүр тасалбарыг уншуулахад эхэлнэ.
        </p>
      ) : (
      <fieldset className="m-0 p-0 border-0 flex flex-col gap-2">
        <legend className="text-[14px] font-semibold text-zinc-700 mb-2">Хэдэн цаг</legend>
        <div className="grid grid-cols-4 gap-2">
          {hourChoices.map((h) => (
            <button
              key={h}
              type="button"
              aria-pressed={h === hours}
              onClick={() => setHours(h)}
              className={`rounded-xl border-2 border-solid py-3 text-[18px] font-bold cursor-pointer font-[inherit] ${
                h === hours ? "bg-zinc-950 text-white border-zinc-950" : "bg-white text-zinc-950 border-zinc-300"
              }`}
            >
              {h} цаг
            </button>
          ))}
        </div>
      </fieldset>
      )}

      <div className="flex flex-col gap-2">
        <span id="qty-label" className="text-[14px] font-semibold text-zinc-700">Тасалбарын тоо</span>
        <div className="flex items-center gap-3" role="group" aria-labelledby="qty-label">
          <button
            type="button"
            aria-label="Нэгээр хасах"
            disabled={qty <= 1}
            onClick={() => setQty((q) => Math.max(1, q - 1))}
            className="w-14 h-14 rounded-xl border-2 border-solid border-zinc-300 bg-white text-[26px] font-bold cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed font-[inherit]"
          >
            −
          </button>
          <span className="min-w-[3ch] text-center text-[30px] font-extrabold tabular-nums" aria-live="polite" data-testid="qty">
            {qty}
          </span>
          <button
            type="button"
            aria-label="Нэгээр нэмэх"
            disabled={qty >= maxQty}
            onClick={() => setQty((q) => Math.min(maxQty, q + 1))}
            className="w-14 h-14 rounded-xl border-2 border-solid border-zinc-300 bg-white text-[26px] font-bold cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed font-[inherit]"
          >
            +
          </button>
          {size && (
            <span className="text-[14px] text-zinc-600">
              {qty > 1 ? `${qty} × ${mnt(amount / qty)} = ` : ""}
              <strong className="text-zinc-950">{mnt(amount)}</strong>
            </span>
          )}
        </div>
        {size && qty >= maxQty && size.available < MAX_QTY && (
          <span className="text-[13px] text-zinc-500">Размер {size.size}: {size.available} л үлдсэн.</span>
        )}
      </div>

      {error && (
        <div role="alert" className="rounded-2xl bg-red-500 text-white p-4 text-[15px] font-medium">
          {error}
        </div>
      )}

      {step.kind === "confirm" ? (
        <section className="rounded-2xl bg-white text-zinc-950 p-5 flex flex-col gap-3">
          <p className="m-0 text-center text-[16px]">
            <strong className="text-[26px] block mb-1">{mnt(amount)}</strong>
            {qty > 1 && <span className="block text-[14px] text-zinc-600 mb-1">{qty} тасалбар</span>}
            {step.cash ? (
              <>
                Бэлнээр <strong>{mnt(step.cash)}</strong> авч, POS-оор <strong>{mnt(amount - step.cash)}</strong> уншуулсан уу?
              </>
            ) : step.method === "card" ? (
              "POS-оор төлсөн үү?"
            ) : step.method === "transfer" ? (
              <>
                дансаар орсон уу?
                <span className="block mt-1 text-[14px] text-zinc-600">Мөнгө дансанд орсныг шалгасны дараа батална уу.</span>
              </>
            ) : (
              "бэлнээр хүлээн авсан уу?"
            )}
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => void sell(step.method, step.cash)}
            className="rounded-xl bg-emerald-600 text-white border-0 cursor-pointer font-bold py-4 text-[17px] disabled:opacity-60 font-[inherit]"
          >
            {busy
              ? "Бүртгэж байна…"
              : step.cash
                ? "Тийм, хоёуланг нь авсан"
                : step.method === "card"
                  ? "Тийм, POS-оор төлсөн"
                  : step.method === "transfer"
                    ? "Тийм, дансанд орсон"
                  : "Тийм, хүлээн авсан"}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => setStep(step.cash ? { kind: "mixed" } : { kind: "form" })}
            className="rounded-xl bg-white border border-solid border-zinc-300 font-medium py-3 cursor-pointer font-[inherit]"
          >
            Болих
          </button>
        </section>
      ) : step.kind === "mixed" ? (
        <section className="rounded-2xl bg-white text-zinc-950 p-5 flex flex-col gap-3 border border-solid border-zinc-200">
          <div className="text-center text-[15px] text-zinc-600">
            Нийт <strong className="text-zinc-950 text-[20px]">{mnt(amount)}</strong>
          </div>
          <label className="flex flex-col gap-2">
            <span className="text-[14px] font-semibold text-zinc-700">Бэлнээр авсан дүн</span>
            <input
              value={cashText}
              onChange={(e) => {
                setCashText(e.target.value.replace(/\D+/g, "").replace(/^0+/, "").slice(0, 7));
                setError("");
              }}
              inputMode="numeric"
              autoComplete="off"
              autoFocus
              placeholder="5000"
              aria-invalid={cashText !== "" && !cashOk}
              className="rounded-xl bg-white border border-solid border-zinc-300 px-4 py-4 text-[24px] font-semibold tabular-nums text-zinc-950 placeholder:text-zinc-300 font-[inherit]"
            />
          </label>
          {cashText !== "" && !cashOk ? (
            <p className="m-0 text-[14px] text-red-600">
              {cashPart >= amount ? `Бэлэн дүн нийтээс (${mnt(amount)}) бага байх ёстой. Бүтэн бэлнээр бол "Бэлэн мөнгө"-г сонгоно уу.` : "Бэлнээр авсан дүнгээ оруулна уу."}
            </p>
          ) : cashOk ? (
            <p className="m-0 text-center text-[16px]">
              Үлдэгдэл <strong className="text-[24px]" data-testid="mixed-rest">{mnt(amount - cashPart)}</strong>
            </p>
          ) : null}
          <div className="grid grid-cols-2 gap-2">
            <PayButton
              label="Үлдэгдлийг POS-оор"
              disabled={!ready || !cashOk || busy}
              onClick={() => setStep({ kind: "confirm", method: "card", cash: cashPart })}
            />
            <PayButton label="Үлдэгдлийг QPay-ээр" disabled={!ready || !cashOk || busy} onClick={() => void sell("qpay", cashPart)} />
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => setStep({ kind: "form" })}
            className="rounded-xl bg-white border border-solid border-zinc-300 font-medium py-3 cursor-pointer font-[inherit]"
          >
            Болих
          </button>
        </section>
      ) : (
        <div className="flex flex-col gap-2">
          <span className="text-[14px] font-semibold text-zinc-700">Төлбөр</span>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            <PayButton label="QPay" disabled={!ready || busy} onClick={() => void sell("qpay")} busy={busy} />
            <PayButton label="POS" disabled={!ready || busy} onClick={() => setStep({ kind: "confirm", method: "card" })} />
            <PayButton label="Бэлэн мөнгө" disabled={!ready || busy} onClick={() => setStep({ kind: "confirm", method: "cash" })} />
            <PayButton label="Дансаар" disabled={!ready || busy} onClick={() => setStep({ kind: "confirm", method: "transfer" })} />
            <div className="grid max-sm:col-span-2">
              <PayButton label="Холимог" disabled={!ready || busy} onClick={() => setStep({ kind: "mixed" })} />
            </div>
          </div>
          {!ready && (
            <p className="m-0 text-[13px] text-zinc-500 text-center">
              Утас, размерыг оруулсны дараа төлбөрийн төрлөө сонгоно.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function PayButton({ label, disabled, onClick, busy }: { label: string; disabled: boolean; onClick: () => void; busy?: boolean }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="rounded-xl bg-sky-500 text-white border-0 cursor-pointer font-bold py-5 text-[17px] disabled:bg-zinc-100 disabled:text-zinc-400 disabled:cursor-not-allowed font-[inherit]"
    >
      {busy && label === "QPay" ? "…" : label}
    </button>
  );
}

/** On-screen copy of the kiosk's printed rink slip; the customer photographs it. */
function Slip({ sale, venue }: { sale: RinkCashierSale; venue: string }) {
  const t = sale.ticket;
  const all = sale.tickets?.length ? sale.tickets : t ? [t] : [];
  const many = all.length > 1;
  const row = (k: string, v: string) => (
    <div className="flex justify-between gap-4 text-[15px] py-1">
      <span className="text-zinc-600">{k}</span>
      <span className="font-semibold text-right">{v}</span>
    </div>
  );
  return (
    <section
      aria-label="Баримт"
      className="mx-auto w-full max-w-[380px] rounded-md bg-white text-zinc-950 px-6 py-6 border border-solid border-zinc-300 shadow-md font-mono"
    >
      <div className="text-center text-[18px] font-extrabold">{venue}</div>
      <div className="text-center text-[13px] mt-1">{sale.package ? "ЧАРГА + КОНКИ БАГЦ" : "МӨСӨН ГУЛГУУРЫН ТАСАЛБАР"}</div>
      <hr className="border-0 border-t border-dashed border-zinc-400 my-3" />
      {all.map((tk, i) => (
        <div key={tk.code}>
          {tk.number ? (
            <>
              <div className="text-center text-[14px] font-bold">
                {many ? `ТАСАЛБАР ${i + 1}/${all.length} · ДУГААР` : "ТАНЫ ДУГААР"}
              </div>
              <div className="text-center text-[88px] leading-none font-black tabular-nums my-1" data-testid="slip-number">
                {tk.number}
              </div>
              {!many && <div className="text-center text-[13px]">{sale.package ? "Конки эхэлсний дараа LED дэлгэцээс цагаа харна." : "LED дэлгэцээс энэ дугаараар цагаа харна."}</div>}
            </>
          ) : null}
          {/* The same ticket QR the kiosk prints: the checker scans it to see the time left or return the skates. */}
          <div className="flex justify-center my-2" data-testid="slip-qr">
            <QRCodeSVG value={tk.code} size={170} level="M" />
          </div>
          {!many && <div className="text-center text-[12.5px] mb-2">
            {sale.package ? "Тасалбарын QR: чарга авахдаа, дараа нь мөсөн гулгуур дээр уншуулна." : "Тасалбарын QR: гутлаа буцааж өгөхдөө уншуулна."}
          </div>}
          <hr className="border-0 border-t border-dashed border-zinc-400 my-3" />
        </div>
      ))}
      {many && (
        <>
          <div className="text-center text-[12.5px] mb-2">
            {sale.package
              ? "Тасалбар бүрийн QR-ыг чарга авахдаа, дараа нь мөсөн гулгуур дээр уншуулна."
              : "LED дэлгэцээс дугаараараа цагаа харна. Гутал бүрийг өөрийн QR-аар буцааж өгнө."}
          </div>
          <hr className="border-0 border-t border-dashed border-zinc-400 my-3" />
        </>
      )}
      {row("Гутлын размер", sale.size)}
      {!sale.package && row("Гулгах хугацаа", t ? hoursLabel(t.duration_minutes) : `${sale.hours} цаг`)}
      {t && sale.package ? (
        <>
          {row("Чарга", "1 цаг, уншуулахад эхэлнэ")}
          {row("Конки", "2 цаг, уншуулахад эхэлнэ")}
        </>
      ) : (
        t && (
          <>
            {row("Эхэлсэн", ubClock(t.started_at))}
            {row("Дуусах цаг", ubClock(t.ends_at))}
          </>
        )
      )}
      {many && row("Тасалбарын тоо", String(all.length))}
      {row(many ? "Нийт үнэ" : "Үнэ", mnt(sale.amount))}
      {sale.cash_amount > 0 ? (
        <>
          {row("Бэлэн мөнгө", mnt(sale.cash_amount))}
          {row(METHOD_LABEL[sale.method], mnt(sale.amount - sale.cash_amount))}
        </>
      ) : (
        row("Төлбөр", METHOD_LABEL[sale.method])
      )}
      {row("Худалдан авсан", ubDateTime(sale.paid_at))}
      {sale.ebarimt && (
        <div data-testid="slip-ebarimt">
          <hr className="border-0 border-t border-dashed border-zinc-400 my-3" />
          <div className="text-center text-[15px] font-bold">И-БАРИМТ</div>
          {sale.cash_amount > 0 && row("QPay-ээр төлсөн дүн", mnt(sale.amount - sale.cash_amount))}
          <div className="flex justify-center my-2">
            <QRCodeSVG value={sale.ebarimt.qr_data} size={190} level="M" />
          </div>
          {sale.ebarimt.lottery && (
            <>
              <div className="text-center text-[13px]">Сугалааны дугаар</div>
              <div className="text-center text-[22px] font-extrabold">{sale.ebarimt.lottery}</div>
            </>
          )}
          <hr className="border-0 border-t border-dashed border-zinc-400 my-3" />
        </div>
      )}
      <div className="text-center text-[12.5px] mt-3 leading-snug">
        {sale.package ? "Зөвхөн өнөөдөр хүчинтэй." : "Цаг тань худалдан авснаас эхэлсэн."}
        <br />
        Цаг хэтэрвэл 10 минутаас хойш минут бүрт нэмэлт төлбөртэй.
        <br />
        Гутлаа кассанд буцааж өгнө үү.
      </div>
    </section>
  );
}

function ubDateTime(iso: string | null): string {
  if (!iso) return "—";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Ulaanbaatar",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date(iso));
  const p = (type: string) => parts.find((x) => x.type === type)?.value ?? "";
  return `${p("year")}.${p("month")}.${p("day")} ${p("hour")}:${p("minute")}`;
}

// ------------------------------------------------------------------ on the ice

function IcePanel({
  live,
  reload,
  perMinute,
}: {
  live: RinkCashierLive | null;
  reload: () => Promise<void>;
  perMinute: number;
}) {
  const now = useServerNow(live?.server_time ?? null);
  const [query, setQuery] = useState("");
  const [busyCode, setBusyCode] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [askStart, setAskStart] = useState<string | null>(null);
  const [toast, setToast] = useState("");
  const [error, setError] = useState("");
  // Tickets ended here, hidden at once while the list catches up.
  const [gone, setGone] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const list = useMemo(() => {
    const q = query.replace(/\D+/g, "");
    return (live?.tickets ?? [])
      .filter((t) => !gone.has(t.code) || t.status === "overdue")
      .filter((t) => !q || (q.length <= 3 ? (t.number ?? "").includes(q) : (t.phone ?? "").includes(q)));
  }, [live, query, gone]);
  const overdue = list.filter((t) => t.status === "overdue");
  // Packages whose skating has not started, with where their sled is.
  const sleds = list.filter((t) => t.status === "valid" && t.package);
  // A ticket sold before time started at purchase may still be waiting to start.
  const active = list
    .filter((t) => !sleds.includes(t))
    .filter((t) => t.status === "active" || t.status === "valid")
    // Past their end first, the latest on top, so staff call them; then by number.
    .map((t) => ({ t, left: t.status === "active" && t.ends_at ? minutesLeft(t.ends_at, now) : 1 }))
    .sort((a, b) => (a.left < 0 || b.left < 0 ? a.left - b.left : 0))
    .map((x) => x.t);

  const giveBack = async (t: RinkTicketView) => {
    if (busyCode) return;
    setBusyCode(t.code);
    setError("");
    const res = await api.scanner.returnTicket(t.code);
    setBusyCode(null);
    if (!res.ok) return setError(errorText(res.error, res.status));
    if (res.data.status === "overdue") {
      // Late: the overtime is due now, before they leave.
      setOpen(t.code);
      navigator.vibrate?.([70, 40, 70]);
    } else {
      setGone((g) => new Set(g).add(t.code));
      setToast(`${t.number ?? t.code} буцааж өглөө`);
      navigator.vibrate?.(60);
    }
    await reload();
  };

  // Without the paper: the skating is started here by number, as a scan would.
  const startSkating = async (t: RinkTicketView) => {
    if (busyCode) return;
    setBusyCode(t.code);
    setError("");
    const res = await api.scanner.scan(t.code);
    setBusyCode(null);
    setAskStart(null);
    if (!res.ok) return setError(errorText(res.error, res.status));
    if (res.data.verdict === "started") {
      setToast(`${t.number ?? t.code}: конкины цаг эхэллээ, ${ubClock(res.data.ticket?.ends_at)}-д дуусна`);
      navigator.vibrate?.(60);
    }
    await reload();
  };

  if (!live) return <p className="text-center text-zinc-500 m-0">Ачаалж байна…</p>;

  return (
    <div className="flex flex-col gap-4">
      <input
        value={query}
        onChange={(e) => setQuery(e.target.value.replace(/\D+/g, "").slice(0, 8))}
        inputMode="numeric"
        placeholder="Дугаар эсвэл утсаар хайх"
        className="rounded-xl bg-white border border-solid border-zinc-300 px-4 py-3 text-[18px] text-zinc-950 placeholder:text-zinc-400 font-[inherit]"
      />
      {toast && (
        <div role="status" className="rounded-xl bg-emerald-500 text-white px-4 py-3 text-[15px] font-semibold">
          {toast}
        </div>
      )}
      {error && (
        <div role="alert" className="rounded-xl bg-red-500 text-white px-4 py-3 text-[15px] font-medium">
          {error}
        </div>
      )}

      {overdue.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="m-0 text-[14px] font-semibold text-amber-700">Хэтэрсэн төлбөр төлөөгүй</h2>
          {overdue.map((t) => (
            <div key={t.code} className="rounded-2xl bg-amber-400 text-amber-950 overflow-hidden">
              <button
                type="button"
                onClick={() => setOpen(open === t.code ? null : t.code)}
                className="w-full flex items-center gap-4 px-4 py-3 bg-transparent border-0 cursor-pointer text-left text-amber-950 font-[inherit]"
              >
                <span className="text-[30px] font-black tabular-nums leading-none shrink-0">{t.number ?? "—"}</span>
                <span className="flex-1 min-w-0">
                  <span className="block text-[15px] font-semibold">
                    Размер {t.size} · {t.overtime_minutes} минут хэтэрсэн
                  </span>
                  <span className="block text-[20px] font-extrabold">{mnt(t.overtime_amount)}</span>
                  {t.phone && <PhoneLink phone={t.phone} />}
                </span>
                <span className="text-[14px] font-semibold underline">{open === t.code ? "Хаах" : "Төлүүлэх"}</span>
              </button>
              {open === t.code && (
                <OvertimePay
                  ticket={t}
                  onPaid={(paid) => {
                    setOpen(null);
                    setGone((g) => new Set(g).add(t.code));
                    setToast(`${t.number ?? t.code}: ${mnt(paid.overtime_amount)} ${paid.overtime_paid_via === "qpay" ? "QPay-ээр" : paid.overtime_paid_via === "card" ? "POS-оор" : "бэлнээр"} төлөгдлөө`);
                    void reload();
                  }}
                />
              )}
            </div>
          ))}
        </section>
      )}

      {sleds.length > 0 && (
        <section className="flex flex-col gap-2" data-testid="sleds">
          <h2 className="m-0 text-[14px] font-semibold text-zinc-600">Багц · конкины цаг эхлээгүй ({sleds.length})</h2>
          {sleds.map((t) => {
            const out = !!t.sled_ends_at && !t.sled_returned_at;
            const left = out ? minutesLeft(t.sled_ends_at!, now) : 0;
            const asking = askStart === t.code;
            return (
              <div key={t.code} className="rounded-2xl border border-solid border-sky-200 bg-sky-50 px-3.5 py-3 flex flex-col gap-3">
                <div className="flex items-center gap-3">
                  <span className="text-[30px] font-black tabular-nums leading-none shrink-0">{t.number ?? "—"}</span>
                  <span className="flex-1 min-w-0">
                    <span className={`block text-[17px] font-bold tabular-nums ${!out ? "text-zinc-600" : left < 0 ? "text-red-600" : left <= 5 ? "text-amber-600" : "text-sky-800"}`}>
                      {t.sled_returned_at ? "Чаргаа буцаасан" : !out ? "Чарга аваагүй" : left < 0 ? `Чарга хэтэрсэн ${minutesLabel(left)}` : `Чарган дээр ${minutesLabel(left)}`}
                    </span>
                    <span className="block text-[13px] text-zinc-600">
                      {out ? `${ubClock(t.sled_ends_at)} хүртэл · ` : ""}гутал {t.size}
                    </span>
                    {t.phone && <PhoneLink phone={t.phone} strong={left < 0} />}
                  </span>
                  {!asking && (
                    <button
                      type="button"
                      disabled={busyCode !== null}
                      onClick={() => setAskStart(t.code)}
                      className="shrink-0 rounded-xl bg-white text-zinc-950 border border-solid border-zinc-400 cursor-pointer font-bold px-3 py-3 text-[14.5px] leading-tight disabled:opacity-50 font-[inherit]"
                    >
                      Конки
                      <br />
                      эхлүүлэх
                    </button>
                  )}
                </div>
                {asking && (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={busyCode !== null}
                      onClick={() => void startSkating(t)}
                      className="flex-1 rounded-xl bg-emerald-600 text-white border-0 cursor-pointer font-bold py-3.5 text-[15px] disabled:opacity-60 font-[inherit]"
                    >
                      {busyCode === t.code ? "…" : `Тийм, ${hoursLabel(t.duration_minutes)} эхлүүлэх`}
                    </button>
                    <button
                      type="button"
                      onClick={() => setAskStart(null)}
                      className="rounded-xl bg-white border border-solid border-zinc-300 cursor-pointer font-medium px-4 text-[15px] font-[inherit]"
                    >
                      Болих
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </section>
      )}

      <section className="flex flex-col gap-2">
        <h2 className="m-0 text-[14px] font-semibold text-zinc-600">
          Гулгаж байгаа ({active.length})
          {perMinute > 0 && <span className="font-normal text-zinc-500"> · 10 минутаас хойш минут бүрт {mnt(perMinute)}</span>}
        </h2>
        {active.length === 0 && (
          <p className="m-0 rounded-2xl bg-zinc-50 border border-solid border-zinc-200 p-5 text-center text-zinc-500">
            {query ? "Ийм дугаартай хүн алга." : "Одоогоор гулгаж байгаа хүн алга."}
          </p>
        )}
        {active.map((t) => {
          const waiting = t.status === "valid";
          const left = t.ends_at ? minutesLeft(t.ends_at, now) : 0;
          const tone = left < 0 ? "text-red-600" : left <= 5 ? "text-amber-600" : "text-emerald-700";
          return (
            <div
              key={t.code}
              className={`flex items-center gap-3 rounded-2xl border border-solid px-3.5 py-3 ${
                left < 0 ? "bg-red-50 border-red-300" : "bg-white border-zinc-200"
              }`}
            >
              <span className="text-[30px] font-black tabular-nums leading-none shrink-0">{t.number ?? "—"}</span>
              <span className="flex-1 min-w-0">
                <span className={`block text-[17px] font-bold tabular-nums ${waiting ? "text-zinc-500" : tone}`}>
                  {waiting ? "Эхлээгүй" : minutesLabel(left)}
                </span>
                <span className="block text-[13px] text-zinc-500 truncate">
                  <span className="sr-only">Размер </span>
                  {waiting ? t.size : `${t.size} · ${ubClock(t.ends_at)}`}
                </span>
                {t.phone && <PhoneLink phone={t.phone} strong={left < 0} />}
              </span>
              <button
                type="button"
                disabled={busyCode !== null}
                onClick={() => void giveBack(t)}
                className="shrink-0 rounded-xl bg-zinc-950 text-white border-0 cursor-pointer font-bold px-3 py-3.5 text-[14.5px] disabled:opacity-50 font-[inherit] whitespace-nowrap"
              >
                {busyCode === t.code ? "…" : "Буцааж өгсөн"}
              </button>
            </div>
          );
        })}
      </section>
    </div>
  );
}

// ------------------------------------------------------------------ refund

/** How the staff give the money back; this page only records it. */
function refundHow(r: RinkRefundTicket): string {
  const rest = r.amount - r.cash_part;
  const by =
    r.payment_method === "cash"
      ? `${mnt(r.amount)} бэлнээр өгнө`
      : r.payment_method === "pos"
        ? `${mnt(rest)}-г POS дээр буцаалт хийж өгнө`
        : r.payment_method === "qpay"
          ? `${mnt(rest)}-г QPay-ээр буцаана`
          : r.payment_method === "transfer"
            ? `${mnt(rest)}-г данс руу нь шилжүүлнэ`
            : `${mnt(rest)}-г киоскийн карт уншигчаар төлсөн, карт руу нь буцаана`;
  return r.cash_part > 0 ? `${mnt(r.cash_part)} бэлнээр өгч, ${by}` : by;
}

const REFUND_PAY: Record<string, string> = { qpay: "QPay", card: "Карт", pos: "POS", cash: "Бэлэн мөнгө", transfer: "Дансаар" };

/** Refund one of today's tickets: type its number, check it is the right one, confirm. */
function RefundPanel({ onRefunded }: { onRefunded: () => Promise<void> }) {
  const [number, setNumber] = useState("");
  const [found, setFound] = useState<RinkRefundTicket | null>(null);
  const [asking, setAsking] = useState(false);
  const [done, setDone] = useState<RinkRefundTicket | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const reset = () => {
    setNumber("");
    setFound(null);
    setAsking(false);
    setDone(null);
    setError("");
  };

  const find = async () => {
    const n = Number(number);
    if (busy || !n) return;
    setBusy(true);
    setError("");
    setFound(null);
    setAsking(false);
    const res = await api.scanner.refundTicket(n);
    setBusy(false);
    if (!res.ok) {
      return setError(
        res.error === "not_found"
          ? `Өнөөдөр ${number.padStart(3, "0")} дугаартай тасалбар зарагдаагүй байна.`
          : errorText(res.error, res.status),
      );
    }
    setFound(res.data);
  };

  const refund = async () => {
    if (busy || !found) return;
    setBusy(true);
    setError("");
    const res = await api.scanner.refund(found.ticket.code);
    setBusy(false);
    setAsking(false);
    if (!res.ok) {
      // No answer may still mean it was done: look it up again before paying out.
      if (res.status === 0) setFound(null);
      return setError(
        res.status === 0
          ? "Сүлжээ тасарлаа. Мөнгө өгөхөөсөө өмнө дугаараар нь дахин хайж, буцаагдсан эсэхийг шалгана уу."
          : errorText(res.error, res.status),
      );
    }
    setFound(null);
    setDone(res.data);
    await onRefunded();
  };

  if (done) {
    return (
      <div role="status" className="rounded-2xl border border-solid border-emerald-300 bg-emerald-50 p-5 flex flex-col items-center gap-2 text-center">
        <span className="text-[15px] font-semibold text-emerald-800">Тасалбар буцаагдлаа</span>
        <span className="text-[44px] font-black tabular-nums leading-none">{done.ticket.number}</span>
        <span className="text-[24px] font-extrabold">{mnt(done.amount)}</span>
        <p className="m-0 text-[15px] text-zinc-700">{refundHow(done)}.</p>
        <p className="m-0 text-[14px] text-zinc-600">Размер {done.ticket.size} гутлыг буцааж авна уу.</p>
        <button type="button" onClick={reset} className="mt-2 w-full rounded-xl bg-zinc-950 text-white border-0 cursor-pointer font-bold py-4 text-[16px] font-[inherit]">
          Өөр тасалбар буцаах
        </button>
      </div>
    );
  }

  const t = found?.ticket;
  return (
    <div className="flex flex-col gap-4">
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void find();
        }}
      >
        <label htmlFor="refund-number" className="text-[14px] font-semibold text-zinc-600">
          Өнөөдрийн тасалбарын дугаар
        </label>
        <div className="flex gap-2">
          <input
            id="refund-number"
            value={number}
            onChange={(e) => {
              setNumber(e.target.value.replace(/\D+/g, "").slice(0, 4));
              setFound(null);
              setAsking(false);
              setError("");
            }}
            inputMode="numeric"
            autoComplete="off"
            autoFocus
            placeholder="007"
            className="flex-1 min-w-0 rounded-xl bg-white border border-solid border-zinc-300 px-4 py-3 text-[24px] font-bold tabular-nums text-zinc-950 placeholder:text-zinc-400 font-[inherit]"
          />
          <button type="submit" disabled={busy || !Number(number)} className="shrink-0 rounded-xl bg-zinc-950 text-white border-0 cursor-pointer font-bold px-6 text-[16px] disabled:opacity-50 font-[inherit]">
            {busy && !found ? "…" : "Хайх"}
          </button>
        </div>
      </form>

      {error && (
        <div role="alert" className="rounded-xl bg-red-500 text-white px-4 py-3 text-[15px] font-medium">
          {error}
        </div>
      )}

      {found && t && (
        <div className="rounded-2xl border border-solid border-zinc-200 p-4 flex flex-col gap-3">
          <div className="flex items-center gap-4">
            <span className="text-[44px] font-black tabular-nums leading-none">{t.number}</span>
            <span className="flex-1 min-w-0 text-[15px]">
              <span className="block font-semibold">
                Размер {t.size} · {t.package ? "Чарга + конки багц" : hoursLabel(t.duration_minutes)}
              </span>
              {found.phone && <span className="block tabular-nums text-zinc-600">{found.phone}</span>}
            </span>
            <span className="text-[22px] font-extrabold">{mnt(found.amount)}</span>
          </div>
          <p className="m-0 text-[14px] text-zinc-600">
            {found.channel === "kiosk" ? "Киоскоос" : "Касс-аас"} {ubClock(found.paid_at)}-д авсан ·{" "}
            {REFUND_PAY[found.payment_method ?? ""] ?? "—"}
            {found.cash_part > 0 && " + Бэлэн"}
            {t.ends_at && ` · ${ubClock(t.ends_at)}-д дуусна`}
          </p>

          {found.blocked ? (
            <p role="alert" className="m-0 rounded-xl bg-amber-100 px-4 py-3 text-[15px] font-semibold text-amber-950">
              {found.blocked === "refunded" && found.refunded_at
                ? `Энэ тасалбарыг ${ubClock(found.refunded_at)}-д аль хэдийн буцаасан байна. Мөнгө дахин бүү өгөөрэй.`
                : errorText(`refund_${found.blocked}`, 409)}
            </p>
          ) : !asking ? (
            <button type="button" onClick={() => setAsking(true)} className="rounded-xl bg-red-600 text-white border-0 cursor-pointer font-bold py-4 text-[16px] font-[inherit]">
              Тасалбар буцаах
            </button>
          ) : (
            <div className="flex flex-col gap-2 rounded-xl bg-red-50 p-3">
              <p className="m-0 text-center text-[15px]">
                <strong className="block text-[17px]">
                  {t.number} дугаартай тасалбарыг буцаах уу?
                </strong>
                <span className="block mt-1">{refundHow(found)}.</span>
                <span className="block mt-1 text-[13.5px] text-zinc-600">
                  Мөнгийг ажилтан өөрөө буцааж өгнө. Үүнийг болиулах боломжгүй.
                </span>
              </p>
              <button type="button" disabled={busy} onClick={() => void refund()} className="rounded-xl bg-red-600 text-white border-0 cursor-pointer font-bold py-4 text-[16px] disabled:opacity-60 font-[inherit]">
                {busy ? "Буцааж байна…" : "Тийм, буцаах"}
              </button>
              <button type="button" disabled={busy} onClick={() => setAsking(false)} className="rounded-xl bg-white border border-solid border-zinc-300 font-medium py-3 cursor-pointer font-[inherit]">
                Болих
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** The skater's phone; a tap calls them (to bring back skates past the end). */
export function PhoneLink({ phone, strong }: { phone: string; strong?: boolean }) {
  return (
    <a
      href={`tel:${phone}`}
      onClick={(e) => e.stopPropagation()}
      className={`inline-flex items-center gap-1 mt-0.5 text-[15px] tabular-nums no-underline ${strong ? "font-bold text-red-700" : "font-semibold text-zinc-800"}`}
      aria-label={`${phone} руу залгах`}
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.5c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z" />
      </svg>
      {phone}
    </a>
  );
}

type OtStep =
  | { kind: "none" }
  | { kind: "qpay"; invoice: RinkOvertimeInvoice }
  | { kind: "confirm"; via: "card" | "cash"; invoice?: RinkOvertimeInvoice };

/** Overtime for a late skater: QPay QR, card or cash. */
export function OvertimePay({ ticket, onPaid }: { ticket: RinkTicketView; onPaid: (t: RinkTicketView) => void }) {
  const [step, setStep] = useState<OtStep>({ kind: "none" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [noCash, setNoCash] = useState(false);
  const invoice = step.kind === "qpay" ? step.invoice : step.kind === "confirm" ? step.invoice : undefined;
  const onPaidRef = useRef(onPaid);
  onPaidRef.current = onPaid;

  useEffect(() => {
    if (!invoice) return;
    let alive = true;
    const timer = setInterval(async () => {
      const res = await api.scanner.overtimeStatus(ticket.code);
      if (alive && res.ok && res.data.status === "done") onPaidRef.current(res.data);
    }, 3000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [invoice, ticket.code]);

  const run = async (fn: () => Promise<{ ok: true; data: RinkTicketView } | { ok: false; error: string; status: number }>) => {
    setBusy(true);
    setError("");
    const res = await fn();
    setBusy(false);
    if (!res.ok) {
      setError(errorText(res.error, res.status));
      return null;
    }
    return res.data;
  };

  const qpay = async () => {
    setBusy(true);
    setError("");
    const res = await api.scanner.overtimeQPay(ticket.code);
    setBusy(false);
    if (!res.ok) return setError(errorText(res.error, res.status));
    setStep({ kind: "qpay", invoice: res.data });
  };

  const confirm = async (via: "card" | "cash") => {
    const done = await run(() => (via === "card" ? api.scanner.overtimeCard(ticket.code) : api.scanner.overtimeCash(ticket.code)));
    if (!done) return;
    // Paid by QPay a moment before: no cash or card is due.
    if (done.overtime_paid_via === "qpay") {
      setNoCash(true);
      setTimeout(() => onPaid(done), 2500);
      return;
    }
    onPaid(done);
  };

  const cancelQPay = async () => {
    const res = await run(() => api.scanner.overtimeQPayCancel(ticket.code));
    if (!res) return;
    if (res.status === "done") return onPaid(res);
    setStep({ kind: "none" });
  };

  return (
    <div className="bg-white text-zinc-950 px-4 py-4 flex flex-col gap-2">
      {noCash && (
        <p role="alert" className="m-0 rounded-xl bg-amber-100 px-4 py-3 text-[15px] font-semibold text-amber-950">
          QPay-ээр аль хэдийн төлсөн байна. Мөнгө бүү аваарай.
        </p>
      )}
      {error && (
        <p role="alert" className="m-0 rounded-xl bg-red-100 px-4 py-3 text-[14.5px] font-medium text-red-800">
          {error}
        </p>
      )}

      {step.kind === "none" && (
        <div className="grid grid-cols-3 gap-2">
          <button type="button" disabled={busy} onClick={() => void qpay()} className="rounded-xl bg-zinc-950 text-white border-0 cursor-pointer font-bold py-4 text-[15px] disabled:opacity-60 font-[inherit]">
            QPay
          </button>
          <button type="button" disabled={busy} onClick={() => setStep({ kind: "confirm", via: "card" })} className="rounded-xl bg-zinc-950 text-white border-0 cursor-pointer font-bold py-4 text-[15px] disabled:opacity-60 font-[inherit]">
            POS
          </button>
          <button type="button" disabled={busy} onClick={() => setStep({ kind: "confirm", via: "cash" })} className="rounded-xl bg-zinc-950 text-white border-0 cursor-pointer font-bold py-4 text-[15px] disabled:opacity-60 font-[inherit]">
            Бэлэн мөнгө
          </button>
        </div>
      )}

      {step.kind === "qpay" && (
        <div className="flex flex-col items-center gap-3">
          <div className="text-[24px] font-extrabold">{mnt(step.invoice.amount)}</div>
          <div className="bg-white p-3 rounded-xl border border-solid border-zinc-200">
            <QRCodeSVG value={step.invoice.qr_text} size={230} level="M" />
          </div>
          <p className="m-0 text-[14px] text-zinc-500 text-center">Банкны аппаар уншуулж төлнө үү. Төлөгдмөгц автоматаар шинэчлэгдэнэ.</p>
          <div className="grid grid-cols-2 gap-2 w-full">
            <button type="button" disabled={busy} onClick={() => setStep({ kind: "confirm", via: "card", invoice: step.invoice })} className="rounded-xl bg-zinc-950 text-white border-0 font-semibold py-3.5 cursor-pointer disabled:opacity-60 font-[inherit]">
              POS-оор
            </button>
            <button type="button" disabled={busy} onClick={() => setStep({ kind: "confirm", via: "cash", invoice: step.invoice })} className="rounded-xl bg-zinc-950 text-white border-0 font-semibold py-3.5 cursor-pointer disabled:opacity-60 font-[inherit]">
              Бэлнээр
            </button>
          </div>
          <button type="button" disabled={busy} onClick={() => void cancelQPay()} className="w-full rounded-xl bg-white text-red-700 border border-solid border-red-300 font-semibold py-3 cursor-pointer disabled:opacity-60 font-[inherit]">
            {busy ? "Цуцалж байна…" : "QPay цуцлах"}
          </button>
        </div>
      )}

      {step.kind === "confirm" && (
        <div className="flex flex-col gap-2">
          <p className="m-0 text-center text-[15px]">
            <strong className="text-[22px] block">{mnt(ticket.overtime_amount)}</strong>
            {step.via === "card" ? "POS-оор төлсөн үү?" : "бэлнээр хүлээн авсан уу?"}
            {step.invoice && <span className="block mt-1 text-[13.5px] text-zinc-600">QPay QR автоматаар цуцлагдана.</span>}
          </p>
          <button type="button" disabled={busy} onClick={() => void confirm(step.via)} className="rounded-xl bg-emerald-600 text-white border-0 cursor-pointer font-bold py-4 text-[16px] disabled:opacity-60 font-[inherit]">
            {busy ? "Бүртгэж байна…" : "Тийм"}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => setStep(step.invoice ? { kind: "qpay", invoice: step.invoice } : { kind: "none" })}
            className="rounded-xl bg-white border border-solid border-zinc-300 font-medium py-3 cursor-pointer font-[inherit]"
          >
            Болих
          </button>
        </div>
      )}
    </div>
  );
}

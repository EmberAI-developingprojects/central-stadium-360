import { useCallback, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import type { RinkTicketView } from "@cs360/shared";
import { api } from "../../lib/api";
import { useQrCamera } from "../../lib/useQrCamera";
import { mnt, ubClock } from "./format";
import { errorText, OvertimePay } from "./RinkCashier";

// The checker's QR reader. Time starts at purchase, so reading a ticket only
// shows it (number, minutes left, late or not). The session ends when the
// checker presses "Буцааж өгсөн"; a late skater pays the overtime right here.

type Tone = "ok" | "warn" | "bad" | "info";

const TONE_CLS: Record<Tone, string> = {
  ok: "bg-emerald-600 text-white",
  warn: "bg-amber-400 text-amber-950",
  bad: "bg-red-600 text-white",
  info: "bg-sky-600 text-white",
};

type Shown = { ticket: RinkTicketView; note?: string } | { missing: string };

function headline(t: RinkTicketView): { title: string; sub: string; tone: Tone } {
  const left = t.remaining_minutes;
  switch (t.status) {
    case "active":
      if (left != null && left < 0) {
        return { title: "ЦАГ ХЭТЭРСЭН", sub: `${-left} минут хэтэрсэн. Гутал авахдаа "Буцааж өгсөн" дарна.`, tone: "warn" };
      }
      return { title: "ХҮЧИНТЭЙ", sub: `${left ?? 0} минут үлдсэн · ${ubClock(t.ends_at)}-д дуусна`, tone: "ok" };
    case "valid":
      if (t.package) {
        return {
          title: "ЧАРГА + КОНКИ БАГЦ",
          sub: `Конкины ${t.duration_minutes / 60} цаг эхлээгүй.${t.sled_returned_at ? " Чаргаа буцаасан." : t.sled_ends_at ? " Чаргаа буцааж өгөөгүй байна." : " Чаргаа аваагүй байна."}`,
          tone: "info",
        };
      }
      return { title: "ЦАГ ЭХЛЭЭГҮЙ", sub: "Хуучин тасалбар: цаг нь уншуулснаар эхэлнэ.", tone: "info" };
    case "overdue":
      return { title: "НЭМЭЛТ ТӨЛБӨР", sub: `${t.overtime_minutes} минут хэтэрсэн · ${mnt(t.overtime_amount)}`, tone: "warn" };
    case "done":
    case "used":
      return {
        title: "ДУУССАН ТАСАЛБАР",
        sub: t.overtime_paid_via
          ? `${ubClock(t.ended_at)}-д дууссан · нэмэлт ${mnt(t.overtime_amount)} төлсөн`
          : `${ubClock(t.ended_at)}-д гутлаа буцааж өгсөн`,
        tone: "bad",
      };
    default:
      return { title: "ХҮЧИНГҮЙ ТАСАЛБАР", sub: "", tone: "bad" };
  }
}

export default function RinkScan() {
  const [shown, setShown] = useState<Shown | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [manual, setManual] = useState("");
  const busyRef = useRef(false);

  const look = useCallback(async (raw: string) => {
    const code = raw.trim().toUpperCase();
    if (busyRef.current || !code) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    const res = await api.scanner.ticket(code);
    busyRef.current = false;
    setBusy(false);
    if (!res.ok) {
      if (res.status === 404 || res.status === 400) {
        setShown({ missing: "Мөсөн гулгуурын ийм тасалбар олдсонгүй." });
      } else {
        setShown(null);
        setError(errorText(res.error, res.status));
      }
      navigator.vibrate?.([70, 40, 70]);
      return;
    }
    setShown({ ticket: res.data });
    const ok = res.data.status === "active" && (res.data.remaining_minutes ?? 0) >= 0;
    navigator.vibrate?.(ok ? 60 : [70, 40, 70]);
  }, []);

  const cam = useQrCamera((code) => void look(code));

  const next = () => {
    setShown(null);
    setError("");
    cam.rearm();
  };

  const act = async (fn: () => ReturnType<typeof api.scanner.returnTicket>, note?: (t: RinkTicketView) => string) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    const res = await fn();
    busyRef.current = false;
    setBusy(false);
    if (!res.ok) return setError(errorText(res.error, res.status));
    setShown({ ticket: res.data, note: note?.(res.data) });
    navigator.vibrate?.(60);
  };

  const ticket = shown && "ticket" in shown ? shown.ticket : null;
  const justEnded = !!(shown && "ticket" in shown && shown.note && ticket?.status === "done");
  // Ended here a moment ago: a green "done", not the red "already used".
  const head = ticket ? (justEnded ? { ...headline(ticket), title: "ДУУСЛАА", tone: "ok" as Tone } : headline(ticket)) : null;

  const giveBack = () =>
    ticket &&
    act(
      () => api.scanner.returnTicket(ticket.code),
      (t) => (t.status === "overdue" ? "" : "Гутлыг хүлээн авлаа. Самбараас хасагдлаа."),
    );

  // A ticket from before time started at purchase: the first scan starts it.
  const start = async () => {
    if (!ticket || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    const res = await api.scanner.scan(ticket.code);
    busyRef.current = false;
    setBusy(false);
    if (!res.ok) return setError(errorText(res.error, res.status));
    if (res.data.ticket) setShown({ ticket: res.data.ticket, note: res.data.verdict === "started" ? "Цаг эхэллээ." : undefined });
  };

  const onManual = (e: FormEvent) => {
    e.preventDefault();
    const code = manual;
    setManual("");
    void look(code);
  };

  return (
    <div className="min-h-[100svh] bg-white text-zinc-950 flex flex-col">
      <header className="flex items-center gap-3 px-4 py-3 border-b border-solid border-x-0 border-t-0 border-zinc-200">
        <Link to="/scanner" className="rounded-lg border border-solid border-zinc-300 px-3 py-2 text-[13px] text-zinc-700 no-underline">
          ← Буцах
        </Link>
        <h1 className="text-[17px] font-bold m-0">QR уншуулах</h1>
      </header>

      <main className="flex-1 w-full max-w-[520px] mx-auto px-4 py-4 flex flex-col gap-4">
        <div className="relative rounded-2xl overflow-hidden bg-black aspect-square">
          <video ref={cam.videoRef} playsInline muted className="w-full h-full object-cover" />
          {cam.camera !== "running" && (
            <div className="absolute inset-0 grid place-items-center p-6 text-center">
              <button
                type="button"
                onClick={() => void cam.start()}
                disabled={cam.camera === "starting"}
                className="rounded-xl bg-white text-zinc-950 border-0 cursor-pointer font-semibold px-6 py-4 text-[16px] font-[inherit]"
              >
                {cam.camera === "starting" ? "Камер асааж байна…" : "Камер асаах"}
              </button>
            </div>
          )}
          {cam.camera === "running" && (
            <div className="pointer-events-none absolute inset-[18%] border-[3px] border-solid border-white/70 rounded-2xl" />
          )}
        </div>
        {cam.error && <p className="text-[13.5px] text-red-600 m-0">{cam.error}</p>}

        <form onSubmit={onManual} className="flex gap-2">
          <input
            value={manual}
            onChange={(e) => setManual(e.target.value)}
            placeholder="Кодыг гараар оруулах (NS-…)"
            autoCapitalize="characters"
            className="flex-1 min-w-0 rounded-xl bg-white border border-solid border-zinc-300 px-4 py-3 text-[15px] text-zinc-950 placeholder:text-zinc-400 font-[inherit]"
          />
          <button
            type="submit"
            disabled={busy || !manual.trim()}
            className="rounded-xl bg-zinc-950 text-white border-0 cursor-pointer font-semibold px-5 disabled:opacity-50 font-[inherit]"
          >
            Шалгах
          </button>
        </form>

        {busy && !shown && <p className="text-center text-zinc-500 m-0">Шалгаж байна…</p>}
        {error && (
          <div role="alert" className="rounded-2xl bg-red-600 text-white p-4 text-[15px] font-medium">
            {error}
          </div>
        )}

        {shown && "missing" in shown && (
          <section role="status" className="rounded-2xl overflow-hidden border border-solid border-zinc-200">
            <div className={`${TONE_CLS.bad} px-5 py-5 text-[20px] font-extrabold`}>ТАСАЛБАР ОЛДСОНГҮЙ</div>
            <p className="m-0 px-5 py-4 text-[15px] text-zinc-700">{shown.missing}</p>
            <div className="px-5 pb-5">
              <button type="button" onClick={next} className="w-full rounded-xl bg-zinc-950 text-white border-0 cursor-pointer font-semibold py-4 text-[16px] font-[inherit]">
                Дараагийн тасалбар
              </button>
            </div>
          </section>
        )}

        {ticket && head && (
          <section role="status" className="rounded-2xl overflow-hidden border border-solid border-zinc-200">
            <div className={`${TONE_CLS[head.tone]} px-5 py-5 flex items-center gap-4`}>
              <span className="text-[44px] font-black tabular-nums leading-none">{ticket.number ?? "—"}</span>
              <span className="min-w-0">
                <span className="block text-[21px] font-extrabold tracking-tight">{head.title}</span>
                <span className="block text-[14.5px] mt-0.5 opacity-90">{head.sub}</span>
              </span>
            </div>
            {shown && "ticket" in shown && shown.note && (
              <p role="alert" className="m-0 px-5 pt-4 text-[15px] font-semibold text-emerald-700">
                {shown.note}
              </p>
            )}
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 px-5 py-4 text-[14px] m-0">
              <dt className="text-zinc-500">Гутлын размер</dt>
              <dd className="m-0 font-semibold">{ticket.size}</dd>
              <dt className="text-zinc-500">Эхэлсэн</dt>
              <dd className="m-0 font-semibold">{ubClock(ticket.started_at)}</dd>
              <dt className="text-zinc-500">Дуусах</dt>
              <dd className="m-0 font-semibold">{ubClock(ticket.ends_at)}</dd>
              <dt className="text-zinc-500">Код</dt>
              <dd className="m-0 font-mono text-[12.5px] break-all">{ticket.code}</dd>
            </dl>

            {ticket.status === "overdue" && (
              <OvertimePay
                ticket={ticket}
                onPaid={(paid) => {
                  const via = paid.overtime_paid_via === "qpay" ? "QPay-ээр" : paid.overtime_paid_via === "card" ? "POS-оор" : "бэлнээр";
                  setShown({ ticket: paid, note: `${mnt(paid.overtime_amount)} ${via} төлөгдлөө.` });
                }}
              />
            )}

            <div className="px-5 pb-5 pt-1 flex flex-col gap-2">
              {ticket.status === "active" && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void giveBack()}
                  className="rounded-xl bg-zinc-950 text-white border-0 cursor-pointer font-bold py-4 text-[16px] disabled:opacity-60 font-[inherit]"
                >
                  {busy ? "…" : "Буцааж өгсөн"}
                </button>
              )}
              {ticket.status === "valid" && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void start()}
                  className="rounded-xl bg-zinc-950 text-white border-0 cursor-pointer font-bold py-4 text-[16px] disabled:opacity-60 font-[inherit]"
                >
                  {busy ? "…" : ticket.package ? "Конкины цаг эхлүүлэх" : "Цаг эхлүүлэх"}
                </button>
              )}
              <button
                type="button"
                onClick={next}
                className="rounded-xl bg-white text-zinc-950 border border-solid border-zinc-300 cursor-pointer font-semibold py-3.5 text-[15px] font-[inherit]"
              >
                {ticket.status === "overdue" ? "Хаах (төлбөр хүлээгдэж буй хэвээр)" : "Дараагийн тасалбар"}
              </button>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}

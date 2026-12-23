import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import type { RinkSledLive, RinkSledTicket } from "@cs360/shared";
import { useAuth } from "../../auth";
import { api } from "../../lib/api";
import { useQrCamera } from "../../lib/useQrCamera";
import { minutesLabel, minutesLeft, ubClock } from "./format";
import { errorText, PhoneLink, useServerNow } from "./RinkCashier";

// The sled desk (role 'sled'). The package's QR is scanned twice here: handing
// the sled over starts its hour, taking it back ends it. "Чарган дээр" lists
// the sleds that are out. Nothing about skating or money is shown.

type Tone = "ok" | "warn" | "bad" | "info";
const TONE_CLS: Record<Tone, string> = {
  ok: "bg-emerald-600 text-white",
  warn: "bg-amber-400 text-amber-950",
  bad: "bg-red-600 text-white",
  info: "bg-sky-600 text-white",
};

type Shown = { sled: RinkSledTicket; note?: string } | { missing: string };

function headline(s: RinkSledTicket, now: number): { title: string; sub: string; tone: Tone } {
  if (s.state === "waiting") return { title: "ЧАРГА АВААГҮЙ", sub: `Чарга өгөхдөө доорх товчийг дарна. ${s.minutes} минут.`, tone: "info" };
  if (s.state === "out") {
    const left = minutesLeft(s.ends_at!, now);
    return left < 0
      ? { title: "ЦАГ ХЭТЭРСЭН", sub: `${-left} минут хэтэрсэн · ${ubClock(s.ends_at)}-д дууссан`, tone: "warn" }
      : { title: "ЧАРГАН ДЭЭР", sub: `${left} минут үлдсэн · ${ubClock(s.ends_at)}-д дуусна`, tone: "ok" };
  }
  if (s.state === "returned") return { title: "ЧАРГАА БУЦААСАН", sub: `${ubClock(s.returned_at)}-д буцаасан. Дахин өгөхгүй.`, tone: "bad" };
  return { title: "ХҮЧИНГҮЙ ТАСАЛБАР", sub: "Мөнгийг нь буцаасан эсвэл өмнөх өдрийн тасалбар.", tone: "bad" };
}

export default function RinkSled() {
  const { session, logout } = useAuth();
  const navigate = useNavigate();
  const [tab, setTab] = useState<"scan" | "out">("scan");
  const [live, setLive] = useState<RinkSledLive | null>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [manual, setManual] = useState("");
  const now = useServerNow(live?.server_time ?? null);

  const loadLive = useCallback(async () => {
    const res = await api.sled.live();
    if (res.ok) setLive(res.data);
    else if (res.status !== 0) setError(errorText(res.error, res.status));
  }, []);
  useEffect(() => {
    void loadLive();
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void loadLive();
    }, 10_000);
    return () => clearInterval(t);
  }, [loadLive]);

  const run = async (fn: () => ReturnType<typeof api.sled.ticket>, note?: string) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    const res = await fn();
    busyRef.current = false;
    setBusy(false);
    if (!res.ok) {
      navigator.vibrate?.([70, 40, 70]);
      if (res.error === "no_sled") return setShown({ missing: "Энэ тасалбарт чарга ороогүй. Зөвхөн конкины тасалбар байна." });
      if (res.status === 404) return setShown({ missing: "Ийм тасалбар олдсонгүй." });
      return setError(errorText(res.error, res.status));
    }
    setShown({ sled: res.data, note });
    navigator.vibrate?.(60);
    if (note) void loadLive();
  };

  const look = (raw: string) => {
    const code = raw.trim();
    if (code) void run(() => api.sled.ticket(code));
  };
  const cam = useQrCamera(look);

  const next = () => {
    setShown(null);
    setError("");
    cam.rearm();
  };

  const sled = shown && "sled" in shown ? shown.sled : null;
  const note = shown && "sled" in shown ? shown.note : undefined;
  // Just taken back here: a green "done", not the red "already returned".
  const head = sled ? (note && sled.state === "returned" ? { title: "ЧАРГЫГ АВЛАА", sub: `${ubClock(sled.returned_at)}-д буцаасан`, tone: "ok" as Tone } : headline(sled, now)) : null;

  const pick = (s: RinkSledTicket) => {
    setError("");
    setShown({ sled: s });
    window.scrollTo({ top: 0 });
  };

  const card = (
    <>
      {error && (
        <div role="alert" className="rounded-2xl bg-red-600 text-white p-4 text-[15px] font-medium">
          {error}
        </div>
      )}
      {shown && "missing" in shown && (
        <section role="status" className="rounded-2xl overflow-hidden border border-solid border-zinc-200">
          <div className={`${TONE_CLS.bad} px-5 py-5 text-[20px] font-extrabold`}>ЧАРГА ӨГӨХГҮЙ</div>
          <p className="m-0 px-5 py-4 text-[15px] text-zinc-700">{shown.missing}</p>
          <div className="px-5 pb-5">
            <button type="button" onClick={next} className="w-full rounded-xl bg-zinc-950 text-white border-0 cursor-pointer font-semibold py-4 text-[16px] font-[inherit]">
              Дараагийн тасалбар
            </button>
          </div>
        </section>
      )}
      {sled && head && (
        <section role="status" className="rounded-2xl overflow-hidden border border-solid border-zinc-200">
          <div className={`${TONE_CLS[head.tone]} px-5 py-5 flex items-center gap-4`}>
            <span className="text-[44px] font-black tabular-nums leading-none">{sled.number ?? "—"}</span>
            <span className="min-w-0">
              <span className="block text-[21px] font-extrabold tracking-tight">{head.title}</span>
              <span className="block text-[14.5px] mt-0.5 opacity-90">{head.sub}</span>
            </span>
          </div>
          {note && <p className="m-0 px-5 pt-4 text-[15px] font-semibold text-emerald-700">{note}</p>}
          <div className="px-5 py-4 flex flex-col gap-2">
            {sled.phone && <PhoneLink phone={sled.phone} />}
            {sled.state === "waiting" && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void run(() => api.sled.give(sled.code), "Чарганы цаг эхэллээ.")}
                className="rounded-xl bg-sky-600 text-white border-0 cursor-pointer font-bold py-4 text-[17px] disabled:opacity-60 font-[inherit]"
              >
                {busy ? "…" : "Чарга өгсөн, цаг эхлүүлэх"}
              </button>
            )}
            {sled.state === "out" && !note && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void run(() => api.sled.takeBack(sled.code), "Чаргыг хүлээн авлаа.")}
                className="rounded-xl bg-zinc-950 text-white border-0 cursor-pointer font-bold py-4 text-[17px] disabled:opacity-60 font-[inherit]"
              >
                {busy ? "…" : "Чаргыг буцааж авсан"}
              </button>
            )}
            <button type="button" onClick={next} className="rounded-xl bg-white text-zinc-950 border border-solid border-zinc-300 cursor-pointer font-semibold py-3.5 text-[15px] font-[inherit]">
              {note || sled.state === "returned" || sled.state === "void" ? "Дараагийн тасалбар" : "Болих"}
            </button>
          </div>
        </section>
      )}
    </>
  );

  const row = (s: RinkSledTicket) => {
    const left = s.ends_at ? minutesLeft(s.ends_at, now) : null;
    const late = left != null && left < 0;
    return (
      <div key={s.code} className={`flex items-center gap-3 rounded-2xl border border-solid px-3.5 py-3 ${late ? "bg-red-50 border-red-300" : "bg-white border-zinc-200"}`}>
        <span className="text-[30px] font-black tabular-nums leading-none shrink-0">{s.number ?? "—"}</span>
        <span className="flex-1 min-w-0">
          <span className={`block text-[17px] font-bold tabular-nums ${left == null ? "text-zinc-500" : late ? "text-red-600" : left <= 5 ? "text-amber-600" : "text-emerald-700"}`}>
            {left == null ? "Чарга аваагүй" : minutesLabel(left)}
          </span>
          {s.ends_at && <span className="block text-[13px] text-zinc-500">{ubClock(s.ends_at)} хүртэл</span>}
          {s.phone && <PhoneLink phone={s.phone} strong={late} />}
        </span>
        <button
          type="button"
          disabled={busy}
          onClick={() => pick(s)}
          className={`shrink-0 rounded-xl cursor-pointer font-bold px-4 py-3.5 text-[14.5px] disabled:opacity-50 font-[inherit] ${
            left == null ? "bg-white text-zinc-950 border border-solid border-zinc-400" : "bg-zinc-950 text-white border-0"
          }`}
        >
          {left == null ? "Чарга өгөх" : "Буцааж авах"}
        </button>
      </div>
    );
  };

  return (
    <div className="min-h-[100svh] bg-white text-zinc-950 flex flex-col">
      <header className="flex items-center gap-3 px-4 py-3 border-b border-solid border-x-0 border-t-0 border-zinc-200">
        {session?.role !== "sled" && (
          <Link to="/scanner" className="rounded-lg border border-solid border-zinc-300 px-3 py-2 text-[13px] text-zinc-700 no-underline">
            ← Буцах
          </Link>
        )}
        <h1 className="text-[17px] font-bold m-0 flex-1">Чарга</h1>
        {session?.role === "sled" && (
          <button
            type="button"
            onClick={() => void logout().then(() => navigate("/login", { replace: true }))}
            className="rounded-lg bg-white border border-solid border-zinc-300 px-3 py-2 text-[13px] text-zinc-700 cursor-pointer font-[inherit]"
          >
            Гарах
          </button>
        )}
      </header>

      <nav className="grid grid-cols-2 gap-2 px-4 pt-3 w-full max-w-[520px] mx-auto box-border" aria-label="Чарга">
        {(
          [
            ["scan", "QR уншуулах"],
            ["out", `Чарган дээр${live ? ` (${live.out.length})` : ""}`],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={tab === key}
            onClick={() => {
              setTab(key);
              next();
              if (key === "out") {
                cam.stop();
                void loadLive();
              }
            }}
            className={`rounded-xl border border-solid px-1 py-3 text-[15px] font-semibold cursor-pointer font-[inherit] ${
              tab === key ? "bg-zinc-950 text-white border-zinc-950" : "bg-white text-zinc-700 border-zinc-300"
            }`}
          >
            {label}
          </button>
        ))}
      </nav>

      <main className="flex-1 w-full max-w-[520px] mx-auto px-4 py-4 flex flex-col gap-4 box-border">
        {tab === "scan" ? (
          <>
            <div className="relative rounded-2xl overflow-hidden bg-black aspect-square">
              <video ref={cam.videoRef} playsInline muted className="w-full h-full object-cover" />
              {cam.camera !== "running" ? (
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
              ) : (
                <div className="pointer-events-none absolute inset-[18%] border-[3px] border-solid border-white/70 rounded-2xl" />
              )}
            </div>
            {cam.error && <p className="text-[13.5px] text-red-600 m-0">{cam.error}</p>}
            <form
              onSubmit={(e: FormEvent) => {
                e.preventDefault();
                look(manual);
                setManual("");
              }}
              className="flex gap-2"
            >
              <input
                value={manual}
                onChange={(e) => setManual(e.target.value)}
                placeholder="Кодыг гараар оруулах (NS-…)"
                autoCapitalize="characters"
                className="flex-1 min-w-0 rounded-xl bg-white border border-solid border-zinc-300 px-4 py-3 text-[15px] text-zinc-950 placeholder:text-zinc-400 font-[inherit]"
              />
              <button type="submit" disabled={busy || !manual.trim()} className="rounded-xl bg-zinc-950 text-white border-0 cursor-pointer font-semibold px-5 disabled:opacity-50 font-[inherit]">
                Шалгах
              </button>
            </form>
            {card}
          </>
        ) : (
          <>
            {card}
            {!live ? (
              <p className="text-center text-zinc-500 m-0">Ачаалж байна…</p>
            ) : (
              <>
                <section className="flex flex-col gap-2">
                  <h2 className="m-0 text-[14px] font-semibold text-zinc-600">Чарган дээр ({live.out.length})</h2>
                  {live.out.length === 0 && (
                    <p className="m-0 rounded-2xl bg-zinc-50 border border-solid border-zinc-200 p-5 text-center text-zinc-500">Одоогоор чарган дээр хүн алга.</p>
                  )}
                  {live.out.map(row)}
                </section>
                {live.waiting.length > 0 && (
                  <section className="flex flex-col gap-2">
                    <h2 className="m-0 text-[14px] font-semibold text-zinc-600">Чаргаа аваагүй ({live.waiting.length})</h2>
                    {live.waiting.map(row)}
                  </section>
                )}
              </>
            )}
          </>
        )}
      </main>
    </div>
  );
}

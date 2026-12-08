import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { RinkBoardRow } from "@cs360/shared";
import { api } from "../../lib/api";
import { minutesLeft, ubClock } from "./format";

// Full-screen board for the rink's LED screen: every skater on the ice by the
// day number printed on their ticket, and the minutes left. No phones. Data refreshes every 10s; the
// minutes tick locally every second against the server's clock.

const REFRESH_MS = 10_000;
const WARNING_MINUTES = 5;

// A crowd that does not fit gets one more column with smaller text. Only past
// the last step does the board turn pages.
const STEPS: { cols: number; rows: number }[] = [
  { cols: 2, rows: 6 },
  { cols: 3, rows: 8 },
  { cols: 4, rows: 10 },
  { cols: 5, rows: 12 },
  { cols: 6, rows: 14 },
];
const PAGE_MS = 8_000;
const BODY_VH = 76;
const SIDE_VW = 3.4;

function layoutFor(count: number) {
  const step = STEPS.find((s) => count <= s.cols * s.rows) ?? STEPS[STEPS.length - 1];
  const gap = step.cols === 2 ? 5 : 3;
  const colVw = (100 - SIDE_VW * 2 - gap * (step.cols - 1)) / step.cols;
  const rowVh = BODY_VH / step.rows;
  return {
    ...step,
    gap,
    rowVh,
    showStatus: step.cols === 2,
    // Base text size: whatever fits the row and the column, every size hangs on it.
    unit: `min(${rowVh * (step.cols === 2 ? 0.43 : 0.46)}vh, ${colVw / (step.cols === 2 ? 11.5 : 10.2)}vw)`,
  };
}

function tone(left: number): string {
  if (left < 0) return "text-[#DC2626]";
  if (left <= WARNING_MINUTES) return "text-[#C2640A]";
  return "text-[#00145C]";
}

type LiveRow = RinkBoardRow & { left: number };

function BoardColumn({ rows, layout, first }: { rows: LiveRow[]; layout: ReturnType<typeof layoutFor>; first: boolean }) {
  return (
    <section className="min-w-0 relative" style={{ ["--u" as string]: layout.unit }}>
      {/* A divider in the middle of the gap: clear from afar, softer than the header line. */}
      {!first && (
        <div
          aria-hidden="true"
          className="absolute top-0 bottom-0 bg-[#B3BCCF]"
          style={{ left: `calc(${-layout.gap / 2}vw - 1px)`, width: "max(2px, 0.12vw)" }}
        />
      )}
      <div
        className="flex items-center justify-between h-[6vh] text-[#56617A] font-medium border-0 border-b-[0.35vh] border-solid border-[#0026C8] whitespace-nowrap"
        style={{ fontSize: "max(1.9vh, calc(var(--u) * .4))" }}
      >
        <span>Дугаар</span>
        <span>{layout.cols > 3 ? "Үлдсэн" : "Үлдсэн хугацаа"}</span>
      </div>
      {rows.map((r) => (
        <div
          key={`${r.number}-${r.ends_at}-${r.size}`}
          className={`flex items-center justify-between border-0 border-b border-solid border-[#DDE2EC] tabular-nums whitespace-nowrap ${tone(r.left)}`}
          style={{ height: `${layout.rowVh}vh` }}
        >
          <span className="font-extrabold leading-none" style={{ fontSize: "calc(var(--u) * 1.3)" }}>
            {r.number}
          </span>
          {layout.showStatus && r.left <= WARNING_MINUTES && (
            <span className="ml-auto font-semibold" style={{ fontSize: "calc(var(--u) * .42)" }}>
              {r.left < 0 ? "Цаг хэтэрсэн" : "Дуусах дөхсөн"}
            </span>
          )}
          <span className="font-extrabold leading-none text-right"
            style={{ fontSize: "calc(var(--u) * 1.3)", minWidth: layout.showStatus ? "calc(var(--u) * 5.3)" : undefined }}
         >
            {r.left < 0 ? `+${-r.left}` : r.left}
            <span className="font-semibold" style={{ fontSize: "calc(var(--u) * .55)" }}> мин</span>
          </span>
        </div>
      ))}
    </section>
  );
}

export default function RinkBoard() {
  const navigate = useNavigate();
  const [rows, setRows] = useState<RinkBoardRow[] | null>(null);
  const [offline, setOffline] = useState(false);
  const [denied, setDenied] = useState(false);
  const [fullscreen, setFullscreen] = useState(Boolean(document.fullscreenElement));
  const [now, setNow] = useState(Date.now());
  const skewRef = useRef(0);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      const res = await api.scanner.board();
      if (!alive) return;
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) setDenied(true);
        else setOffline(true);
        return;
      }
      skewRef.current = new Date(res.data.server_time).getTime() - Date.now();
      setRows(res.data.rows);
      setOffline(false);
      setDenied(false);
    };
    void load();
    const timer = setInterval(load, REFRESH_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    const onFs = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFs);
    return () => {
      clearInterval(t);
      document.removeEventListener("fullscreenchange", onFs);
    };
  }, []);

  const serverNow = now + skewRef.current;
  const live = (rows ?? [])
    .map((r) => ({ ...r, left: minutesLeft(r.ends_at, serverNow) }))
    .sort((a, b) => a.left - b.left);
  const layout = layoutFor(live.length);
  const pageSize = layout.cols * layout.rows;
  const pages = Math.max(1, Math.ceil(live.length / pageSize));
  const page = Math.floor(now / PAGE_MS) % pages;
  const shown = live.slice(page * pageSize, (page + 1) * pageSize);
  // Columns are filled evenly, top to bottom, most urgent first.
  const perColumn = Math.max(1, Math.ceil(shown.length / layout.cols));
  const columns = Array.from({ length: layout.cols }, (_, i) =>
    shown.slice(i * perColumn, (i + 1) * perColumn),
  ).filter((c) => c.length > 0);

  if (denied) {
    return (
      <div className={`min-h-screen bg-white text-[#0B1533] grid place-items-center text-center p-8`}>
        <div>
          <p className="text-[28px] font-bold mb-6">Нэвтрэх шаардлагатай</p>
          <button type="button" onClick={() => navigate("/login?next=/scanner")} className="rounded-xl border-0 cursor-pointer bg-[#0026C8] text-white font-semibold px-6 py-4 text-[18px]">
            Нэвтрэх
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="h-screen bg-white text-[#00145C] flex flex-col cursor-none select-none overflow-hidden">
      <header className="flex items-center gap-[2.4vw] px-[3.4vw] h-[11.5vh] shrink-0 bg-[#0026C8] text-white">
        <img src="/assets/images/brand/logo-white.png" alt="" className="h-[7vh] w-auto" />
        <h1 className="m-0 text-[4.4vh] font-bold tracking-[-0.02em]">Мөсөн гулгуур</h1>
        <div className="flex-1" />
        {offline && <span className="text-[2.6vh] font-semibold text-[#FFD34D]">Холболт тасарсан</span>}
        <span className="text-[6vh] font-bold tabular-nums">{ubClock(new Date(serverNow).toISOString())}</span>
      </header>

      {rows === null ? (
        <div className="flex-1 grid place-items-center text-[3vh] text-[#56617A]">Ачаалж байна…</div>
      ) : live.length === 0 ? (
        <div className="flex-1" />
      ) : (
        <main
          className="flex-1 min-h-0 grid px-[3.4vw] pt-[1vh] content-start"
          style={{ gridTemplateColumns: `repeat(${layout.cols}, minmax(0, 1fr))`, columnGap: `${layout.gap}vw` }}
        >
          {columns.map((rows, i) => (
            <BoardColumn key={i} rows={rows} layout={layout} first={i === 0} />
          ))}
        </main>
      )}

      <footer className="px-[3.4vw] h-[5vh] shrink-0 flex items-center gap-[2vw] text-[2.4vh] text-[#56617A]">
        <div className="flex-1" />
        {pages > 1 && (
          <span className="tabular-nums">
            Нийт {live.length} хүн, {page + 1}/{pages}
          </span>
        )}
        {!fullscreen && (
          <button
            type="button"
            onClick={() => void document.documentElement.requestFullscreen?.()}
            className="cursor-pointer rounded-lg bg-transparent border border-solid border-[#B8C0D0] px-3 py-1 text-[14px] font-[inherit] text-[#0B1533]"
          >
            Бүтэн дэлгэц
          </button>
        )}
      </footer>
    </div>
  );
}

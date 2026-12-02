import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { RinkBoardRow } from "@cs360/shared";
import { api } from "../../lib/api";
import { minutesLeft, ubClock } from "./format";

// Full-screen board for the rink's LED screen: every skater on the ice with
// their masked phone and the minutes left. Data refreshes every 10s; the
// minutes tick locally every second against the server's clock.

const REFRESH_MS = 10_000;
const WARNING_MINUTES = 5;

/** Rows keep one large size; a crowd that does not fit turns into pages. */
const ROWS = 8;
const PAGE_SIZE = ROWS * 2;
const PAGE_MS = 8_000;

function timeTone(left: number): string {
  if (left < 0) return "text-[#C81E1E]";
  if (left <= WARNING_MINUTES) return "text-[#B45309]";
  return "text-[#0B1533]";
}

type LiveRow = RinkBoardRow & { left: number };

function BoardColumn({ rows }: { rows: LiveRow[] }) {
  return (
    <section className="min-w-0">
      <div className="grid grid-cols-[1fr_0.7fr_1fr] items-center h-[6vh] text-[2.4vh] font-medium text-[#56617A] border-0 border-b-[0.3vh] border-solid border-[#0B1533]">
        <span>Утас</span>
        <span className="text-center">Дуусах</span>
        <span className="text-right">Үлдсэн</span>
      </div>
      {rows.map((r) => (
        <div
          key={`${r.phone_masked}-${r.ends_at}-${r.size}`}
          className="grid grid-cols-[1fr_0.7fr_1fr] items-center h-[9vh] border-0 border-b border-solid border-[#DDE2EC] tabular-nums whitespace-nowrap"
        >
          <span className="text-[5vh] font-semibold">{r.phone_masked}</span>
          <span className="text-center text-[3.8vh] text-[#56617A]">{ubClock(r.ends_at)}</span>
          <span className={`text-right text-[5.6vh] font-bold ${timeTone(r.left)}`}>
            {r.left < 0 ? `+${-r.left}` : r.left}
            <span className="text-[2.8vh] font-semibold"> мин</span>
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
  const pages = Math.max(1, Math.ceil(live.length / PAGE_SIZE));
  const page = Math.floor(now / PAGE_MS) % pages;
  const shown = live.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const twoColumns = live.length > ROWS;
  const firstColumn = twoColumns ? Math.ceil(shown.length / 2) : shown.length;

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
    <div className="h-screen bg-white text-[#0B1533] flex flex-col cursor-none select-none overflow-hidden">
      <header className="flex items-center gap-[2.4vw] px-[3.4vw] h-[12vh] shrink-0">
        <img src="/assets/images/brand/logo.png" alt="" className="h-[7vh] w-auto" />
        <h1 className="m-0 text-[4.4vh] font-bold tracking-[-0.02em]">Мөсөн гулгуур</h1>
        <div className="flex-1" />
        {offline && <span className="text-[2.6vh] font-semibold text-[#C81E1E]">Холболт тасарсан</span>}
        <span className="text-[6vh] font-bold tabular-nums">{ubClock(new Date(serverNow).toISOString())}</span>
      </header>

      {rows === null ? (
        <div className="flex-1 grid place-items-center text-[3vh] text-[#56617A]">Ачаалж байна…</div>
      ) : live.length === 0 ? (
        <div className="flex-1 grid place-items-center text-center">
          <div>
            <p className="m-0 text-[9vh] font-bold tracking-[-0.02em]">Тавтай морилно уу</p>
            <p className="m-0 mt-[2vh] text-[3.4vh] text-[#56617A]">Тасалбараа уншуулснаар таны цаг эхэлнэ</p>
          </div>
        </div>
      ) : (
        <main className={`flex-1 min-h-0 grid gap-x-[5vw] px-[3.4vw] content-start ${twoColumns ? "grid-cols-2" : "grid-cols-1"}`}>
          <BoardColumn rows={shown.slice(0, firstColumn)} />
          {shown.length > firstColumn && <BoardColumn rows={shown.slice(firstColumn)} />}
        </main>
      )}

      <footer className="px-[3.4vw] h-[8vh] shrink-0 flex items-center gap-[2vw] text-[2.4vh] text-[#56617A]">
        <span>Цаг хэтэрвэл минут бүрт нэмэлт төлбөртэй</span>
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
            className="cursor-pointer rounded-lg bg-transparent border border-solid border-[#B8C0D0] px-4 py-2 text-[16px] font-[inherit] text-[#0B1533]"
          >
            Бүтэн дэлгэц
          </button>
        )}
      </footer>
    </div>
  );
}

import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../../auth";
import { keepSignedInOnThisDevice } from "../../lib/session";

// Landing page for rink staff: the Касс (sell time, take skates back), or turn this device into the
// LED board. Admins reach it too, with a way back to the admin panel.
export default function ScannerHome() {
  const { session, logout } = useAuth();
  const navigate = useNavigate();

  const openBoard = () => {
    // The board stays signed in across restarts of the LED computer.
    keepSignedInOnThisDevice();
    void document.documentElement.requestFullscreen?.().catch(() => undefined);
    navigate("/scanner/board");
  };

  return (
    <div className="min-h-[100svh] bg-zinc-50 text-zinc-950 flex flex-col">
      <header className="flex items-center gap-3 px-5 py-4 bg-white border-b border-solid border-x-0 border-t-0 border-zinc-200">
        <img
          src="/assets/images/brand/logo.png"
          alt="Төв Цэнгэлдэх Хүрээлэн"
          className="h-8 w-auto"
        />
        <div className="flex-1" />
        <div className="text-right text-[13px] leading-tight">
          <div className="font-semibold">{session?.fullname || session?.identifier}</div>
          <div className="text-zinc-500">
            {session?.role === "admin" ? "Админ" : "Тасалбар шалгагч"}
          </div>
        </div>
        <button
          type="button"
          onClick={() => void logout().then(() => navigate("/login", { replace: true }))}
          className="ml-2 rounded-lg bg-transparent border border-solid border-zinc-300 px-3 py-2 text-[13px] text-zinc-700 hover:bg-zinc-100 cursor-pointer"
        >
          Гарах
        </button>
      </header>

      <main className="flex-1 grid place-items-center px-5 py-8">
        <div className="w-full max-w-[440px] flex flex-col gap-4">
          <h1 className="text-[22px] font-bold text-center mb-2">Мөсөн гулгуур</h1>
          <Link
            to="/scanner/kass"
            className="flex items-center gap-4 rounded-2xl bg-white text-zinc-950 border border-solid border-zinc-200 px-6 py-6 no-underline shadow-sm active:scale-[0.99] transition"
          >
            <svg viewBox="0 0 24 24" className="w-10 h-10 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <rect x="2" y="6" width="20" height="13" rx="2" />
              <path d="M2 10h20M6 15h4" />
            </svg>
            <span>
              <span className="block text-[19px] font-bold">Касс</span>
              <span className="block text-[13.5px] text-zinc-500">Цаг зарах (QPay, карт, бэлэн), гутал буцааж авах</span>
            </span>
          </Link>
          <Link
            to="/scanner/scan"
            className="flex items-center gap-4 rounded-2xl bg-white text-zinc-950 border border-solid border-zinc-200 px-6 py-6 no-underline shadow-sm active:scale-[0.99] transition"
          >
            <svg viewBox="0 0 24 24" className="w-10 h-10 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2M7 12h10" />
            </svg>
            <span>
              <span className="block text-[19px] font-bold">QR уншуулах</span>
              <span className="block text-[13.5px] text-zinc-500">Тасалбар шалгах, гутал буцааж авах, нэмэлт төлбөр</span>
            </span>
          </Link>
          <Link
            to="/scanner/sled"
            className="flex items-center gap-4 rounded-2xl bg-white text-zinc-950 border border-solid border-zinc-200 px-6 py-6 no-underline shadow-sm active:scale-[0.99] transition"
          >
            <svg viewBox="0 0 24 24" className="w-10 h-10 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M4 10h13M7 10v7M14 10v7M2 17h16a4 4 0 0 0 4-4v-2" />
            </svg>
            <span>
              <span className="block text-[19px] font-bold">Чарга</span>
              <span className="block text-[13.5px] text-zinc-500">Багцын чарга өгөх, буцааж авах</span>
            </span>
          </Link>
          <button
            type="button"
            onClick={openBoard}
            className="flex items-center gap-4 rounded-2xl bg-white border border-solid border-zinc-200 text-zinc-950 px-6 py-6 text-left active:scale-[0.99] transition cursor-pointer font-[inherit]"
          >
            <svg viewBox="0 0 24 24" className="w-10 h-10 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <rect x="2" y="4" width="20" height="13" rx="2" />
              <path d="M8 21h8M12 17v4" />
            </svg>
            <span>
              <span className="block text-[19px] font-bold">LED дэлгэц</span>
              <span className="block text-[13.5px] text-zinc-500">Гулгаж буй хүмүүсийн үлдсэн хугацааг бүтэн дэлгэцээр</span>
            </span>
          </button>
          {session?.role === "admin" && (
            <Link to="/admin/rink" className="text-center text-[13.5px] text-zinc-500 hover:text-zinc-950 mt-2">
              ← Админ хуудас руу буцах
            </Link>
          )}
        </div>
      </main>
    </div>
  );
}

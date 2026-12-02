import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useEffect, useState, type ComponentType } from "react";
import { useAuth } from "../auth";
import { ConfirmProvider } from "./components/ConfirmDialog";
import { ToastProvider } from "./components/Toast";
import {
  ADMIN_AVATAR_CLS,
  ADMIN_BRAND_CLS,
  ADMIN_BRAND_MARK_CLS,
  ADMIN_BRAND_TEXT_CLS,
  ADMIN_CONTENT_CLS,
  ADMIN_MAIN_CLS,
  ADMIN_NAV_CLS,
  ADMIN_SHELL_CLS,
  ADMIN_SIDEBAR_CLS,
  ADMIN_SIDEBAR_FOOTER_CLS,
  ADMIN_TOPBAR_CLS,
  ADMIN_TOPBAR_SPACER_CLS,
  ADMIN_TOPBAR_USER_CLS,
} from "./_adminStyles";

type NavItem = {
  to: string;
  end?: boolean;
  label: string;
  icon: ComponentType;
};

const NAV: { heading?: string; items: NavItem[] }[] = [
  { items: [{ to: "/admin", end: true, label: "Хяналт", icon: IconGrid }] },
  {
    heading: "Арга хэмжээ",
    items: [
      { to: "/admin/events", label: "Арга хэмжээ", icon: IconCalendar },
      { to: "/admin/rink", label: "Мөсөн гулгуур", icon: IconSkate },
    ],
  },
  {
    heading: "Борлуулалт",
    items: [
      { to: "/admin/orders", label: "360 борлуулалт", icon: IconReceipt },
      { to: "/admin/kiosk", label: "Киоск борлуулалт", icon: IconKiosk },
    ],
  },
  {
    heading: "Тасалбар",
    items: [
      { to: "/admin/scan", label: "Тасалбар шалгах", icon: IconScan },
      { to: "/admin/scanned", label: "Уншуулсан тасалбар", icon: IconTicketCheck },
    ],
  },
  {
    heading: "Бусад",
    items: [
      { to: "/admin/users", label: "Хэрэглэгч", icon: IconUsers },
      { to: "/admin/content", label: "Мэдээ, хамтрагч", icon: IconLayout },
      { to: "/admin/history", label: "Захирлууд", icon: IconHistory },
    ],
  },
];

const PAGE_TITLES: Record<string, string> = {
  "/admin": "Хяналт",
  "/admin/events": "Арга хэмжээ",
  "/admin/events/new": "Арга хэмжээ нэмэх",
  "/admin/events/new/web": "Шинэ онлайн арга хэмжээ",
  "/admin/events/new/kiosk": "Шинэ киоскийн арга хэмжээ",
  "/admin/orders": "360 борлуулалт",
  "/admin/kiosk": "Киоск борлуулалт",
  "/admin/rink": "Мөсөн гулгуур",
  "/admin/scan": "Тасалбар шалгах",
  "/admin/scanned": "Уншуулсан тасалбар",
  "/admin/users": "Хэрэглэгч",
  "/admin/content": "Мэдээ ба хамтрагч",
  "/admin/history": "Үе үеийн захирлууд",
};

export default function AdminLayout() {
  const loc = useLocation();
  const navigate = useNavigate();
  const { session, logout } = useAuth();

  const title =
    PAGE_TITLES[loc.pathname] ||
    (loc.pathname.startsWith("/admin/events/")
      ? (loc.pathname.endsWith("/edit") ? "Арга хэмжээ засах" : "Арга хэмжээ")
      : loc.pathname.startsWith("/admin/orders/")
        ? "Захиалга"
        : loc.pathname.startsWith("/admin/users/")
          ? "Хэрэглэгч"
          : "Админ");

  const initials = (session?.fullname || session?.identifier || "A")
    .split(/\s+/)
    .map((s) => s[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  const onLogout = () => {
    logout();
    navigate("/login", { replace: true });
  };

  return (
    <ToastProvider>
      <ConfirmProvider>
        <AdminShell
          title={title}
          initials={initials}
          fullname={session?.fullname}
          identifier={session?.identifier}
          onLogout={onLogout}
        />
      </ConfirmProvider>
    </ToastProvider>
  );
}

function AdminShell({
  title,
  initials,
  fullname,
  identifier,
  onLogout,
}: {
  title: string;
  initials: string;
  fullname?: string;
  identifier?: string;
  onLogout: () => void;
}) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const loc = useLocation();

  // On <body> so dialogs and date pickers rendered in portals get it too.
  useEffect(() => {
    document.body.classList.add("admin-ui");
    return () => document.body.classList.remove("admin-ui");
  }, []);

  useEffect(() => {
    setDrawerOpen(false);
  }, [loc.pathname]);

  useEffect(() => {
    if (!drawerOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrawerOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [drawerOpen]);

  return (
    <div className={ADMIN_SHELL_CLS}>
      {drawerOpen && (
        <button
          type="button"
          onClick={() => setDrawerOpen(false)}
          aria-label="Цэс хаах"
          className="fixed inset-0 z-[80] hidden max-[980px]:block bg-black/40 backdrop-blur-[2px] animate-admin-fade-in"
        />
      )}
      <aside
        className={`${ADMIN_SIDEBAR_CLS} max-[980px]:fixed max-[980px]:inset-y-0 max-[980px]:left-0 max-[980px]:z-[90] max-[980px]:w-[min(260px,86vw)] max-[980px]:max-w-[86vw] max-[980px]:transition-transform max-[980px]:duration-200 max-[980px]:overscroll-contain max-[980px]:[padding-top:max(1rem,env(safe-area-inset-top))] max-[980px]:[padding-bottom:max(1rem,env(safe-area-inset-bottom))] max-[980px]:[padding-left:max(0.75rem,env(safe-area-inset-left))] ${
          drawerOpen
            ? "max-[980px]:translate-x-0 max-[980px]:shadow-[0_24px_48px_-12px_rgba(0,0,0,0.18)]"
            : "max-[980px]:-translate-x-full"
        }`}
        aria-label="Админ цэс"
      >
        <div className={`${ADMIN_BRAND_CLS} max-[980px]:mb-2`}>
          <div className={`${ADMIN_BRAND_MARK_CLS} max-[980px]:shrink-0`}>TC</div>
          <div
            className={`${ADMIN_BRAND_TEXT_CLS} max-[980px]:min-w-0 max-[980px]:[&_strong]:truncate`}
          >
            <strong>Төв Цэнгэлдэх</strong>
            <span>Админ панел</span>
          </div>
          <button
            type="button"
            onClick={() => setDrawerOpen(false)}
            aria-label="Цэс хаах"
            className="hidden max-[980px]:inline-flex ml-auto -mr-1 h-11 w-11 shrink-0 items-center justify-center rounded-md text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 transition-colors"
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <nav className={ADMIN_NAV_CLS}>
          {NAV.map((group, i) => (
            <div key={group.heading ?? i} className="flex flex-col gap-0.5">
              {group.heading && (
                <div className="px-2.5 pt-4 pb-1 text-[11px] font-medium text-zinc-400">
                  {group.heading}
                </div>
              )}
              {group.items.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    className={({ isActive }) => (isActive ? "is-active" : undefined)}
                  >
                    <Icon />
                    <span>{item.label}</span>
                  </NavLink>
                );
              })}
            </div>
          ))}
        </nav>

        <div className={ADMIN_SIDEBAR_FOOTER_CLS}>
          <div className="flex items-center gap-2.5 px-2.5 py-2 min-w-0 max-[980px]:hidden">
            <span className={`${ADMIN_AVATAR_CLS} shrink-0`} aria-hidden="true">
              {initials}
            </span>
            <span className="truncate text-[13px] font-medium text-zinc-800">{fullname || identifier}</span>
          </div>
          <a href="/" target="_blank" rel="noreferrer">
            <IconExternal />
            <span>Сайтыг үзэх</span>
          </a>
          <button type="button" onClick={onLogout}>
            <IconLogout />
            <span>Гарах</span>
          </button>
        </div>
      </aside>

      <div className={ADMIN_MAIN_CLS}>
        <header className={ADMIN_TOPBAR_CLS}>
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-label="Цэс нээх"
            className="hidden max-[980px]:inline-flex h-9 w-9 mr-2 items-center justify-center rounded-md text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100 transition-colors max-[980px]:h-11 max-[980px]:w-11 max-[980px]:-ml-2 max-[980px]:mr-1 max-[980px]:shrink-0"
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <line x1="3" y1="6" x2="21" y2="6" />
              <line x1="3" y1="12" x2="21" y2="12" />
              <line x1="3" y1="18" x2="21" y2="18" />
            </svg>
          </button>
          <h1>{title}</h1>
          <div className={ADMIN_TOPBAR_SPACER_CLS} />
          <div className={ADMIN_TOPBAR_USER_CLS}>
            <span className="max-[980px]:max-w-[160px] max-[980px]:truncate max-[640px]:hidden">
              {fullname || identifier}
            </span>
            <span className={ADMIN_AVATAR_CLS} aria-hidden="true">
              {initials}
            </span>
          </div>
        </header>
        <main className={ADMIN_CONTENT_CLS}>
          <Outlet />
        </main>
      </div>
    </div>
  );
}

function IconGrid() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <rect x="14" y="14" width="7" height="7" rx="1" />
    </svg>
  );
}
function IconCalendar() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <line x1="16" y1="2" x2="16" y2="6" />
      <line x1="8" y1="2" x2="8" y2="6" />
      <line x1="3" y1="10" x2="21" y2="10" />
    </svg>
  );
}
function IconReceipt() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M5 2h14v20l-3-2-3 2-3-2-2 2-3-2V2z" />
      <line x1="9" y1="8" x2="15" y2="8" />
      <line x1="9" y1="12" x2="15" y2="12" />
      <line x1="9" y1="16" x2="13" y2="16" />
    </svg>
  );
}
function IconKiosk() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 9l1-5h16l1 5" />
      <path d="M4 9v11a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V9" />
      <path d="M3 9a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0" />
      <rect x="9" y="14" width="6" height="7" />
    </svg>
  );
}
function IconSkate() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 3v10h9a3 3 0 0 1 3 3v1H6" />
      <path d="M3 20h18" />
      <path d="M6 7h4" />
    </svg>
  );
}

function IconScan() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 8V5a2 2 0 0 1 2-2h3" />
      <path d="M16 3h3a2 2 0 0 1 2 2v3" />
      <path d="M21 16v3a2 2 0 0 1-2 2h-3" />
      <path d="M8 21H5a2 2 0 0 1-2-2v-3" />
      <line x1="3" y1="12" x2="21" y2="12" />
    </svg>
  );
}
function IconTicketCheck() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 9V7a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v2a2 2 0 0 0 0 4v2a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-2a2 2 0 0 0 0-4z" />
      <polyline points="9 12 11 14 15 10" />
    </svg>
  );
}
function IconUsers() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  );
}
function IconLayout() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <line x1="3" y1="9" x2="21" y2="9" />
      <line x1="9" y1="21" x2="9" y2="9" />
    </svg>
  );
}
function IconHistory() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <polyline points="3 3 3 8 8 8" />
      <polyline points="12 7 12 12 15 14" />
    </svg>
  );
}
function IconExternal() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
      <polyline points="15 3 21 3 21 9" />
      <line x1="10" y1="14" x2="21" y2="3" />
    </svg>
  );
}
function IconLogout() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <polyline points="16 17 21 12 16 7" />
      <line x1="21" y1="12" x2="9" y2="12" />
    </svg>
  );
}

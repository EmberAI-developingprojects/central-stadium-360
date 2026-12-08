import { useCallback, useEffect, useRef, useState } from "react";
import type { AdminScannedTicket, KioskEvent } from "@cs360/shared";
import { api } from "../../lib/api";
import { PageHeader } from "../components/Form";
import { LoadingState } from "../components/Skeleton";
import {
  ADMIN_BTN_CLS,
  ADMIN_BTN_SM_CLS,
  ADMIN_DESKTOP_ONLY_CLS,
  ADMIN_EMPTY_CLS,
  ADMIN_FILTERS_CLS,
  ADMIN_MOBILE_CARD_CLS,
  ADMIN_MOBILE_CARD_HEAD_CLS,
  ADMIN_MOBILE_LABEL_CLS,
  ADMIN_MOBILE_LIST_CLS,
  ADMIN_MOBILE_ROW_CLS,
  ADMIN_MOBILE_VALUE_CLS,
  ADMIN_TABLE_CLS,
  ADMIN_TABLE_WRAP_CLS,
} from "../_adminStyles";

const PAGE_SIZE = 50;

function dateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(
    d.getHours(),
  )}:${p(d.getMinutes())}`;
}

function friendlyWhen(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n: number) => String(n).padStart(2, "0");
  const time = `${p(d.getHours())}:${p(d.getMinutes())}`;
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const dayMs = 24 * 60 * 60 * 1000;
  if (d.getTime() >= startOfToday.getTime()) return `Өнөөдөр ${time}`;
  if (d.getTime() >= startOfToday.getTime() - dayMs) return `Өчигдөр ${time}`;
  return dateTime(iso);
}

function errorText(code: string): string {
  if (code === "not_found") {
    return "Серверийн хувилбар хуучин байна. Хөгжүүлэгчид мэдэгдэнэ үү.";
  }
  if (code === "network_error") return "Сүлжээнд холбогдож чадсангүй.";
  if (code === "supabase_not_configured") return "Өгөгдлийн сан тохируулагдаагүй байна.";
  return code;
}

// Tickets scanned before names were recorded, or by a deleted account.
const UNKNOWN = "Тодорхойгүй";

function zoneText(r: AdminScannedTicket): string {
  if (!r.zone_name_mn) return "";
  return r.kind === "rink" ? `Размер ${r.zone_name_mn}` : r.zone_name_mn;
}

const notReturned = (r: AdminScannedTicket) => (r.status === "void" ? "Хүчингүй болсон" : "Гулгаж байна");

function overtimeText(r: AdminScannedTicket): string | null {
  if (!r.overtime_amount) return null;
  const amount = `${r.overtime_minutes} мин, ${r.overtime_amount.toLocaleString("en-US")}₮`;
  if (r.overtime_paid_via === "qpay") return `${amount}, QPay`;
  if (r.overtime_paid_via === "cash") return `${amount}, бэлэн (${r.settled_by_name ?? UNKNOWN})`;
  if (r.overtime_paid_via === "card") return `${amount}, карт (${r.settled_by_name ?? UNKNOWN})`;
  return `${amount}, төлөөгүй`;
}

/** A rink ticket's time starts at purchase; with no staff name the kiosk sold it. */
const startedBy = (r: AdminScannedTicket) => r.used_by_name ?? (r.kind === "rink" ? "Киоск" : UNKNOWN);

function Who({ at, by }: { at: string; by: string | null }) {
  return (
    <>
      <span className="block whitespace-nowrap tabular-nums text-zinc-900">{friendlyWhen(at)}</span>
      <span className="block text-[12.5px] text-zinc-600">{by ?? UNKNOWN}</span>
    </>
  );
}

export default function ScannedTickets() {
  const [rows, setRows] = useState<AdminScannedTicket[]>([]);
  const [total, setTotal] = useState(0);
  const [events, setEvents] = useState<KioskEvent[]>([]);
  const [eventId, setEventId] = useState("");
  const [kind, setKind] = useState<"" | "event" | "rink">("");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const reqRef = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => setQuery(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    let alive = true;
    api.admin.kiosk.listEvents().then((res) => {
      if (!alive) return;
      if (res.ok && Array.isArray(res.data)) setEvents(res.data);
    });
    return () => {
      alive = false;
    };
  }, []);

  const load = useCallback(async () => {
    const req = ++reqRef.current;
    setLoading(true);
    setError("");
    const res = await api.admin.kiosk.scannedTickets({
      eventId: eventId || null,
      kind: kind || null,
      q: query,
      limit: PAGE_SIZE,
      offset: 0,
    });
    if (req !== reqRef.current) return;
    setLoading(false);
    if (!res.ok) {
      setError(res.error);
      setRows([]);
      setTotal(0);
      return;
    }
    setRows(res.data.rows);
    setTotal(res.data.total);
  }, [eventId, kind, query]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadMore = async () => {
    const req = reqRef.current;
    setLoadingMore(true);
    const res = await api.admin.kiosk.scannedTickets({
      eventId: eventId || null,
      kind: kind || null,
      q: query,
      limit: PAGE_SIZE,
      offset: rows.length,
    });
    if (req !== reqRef.current) return;
    setLoadingMore(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setRows((prev) => [...prev, ...res.data.rows]);
    setTotal(res.data.total);
  };

  return (
    <>
      <PageHeader
        title="Уншуулсан тасалбар"
        lead="Хэн, хэзээ оруулж уншуулсан, мөсөн гулгуурын гутлыг хэн хурааж авсныг харуулна. Сүүлд уншуулсан нь эхэндээ."
      >
        <button type="button" className={ADMIN_BTN_CLS} onClick={() => void load()} disabled={loading}>
          Шинэчлэх
        </button>
      </PageHeader>

      <div className={ADMIN_FILTERS_CLS}>
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Код эсвэл утсаар хайх"
          aria-label="Код эсвэл утсаар хайх"
        />
        <select
          value={eventId}
          onChange={(e) => setEventId(e.target.value)}
          aria-label="Арга хэмжээ"
        >
          <option value="">Бүх арга хэмжээ</option>
          {events.map((ev) => (
            <option key={ev.id} value={ev.id}>
              {ev.title}
            </option>
          ))}
        </select>
        <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} aria-label="Төрөл">
          <option value="">Тоглолт ба мөсөн гулгуур</option>
          <option value="event">Зөвхөн тоглолт</option>
          <option value="rink">Зөвхөн мөсөн гулгуур</option>
        </select>
        <span className="text-[12.5px] text-zinc-500 tabular-nums">
          Нийт {total.toLocaleString("en-US")}
        </span>
      </div>

      {error && (
        <div className={`${ADMIN_EMPTY_CLS} !border-red-200 !text-red-700`}>
          <strong>Уншиж чадсангүй</strong>
          {errorText(error)}
        </div>
      )}

      {loading && rows.length === 0 && !error ? (
        <LoadingState label="Уншуулсан тасалбаруудыг уншиж байна…" />
      ) : !error && rows.length === 0 ? (
        <div className={ADMIN_EMPTY_CLS}>
          <strong>Одоогоор уншуулсан тасалбар алга</strong>
          {query || eventId || kind
            ? "Шүүлтүүрээ өөрчилж үзнэ үү."
            : "Хаалган дээр тасалбар уншуулмагц энд бүртгэгдэнэ."}
        </div>
      ) : (
        <>
          <div className={`${ADMIN_TABLE_WRAP_CLS} ${ADMIN_DESKTOP_ONLY_CLS}`}>
            <table className={ADMIN_TABLE_CLS}>
              <thead>
                <tr>
                  <th>Тасалбар</th>
                  <th>Арга хэмжээ</th>
                  <th>Оруулж уншуулсан</th>
                  <th>Гутал хурааж уншуулсан</th>
                  <th>Нэмэлт төлбөр</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.code}>
                    <td>
                      <code className="block text-[12.5px] tracking-tight">{r.code}</code>
                      {r.phone && <span className="block text-[12.5px] text-zinc-600 tabular-nums">{r.phone}</span>}
                    </td>
                    <td>
                      <span className="block text-zinc-900">{r.event_title ?? "—"}</span>
                      <span className="block text-[12.5px] text-zinc-600">{zoneText(r)}</span>
                    </td>
                    <td>
                      <Who at={r.used_at} by={startedBy(r)} />
                    </td>
                    <td>{r.kind !== "rink" ? "—" : r.returned_at ? <Who at={r.returned_at} by={r.returned_by_name} /> : notReturned(r)}</td>
                    <td>{overtimeText(r) ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className={ADMIN_MOBILE_LIST_CLS}>
            {rows.map((r) => {
              const overtime = overtimeText(r);
              const line = (label: string, value: string) => (
                <div className={ADMIN_MOBILE_ROW_CLS}>
                  <span className={ADMIN_MOBILE_LABEL_CLS}>{label}</span>
                  <span className={`${ADMIN_MOBILE_VALUE_CLS} tabular-nums`}>{value}</span>
                </div>
              );
              return (
                <div key={r.code} className={ADMIN_MOBILE_CARD_CLS}>
                  <div className={ADMIN_MOBILE_CARD_HEAD_CLS}>
                    <span>{r.event_title ?? "—"}</span>
                    <span className="text-[12.5px] text-zinc-600">{zoneText(r)}</span>
                  </div>
                  {line("Код", r.code)}
                  {r.phone && line("Утас", r.phone)}
                  {line("Оруулсан", `${friendlyWhen(r.used_at)}, ${startedBy(r)}`)}
                  {r.kind === "rink" &&
                    line(
                      "Гутал хураасан",
                      r.returned_at ? `${friendlyWhen(r.returned_at)}, ${r.returned_by_name ?? UNKNOWN}` : notReturned(r),
                    )}
                  {overtime && line("Нэмэлт төлбөр", overtime)}
                </div>
              );
            })}
          </div>

          {rows.length < total && (
            <div className="mt-4 flex justify-center">
              <button
                type="button"
                className={`${ADMIN_BTN_CLS} ${ADMIN_BTN_SM_CLS}`}
                onClick={() => void loadMore()}
                disabled={loadingMore}
              >
                {loadingMore
                  ? "Уншиж байна…"
                  : `Цааш үзэх (${rows.length}/${total})`}
              </button>
            </div>
          )}
        </>
      )}
    </>
  );
}

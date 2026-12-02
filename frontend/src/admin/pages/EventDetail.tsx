import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import type {
  AdminSellThroughEvent,
  AdminTicketRow,
  DbRecording,
  EventStatus,
} from "@cs360/shared";
import { api } from "../../lib/api";
import type { EventRecord } from "../../data/store";
import RecordingFormDialog from "../components/RecordingFormDialog";
import { LoadingState } from "../components/Skeleton";
import { EmptyState } from "../components/EmptyState";
import { useConfirm } from "../components/ConfirmDialog";
import { Disclosure, PageHeader, Section } from "../components/Form";
import { DetailList, Stats } from "../components/Stats";
import { dateText, timeText } from "../lib/dates";
import { ADMIN_BADGE_CLS, ADMIN_BADGE_PAID_CLS, ADMIN_BADGE_CANCELLED_CLS, ADMIN_BTN_CLS, ADMIN_BTN_PRIMARY_CLS, ADMIN_BTN_SM_CLS, ADMIN_TABLE_CLS } from "../_adminStyles";

type Sales = {
  liveCount: number;
  replayCount: number;
  revenue: number;
};

const money = (n: number) => `${Math.round(n).toLocaleString("en-US")}₮`;

const statusLabel: Record<EventStatus, string> = {
  upcoming: "Удахгүй",
  live: "Шууд эфирт",
  ended: "Дууссан",
  archived: "Нөхөж үзэх боломжтой",
  expired: "Хугацаа дууссан",
};

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return `${dateText(d)}, ${timeText(d)}`;
}

const LIVE_FALLBACK_MS = 3 * 60 * 60 * 1000;

function deriveEventStatus(ev: EventRecord): EventStatus {
  const now = Date.now();
  const startMs = ev.start_time ? new Date(ev.start_time).getTime() : NaN;

  if (!Number.isNaN(startMs) && now < startMs) return "upcoming";

  let endMs = NaN;
  if (ev.live_end_at) {
    const v = new Date(ev.live_end_at).getTime();
    if (!Number.isNaN(v)) endMs = v;
  }
  if (Number.isNaN(endMs) && !Number.isNaN(startMs)) {
    endMs = startMs + LIVE_FALLBACK_MS;
  }

  if (!Number.isNaN(endMs) && now < endMs) return "live";

  if (ev.replay_available_until) {
    const until = new Date(ev.replay_available_until).getTime();
    if (!Number.isNaN(until) && now > until) return "expired";
  }

  return "ended";
}

function fmtDuration(secs: number | null | undefined): string {
  if (!secs || !Number.isFinite(secs)) return "—";
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  if (h > 0) return `${h} цаг ${m} мин`;
  return `${m} мин`;
}

function dbToRecord(row: import("@cs360/shared").DbEvent): EventRecord {
  return {
    id: row.id,
    title: row.title,
    desc: row.description ?? "",
    date: "",
    when: "",
    image: row.image ?? "",
    base: row.price,
    featured: row.featured,
    start_time: row.start_time,
    status: row.status,
    live_price: Number(row.live_price ?? 0),
    replay_price: Number(row.replay_price ?? 0),
    price_standard: row.price_standard ?? null,
    price_multi3: row.price_multi3 ?? null,
    price_multi5: row.price_multi5 ?? null,
    live_start_at: row.live_start_at,
    live_end_at: row.live_end_at,
    replay_available_until: row.replay_available_until,
    thumbnail_url: row.thumbnail_url,
    showOnWeb: row.show_on_web !== false,
    showOnKiosk: row.show_on_kiosk !== false,
  };
}

function kioskStatusLabel(status: EventStatus): string {
  if (status === "upcoming") return "Удахгүй";
  if (status === "live") return "Явагдаж байна";
  return "Дууссан";
}

const REDISCOVER_GRACE_MS = 10 * 60 * 1000;

export default function EventDetail() {
  const { id } = useParams<{ id: string }>();
  const confirm = useConfirm();
  const [event, setEvent] = useState<EventRecord | null>(null);
  const [recordings, setRecordings] = useState<DbRecording[]>([]);
  const [tickets, setTickets] = useState<AdminTicketRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogCam, setDialogCam] = useState<number | null>(null);
  const [rediscovering, setRediscovering] = useState(false);
  const [rediscoverMsg, setRediscoverMsg] = useState<string | null>(null);
  const [endingLive, setEndingLive] = useState(false);
  const [endLiveMsg, setEndLiveMsg] = useState<string | null>(null);
  const [kioskSales, setKioskSales] = useState<AdminSellThroughEvent | null>(
    null,
  );

  const refresh = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    const [evRes, recRes, ticRes, kioskRes] = await Promise.all([
      api.admin.getEvent(id),
      api.admin.listEventRecordings(id),
      api.admin.listTickets({ eventId: id }),
      api.admin.kiosk.sellThrough("all"),
    ]);
    if (evRes.ok) setEvent(dbToRecord(evRes.data));
    
    if (recRes.ok) setRecordings(recRes.data);
    if (ticRes.ok) setTickets(ticRes.data);
    if (kioskRes.ok && kioskRes.data) {
      setKioskSales(
        kioskRes.data.events.find((e) => e.event_id === id) ?? null,
      );
    }
    setLoading(false);
  }, [id]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const stats = useMemo<Sales>(() => {
    let liveCount = 0;
    let replayCount = 0;
    let revenue = 0;
    for (const t of tickets) {
      if (t.status !== "paid") continue;
      if (t.ticket_type === "replay") replayCount += 1;
      else liveCount += 1;
      revenue += t.price;
    }
    return { liveCount, replayCount, revenue };
  }, [tickets]);

  const byCamera = useMemo(() => {
    const map = new Map<number, DbRecording>();
    for (const r of recordings) map.set(r.camera_number, r);
    return map;
  }, [recordings]);

  const onRediscover = useCallback(async () => {
    if (!id || rediscovering) return;
    setRediscovering(true);
    setRediscoverMsg(null);
    const res = await api.admin.rediscoverRecordings(id);
    setRediscovering(false);
    if (!res.ok) {
      setRediscoverMsg("Хайж чадсангүй. Дахин оролдоно уу.");
      return;
    }
    setRediscoverMsg(`${res.data.length}/4 камерын бичлэг олдлоо.`);
    void refresh();
  }, [id, rediscovering, refresh]);

  const onEndLive = useCallback(async () => {
    if (!id || endingLive) return;
    const ok = await confirm({
      title: "Шууд дамжуулалтыг зогсоох уу?",
      message: "Бүх камерын дамжуулалт зогсож, бичлэгүүд хаагдана. Үзэж байгаа хүмүүст тасарна.",
      confirmLabel: "Дамжуулалтыг зогсоох",
      cancelLabel: "Болих",
      variant: "danger",
    });
    if (!ok) return;
    setEndingLive(true);
    setEndLiveMsg(null);
    const res = await api.admin.endLive(id);
    setEndingLive(false);
    if (!res.ok) {
      setEndLiveMsg("Зогсоож чадсангүй. Дахин оролдоно уу.");
      return;
    }
    const { stop, recordings: discovered } = res.data;
    const parts: string[] = [];
    if (stop.stopped.length > 0) parts.push(`${stop.stopped.length} камер зогслоо`);
    if (stop.alreadyOffline.length > 0)
      parts.push(`${stop.alreadyOffline.length} өмнө нь зогссон байсан`);
    if (stop.failed.length > 0) parts.push(`${stop.failed.length} камер зогссонгүй`);
    setEndLiveMsg(
      `${parts.join(", ") || "Хийгдлээ"}. Бичлэг: ${discovered.length}/4 камер.`,
    );
    void refresh();
  }, [id, endingLive, refresh, confirm]);

  if (loading && !event) {
    return <LoadingState label="Арга хэмжээ уншиж байна…" />;
  }

  if (!event) {
    return (
      <EmptyState
        variant="error"
        title="Арга хэмжээ олдсонгүй"
        description="Устгагдсан эсвэл холбоос буруу байна."
        action={
          <Link
            to="/admin/events"
            className={ADMIN_BTN_CLS}
          >
            Арга хэмжээний жагсаалт
          </Link>
        }
      />
    );
  }

  const status = deriveEventStatus(event);
  const readyCount = new Set(recordings.filter((r) => r.status === "ready").map((r) => r.camera_number)).size;
  const kioskOnly = event.showOnKiosk && !event.showOnWeb;

  const label = kioskOnly ? kioskStatusLabel(status) : statusLabel[status];
  const cover = event.thumbnail_url || event.image;
  const pct = Math.round((kioskSales?.pct ?? 0) * 100);

  return (
    <>
      <PageHeader
        title={event.title}
        lead={fmtDate(event.start_time)}
        backTo="/admin/events"
        backLabel="Арга хэмжээ"
        badges={
          <>
            <span className={`${ADMIN_BADGE_CLS} ${status === "live" || status === "upcoming" ? ADMIN_BADGE_PAID_CLS : ""}`}>{label}</span>
            <span className={ADMIN_BADGE_CLS}>{kioskOnly ? "Киоск" : event.showOnKiosk ? "Онлайн ба киоск" : "Онлайн"}</span>
          </>
        }
      >
        {status === "live" && !kioskOnly && (
          <Link to="/watch" className={ADMIN_BTN_CLS}>
            Шууд үзэх
          </Link>
        )}
        <Link to={`/admin/events/${event.id}/edit`} className={`${ADMIN_BTN_CLS} ${ADMIN_BTN_PRIMARY_CLS}`}>
          Засах
        </Link>
      </PageHeader>

      <Stats
        items={
          kioskOnly
            ? [
                { label: "Зарсан тасалбар", value: String(kioskSales?.sold ?? 0), sub: `${kioskSales?.capacity ?? 0}-аас` },
                { label: "Зарагдсан хувь", value: `${pct}%` },
                { label: "Орлого", value: money(kioskSales?.revenue ?? 0) },
              ]
            : [
                { label: "Шууд үзэх тасалбар", value: String(stats.liveCount) },
                { label: "Нөхөж үзэх тасалбар", value: String(stats.replayCount) },
                { label: "Орлого", value: money(stats.revenue) },
                { label: "Бэлэн бичлэг", value: `${readyCount} / 4` },
              ]
        }
      />

      <div className="flex flex-col gap-5">
        <div className={cover ? "grid grid-cols-[minmax(0,1fr)_320px] gap-5 max-[980px]:grid-cols-1" : ""}>
          <Section title="Хуваарь">
            <DetailList
              rows={
                kioskOnly
                  ? [["Эхлэх", fmtDate(event.start_time)], ["Төлөв", label]]
                  : [
                      ["Шууд дамжуулалт эхлэх", fmtDate(event.live_start_at ?? event.start_time)],
                      ["Шууд дамжуулалт дуусах", event.live_end_at ? fmtDate(event.live_end_at) : "Оруулаагүй"],
                      ["Нөхөж үзэх боломжтой", event.replay_available_until ? `${fmtDate(event.replay_available_until)} хүртэл` : "Нөхөж үзэхгүй"],
                    ]
              }
            />
          </Section>
          {cover && (
            <img src={cover} alt="" className="block w-full self-start rounded-xl border border-[#e6e8ee] object-cover [aspect-ratio:16/9]" />
          )}
        </div>

        {kioskOnly && (
          <Section
            title="Тасалбарын төрлөөр"
            aside={
              <Link to="/admin/kiosk" className="text-[13.5px] font-medium text-[#2230C6]">
                Киоскийн тайлан
              </Link>
            }
          >
            {!kioskSales || kioskSales.zones.length === 0 ? (
              <p className="m-0 text-[14px] text-zinc-600">Тасалбарын төрөл алга. «Засах» дээр дарж нэмнэ үү.</p>
            ) : (
              <div className="-mx-4 overflow-x-auto">
                <table className={ADMIN_TABLE_CLS}>
                  <thead>
                    <tr>
                      <th>Төрөл</th>
                      <th className="!text-right">Үнэ</th>
                      <th className="!text-right">Зарсан</th>
                      <th className="!text-right">Орлого</th>
                    </tr>
                  </thead>
                  <tbody>
                    {kioskSales.zones.map((z) => (
                      <tr key={z.zone_id}>
                        <td>
                          <span className="mr-2 inline-block h-2.5 w-2.5 rounded-full align-middle" style={{ background: z.color || "#2230C6" }} aria-hidden="true" />
                          {z.name_mn}
                        </td>
                        <td className="!text-right tabular-nums">{money(z.price)}</td>
                        <td className="!text-right tabular-nums">
                          {z.sold} / {z.capacity}
                        </td>
                        <td className="!text-right tabular-nums">{money(z.revenue)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
        )}

        {!kioskOnly && (
          <Section title="Камерын бичлэг" hint="Тоглолт дууссанаас 10 минутын дараа автоматаар олдоно.">
            <ul className="m-0 list-none p-0">
              {[1, 2, 3, 4].map((cam) => {
                const rec = byCamera.get(cam);
                const state = recordingCameraStatus(event, rec);
                return (
                  <li key={cam} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-[#eceef3] py-3 first:pt-0 last:border-b-0 last:pb-0">
                    <span className="w-[90px] text-[14px] font-medium text-zinc-900">Камер {cam}</span>
                    <RecordingStatusBadge state={state} />
                    <span className="text-[13.5px] text-zinc-600">
                      {rec
                        ? `${fmtDuration(rec.duration_seconds)}${rec.recording_started_at ? `, ${fmtDate(rec.recording_started_at)} эхэлсэн` : ""}`
                        : state === "pending"
                          ? "Тоглолт дуусахыг хүлээж байна"
                          : "«Бичлэг дахин хайх» дарж шалгана уу"}
                    </span>
                  </li>
                );
              })}
            </ul>
            {(endLiveMsg || rediscoverMsg) && (
              <p className="m-0 text-[13.5px] text-zinc-800" role="status">
                {endLiveMsg ?? rediscoverMsg}
              </p>
            )}
            {canRediscover(event, readyCount) && (
              <div>
                <button type="button" onClick={onRediscover} disabled={rediscovering || endingLive} className={ADMIN_BTN_CLS}>
                  {rediscovering ? "Хайж байна…" : "Бичлэг дахин хайх"}
                </button>
              </div>
            )}
            <Disclosure title="Хөгжүүлэгчид зориулсан" note="ихэвчлэн хэрэггүй">
              <p className="m-0 text-[13.5px] text-zinc-600">Автоматаар олдоогүй бичлэгийг файлын замаар нь гараар нэмнэ.</p>
              <div className="flex flex-wrap gap-2">
                {[1, 2, 3, 4].map((cam) => (
                  <button key={cam} type="button" onClick={() => setDialogCam(cam)} className={`${ADMIN_BTN_CLS} ${ADMIN_BTN_SM_CLS}`}>
                    Камер {cam} нэмэх
                  </button>
                ))}
                {canRediscover(event, readyCount) && (
                  <button type="button" onClick={onEndLive} disabled={endingLive || rediscovering} className={`${ADMIN_BTN_CLS} ${ADMIN_BTN_SM_CLS}`}>
                    {endingLive ? "Зогсоож байна…" : "Дамжуулалтыг зогсоох"}
                  </button>
                )}
              </div>
              {recordings.map((r) => (
                <code key={r.id} className="block break-all text-[12.5px] text-zinc-600">
                  Камер {r.camera_number}: s3://{r.s3_bucket ?? "?"}/{r.master_playlist_path ?? "?"}
                </code>
              ))}
            </Disclosure>
          </Section>
        )}
      </div>

      <RecordingFormDialog
        open={dialogCam !== null}
        eventId={event.id}
        cameraNumber={dialogCam ?? 1}
        onClose={() => setDialogCam(null)}
        onCreated={() => {
          void refresh();
        }}
      />
    </>
  );
}

type CameraRecordingState = "ready" | "pending" | "not_found";

function recordingCameraStatus(
  event: EventRecord,
  rec: DbRecording | undefined,
): CameraRecordingState {
  if (rec) return "ready";
  if (!event.live_end_at) return "pending";
  const endMs = new Date(event.live_end_at).getTime();
  if (Number.isNaN(endMs)) return "pending";
  if (Date.now() < endMs + REDISCOVER_GRACE_MS) return "pending";
  return "not_found";
}

function canRediscover(event: EventRecord, readyCount: number): boolean {
  if (readyCount >= 4) return false;
  if (!event.live_end_at) return false;
  const endMs = new Date(event.live_end_at).getTime();
  if (Number.isNaN(endMs)) return false;
  return Date.now() >= endMs + REDISCOVER_GRACE_MS;
}

function RecordingStatusBadge({ state }: { state: CameraRecordingState }) {
  const label =
    state === "ready"
      ? "Бэлэн"
      : state === "pending"
        ? "Хүлээгдэж байна"
        : "Олдсонгүй";
  return (
    <span className={`${ADMIN_BADGE_CLS} ${state === "ready" ? ADMIN_BADGE_PAID_CLS : state === "pending" ? "" : ADMIN_BADGE_CANCELLED_CLS}`}>
      {label}
    </span>
  );
}

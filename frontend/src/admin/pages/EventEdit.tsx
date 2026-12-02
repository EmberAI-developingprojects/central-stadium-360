import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { deleteEvent, getAdminEvent, updateEvent } from "../../data/store";
import type { EventRecord } from "../../data/store";
import { useConfirm } from "../components/ConfirmDialog";
import { EmptyState } from "../components/EmptyState";
import EventFields from "../components/EventFields";
import { focusFirstError, FormBar, PageHeader } from "../components/Form";
import { LoadingState } from "../components/Skeleton";
import { useToast } from "../components/Toast";
import { applyDraft, EMPTY_DRAFT, toDraft, validateDraft, type EventDraft, type EventErrors } from "../lib/event-draft";
import { blankZoneDrafts, hasSellableZone, loadZoneDrafts, saveZoneDrafts, zoneDraftsProblem, type ZoneDraft } from "../lib/kiosk-zones";
import { ADMIN_BADGE_CLS, ADMIN_BTN_CLS, ADMIN_BTN_DANGER_CLS, ADMIN_BTN_GHOST_CLS, ADMIN_BTN_PRIMARY_CLS } from "../_adminStyles";

export default function EventEdit() {
  const { id = "" } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const toast = useToast();

  const [event, setEvent] = useState<EventRecord | null>(null);
  const [original, setOriginal] = useState<EventDraft>(EMPTY_DRAFT);
  const [draft, setDraft] = useState<EventDraft>(EMPTY_DRAFT);
  const [loaded, setLoaded] = useState(false);
  const [zones, setZones] = useState<ZoneDraft[]>(blankZoneDrafts);
  const [zonesLoaded, setZonesLoaded] = useState(false);
  const [deletedZoneIds, setDeletedZoneIds] = useState<string[]>([]);
  const [errors, setErrors] = useState<EventErrors>({});
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getAdminEvent(id).then((e) => {
      if (e) {
        setEvent(e);
        setOriginal(toDraft(e));
        setDraft(toDraft(e));
      }
      setLoaded(true);
    });
    loadZoneDrafts(id)
      .then((z) => {
        setZones(z);
        setZonesLoaded(true);
      })
      .catch(() => setZonesLoaded(false));
  }, [id]);

  if (!loaded) return <LoadingState label="Арга хэмжээ уншиж байна…" />;
  if (!event) {
    return (
      <EmptyState
        variant="error"
        title="Арга хэмжээ олдсонгүй"
        description="Устгагдсан эсвэл холбоос буруу байна."
        action={
          <Link to="/admin/events" className={ADMIN_BTN_CLS}>
            Арга хэмжээний жагсаалт
          </Link>
        }
      />
    );
  }

  const web = !!event.showOnWeb;
  const kiosk = !!event.showOnKiosk;

  const onChange = (p: Partial<EventDraft>) => {
    setDraft((d) => ({ ...d, ...p }));
    setErrors((e) => {
      const next = { ...e };
      for (const k of Object.keys(p)) delete next[k as keyof EventErrors];
      return next;
    });
  };

  const onZones = (next: ZoneDraft[]) => {
    const kept = new Set(next.map((z) => z.id).filter(Boolean));
    const removed = zones.filter((z) => z.id && !kept.has(z.id)).map((z) => z.id);
    if (removed.length > 0) setDeletedZoneIds((ids) => Array.from(new Set([...ids, ...removed])));
    setZones(next);
    setErrors((x) => ({ ...x, zones: undefined }));
  };

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError("");
    const found = validateDraft(draft, web);
    // Online events may be marked for the kiosk without ever having its tickets.
    const neverSold = web && zones.every((z) => !z.id && z.capacity === 0);
    if (kiosk) {
      const problem = !zonesLoaded
        ? "Тасалбарын төрлүүд ачаалагдсангүй. Хуудсыг дахин ачаална уу."
        : hasSellableZone(zones)
          ? zoneDraftsProblem(zones)
          : neverSold
            ? null
            : "Дор хаяж нэг төрөлд нэр болон зарах тоо оруулна уу.";
      if (problem) found.zones = problem;
    }
    for (const k of Object.keys(found) as (keyof EventErrors)[]) if (!found[k]) delete found[k];
    setErrors(found);
    if (Object.keys(found).length > 0) {
      setFormError("Улаанаар тэмдэглэсэн талбаруудыг засна уу.");
      focusFirstError();
      return;
    }
    setBusy(true);
    try {
      await updateEvent(id, applyDraft(event, original, draft));
      if (kiosk) {
        try {
          await saveZoneDrafts(id, zones, deletedZoneIds);
          setDeletedZoneIds([]);
        } catch (zoneErr) {
          setDeletedZoneIds([]);
          loadZoneDrafts(id)
            .then(setZones)
            .catch(() => setZonesLoaded(false));
          throw zoneErr;
        }
      }
      toast.success("Өөрчлөлт хадгалагдлаа.");
      navigate(`/admin/events/${id}`);
    } catch (err) {
      setFormError(`Хадгалж чадсангүй: ${(err as Error).message || "дахин оролдоно уу."}`);
    } finally {
      setBusy(false);
    }
  };

  const onDelete = async () => {
    const ok = await confirm({
      title: "Арга хэмжээг устгах уу?",
      message: (
        <>
          <strong className="font-semibold text-zinc-900">«{event.title}»</strong> бүх захиалга, тасалбарын хамт
          устгагдана. Буцаах боломжгүй.
        </>
      ),
      confirmLabel: "Арга хэмжээг устгах",
      cancelLabel: "Болих",
      variant: "danger",
    });
    if (!ok) return;
    try {
      await deleteEvent(id);
      toast.success(`«${event.title}» устлаа.`);
      navigate("/admin/events");
    } catch (e) {
      toast.error(`Устгаж чадсангүй: ${(e as Error).message}`);
    }
  };

  return (
    <>
      <PageHeader
        title="Арга хэмжээ засах"
        lead={event.title}
        backTo={`/admin/events/${id}`}
        backLabel="Арга хэмжээ рүү буцах"
        badges={
          <>
            {web && <span className={ADMIN_BADGE_CLS}>Онлайн</span>}
            {kiosk && <span className={ADMIN_BADGE_CLS}>Киоск</span>}
          </>
        }
      />
      <form onSubmit={onSubmit} noValidate className="max-w-[860px]">
        <EventFields
          draft={draft}
          errors={errors}
          onChange={onChange}
          web={web}
          kiosk={kiosk}
          zones={zones}
          onZones={onZones}
          disabled={busy}
        />
        <FormBar error={formError}>
          <button type="submit" className={`${ADMIN_BTN_CLS} ${ADMIN_BTN_PRIMARY_CLS}`} disabled={busy}>
            {busy ? "Хадгалж байна…" : "Өөрчлөлтийг хадгалах"}
          </button>
          <Link to={`/admin/events/${id}`} className={`${ADMIN_BTN_CLS} ${ADMIN_BTN_GHOST_CLS}`}>
            Болих
          </Link>
          <button type="button" className={`${ADMIN_BTN_CLS} ${ADMIN_BTN_DANGER_CLS} ml-auto max-[640px]:ml-0`} onClick={onDelete} disabled={busy}>
            Арга хэмжээг устгах
          </button>
        </FormBar>
      </form>
    </>
  );
}

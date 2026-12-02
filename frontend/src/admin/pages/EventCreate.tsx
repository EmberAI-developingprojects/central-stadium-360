import { useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { createEvent, deleteEvent } from "../../data/store";
import EventFields from "../components/EventFields";
import { focusFirstError, FormBar, PageHeader } from "../components/Form";
import { useToast } from "../components/Toast";
import { draftToEvent, EMPTY_DRAFT, validateDraft, type EventDraft, type EventErrors } from "../lib/event-draft";
import { blankZoneDrafts, hasSellableZone, saveZoneDrafts, zoneDraftsProblem, type ZoneDraft } from "../lib/kiosk-zones";
import { ADMIN_BTN_CLS, ADMIN_BTN_GHOST_CLS, ADMIN_BTN_PRIMARY_CLS } from "../_adminStyles";

export default function EventCreate() {
  const navigate = useNavigate();
  const toast = useToast();
  const { channel } = useParams<{ channel: string }>();
  const web = channel === "web";
  const kiosk = channel === "kiosk";

  const [draft, setDraft] = useState<EventDraft>(EMPTY_DRAFT);
  const [zones, setZones] = useState<ZoneDraft[]>(blankZoneDrafts);
  const [errors, setErrors] = useState<EventErrors>({});
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);

  if (!web && !kiosk) return <Navigate to="/admin/events/new" replace />;

  const onChange = (p: Partial<EventDraft>) => {
    setDraft((d) => ({ ...d, ...p }));
    setErrors((e) => {
      const next = { ...e };
      for (const k of Object.keys(p)) delete next[k as keyof EventErrors];
      return next;
    });
  };

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError("");
    const found = validateDraft(draft, web);
    if (kiosk) {
      const problem = hasSellableZone(zones)
        ? zoneDraftsProblem(zones)
        : "Дор хаяж нэг төрөлд нэр болон зарах тоо оруулна уу.";
      if (problem) found.zones = problem;
    }
    setErrors(found);
    if (Object.keys(found).length > 0) {
      setFormError("Улаанаар тэмдэглэсэн талбаруудыг засна уу.");
      focusFirstError();
      return;
    }

    setBusy(true);
    try {
      const v = draftToEvent(draft, web);
      const created = await createEvent({
        ...v,
        desc: v.desc || undefined,
        titleEn: v.titleEn || undefined,
        descEn: v.descEn || undefined,
        base: v.price_standard ?? 0,
        live_price: v.price_standard ?? 0,
        live_start_at: v.start_time,
        thumbnail_url: v.image || null,
        image: v.image || undefined,
        showOnWeb: web,
        showOnKiosk: kiosk,
      });
      if (created.showOnWeb !== web || created.showOnKiosk !== kiosk) {
        await deleteEvent(created.id).catch(() => undefined);
        setFormError("Серверийн хувилбар хуучин тул хадгалж чадсангүй. Хөгжүүлэгчид мэдэгдэнэ үү.");
        return;
      }
      if (kiosk) {
        try {
          await saveZoneDrafts(created.id, zones);
        } catch (zoneErr) {
          toast.error(`Арга хэмжээ үүссэн, харин тасалбарын төрөл хадгалагдсангүй: ${(zoneErr as Error).message}`);
          navigate(`/admin/events/${created.id}/edit`);
          return;
        }
      }
      toast.success("Арга хэмжээ үүслээ.");
      navigate(`/admin/events/${created.id}`);
    } catch (err) {
      setFormError(`Үүсгэж чадсангүй: ${(err as Error).message || "дахин оролдоно уу."}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        title={web ? "Шинэ онлайн арга хэмжээ" : "Шинэ киоскийн арга хэмжээ"}
        lead={
          web
            ? "Сайт дээр гарч, шууд болон нөхөж үзэх тасалбар зарагдана."
            : "Цэнгэлдэх дээрх киоск дээр гарч, газар дээр нь тасалбар зарагдана."
        }
        backTo="/admin/events/new"
        backLabel="Төрөл солих"
      />
      <form onSubmit={onSubmit} noValidate className="max-w-[860px]">
        <EventFields
          draft={draft}
          errors={errors}
          onChange={onChange}
          web={web}
          kiosk={kiosk}
          zones={zones}
          onZones={(z) => {
            setZones(z);
            setErrors((x) => ({ ...x, zones: undefined }));
          }}
          disabled={busy}
        />
        <FormBar error={formError}>
          <button type="submit" className={`${ADMIN_BTN_CLS} ${ADMIN_BTN_PRIMARY_CLS}`} disabled={busy}>
            {busy ? "Үүсгэж байна…" : "Арга хэмжээ үүсгэх"}
          </button>
          <Link to="/admin/events" className={`${ADMIN_BTN_CLS} ${ADMIN_BTN_GHOST_CLS}`}>
            Болих
          </Link>
        </FormBar>
      </form>
    </>
  );
}

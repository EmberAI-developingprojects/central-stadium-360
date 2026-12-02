import { useEffect, useState } from "react";
import { listAdminHistoryFigures, newHistoryFigure, saveHistoryFigures } from "../../data/history";
import type { HistoryFigure } from "../../data/history";
import { useConfirm } from "../components/ConfirmDialog";
import { useToast } from "../components/Toast";
import { EmptyState } from "../components/EmptyState";
import { Columns, Disclosure, focusFirstError, ImageField, Modal, PageHeader, TextArea, TextField } from "../components/Form";
import { SkeletonCardList } from "../components/Skeleton";
import { ADMIN_BTN_CLS, ADMIN_BTN_DANGER_CLS, ADMIN_BTN_PRIMARY_CLS, ADMIN_BTN_SM_CLS } from "../_adminStyles";

const DEFAULT_ROLE = "Захирал";

const yearsText = (f: HistoryFigure) =>
  f.yearStart ? `${f.yearStart} – ${f.yearEnd || "одоо"}` : "он оруулаагүй";

export default function HistoryAdmin() {
  const toast = useToast();
  const confirm = useConfirm();
  const [items, setItems] = useState<HistoryFigure[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<{ figure: HistoryFigure; isNew: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  // Saving replaces the whole list, so a failed load must never look empty.
  const load = () => {
    setFailed(false);
    listAdminHistoryFigures().then(setItems).catch(() => setFailed(true));
  };
  useEffect(load, []);

  const save = async (next: HistoryFigure[], done: string) => {
    setBusy(true);
    try {
      setItems(await saveHistoryFigures(next));
      toast.success(done);
      setEditing(null);
    } catch (e) {
      toast.error(`Хадгалж чадсангүй: ${(e as Error).message || "дахин оролдоно уу."}`);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (f: HistoryFigure) => {
    if (!items) return;
    const ok = await confirm({
      title: "Захирлыг устгах уу?",
      message: `«${f.name || "Нэргүй"}» сайтын түүх хэсгээс устна. Буцаах боломжгүй.`,
      confirmLabel: "Устгах",
      cancelLabel: "Болих",
      variant: "danger",
    });
    if (ok) await save(items.filter((x) => x.id !== f.id), "Устлаа.");
  };

  const add = () => setEditing({ figure: { ...newHistoryFigure(), role: DEFAULT_ROLE }, isNew: true });

  return (
    <>
      <PageHeader title="Үе үеийн захирлууд" lead="Сайтын түүх хэсэгт харагдах хүмүүс.">
        {items && (
          <button type="button" className={`${ADMIN_BTN_CLS} ${ADMIN_BTN_PRIMARY_CLS}`} onClick={add} disabled={busy}>
            Захирал нэмэх
          </button>
        )}
      </PageHeader>

      {failed ? (
        <EmptyState
          variant="error"
          title="Ачаалж чадсангүй"
          description="Интернэт холболтоо шалгаад дахин оролдоно уу."
          action={
            <button type="button" className={ADMIN_BTN_CLS} onClick={load}>
              Дахин ачаалах
            </button>
          }
        />
      ) : !items ? (
        <SkeletonCardList rows={4} />
      ) : items.length === 0 ? (
        <EmptyState title="Хэн ч бүртгэгдээгүй" description="Эхний хүнээ нэмээрэй." />
      ) : (
        <ul className="m-0 list-none overflow-hidden rounded-xl border border-[#e6e8ee] bg-white p-0">
          {items.map((f) => (
            <li key={f.id} className="flex items-center gap-4 border-b border-[#eceef3] px-5 py-3.5 last:border-b-0 max-[640px]:flex-wrap max-[640px]:px-4">
              {f.image ? (
                <img src={f.image} alt="" className="h-12 w-12 shrink-0 rounded-full object-cover" />
              ) : (
                <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-[#E4E7FA] text-[15px] font-semibold text-[#1A26A0]" aria-hidden="true">
                  {(f.name || "?").slice(0, 1)}
                </span>
              )}
              <div className="min-w-0 flex-1">
                <div className="truncate text-[14.5px] font-medium text-zinc-900">{f.name || "Нэргүй"}</div>
                <div className="mt-0.5 truncate text-[13px] text-zinc-600">
                  {f.role || DEFAULT_ROLE}, {yearsText(f)}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2 max-[640px]:w-full max-[640px]:[&>*]:grow">
                <button type="button" className={`${ADMIN_BTN_CLS} ${ADMIN_BTN_SM_CLS}`} onClick={() => setEditing({ figure: { ...f, role: f.role || DEFAULT_ROLE }, isNew: false })} disabled={busy} aria-label={`${f.name}: засах`}>
                  Засах
                </button>
                <button type="button" className={`${ADMIN_BTN_CLS} ${ADMIN_BTN_SM_CLS} ${ADMIN_BTN_DANGER_CLS}`} onClick={() => void remove(f)} disabled={busy} aria-label={`${f.name}: устгах`}>
                  Устгах
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {editing && items && (
        <FigureDialog
          key={editing.figure.id}
          figure={editing.figure}
          isNew={editing.isNew}
          busy={busy}
          onClose={() => setEditing(null)}
          onSave={(next) =>
            void save(
              editing.isNew ? [...items, next] : items.map((x) => (x.id === next.id ? next : x)),
              editing.isNew ? "Нэмэгдлээ." : "Өөрчлөлт хадгалагдлаа.",
            )
          }
        />
      )}
    </>
  );
}

function FigureDialog({
  figure,
  isNew,
  busy,
  onSave,
  onClose,
}: {
  figure: HistoryFigure;
  isNew: boolean;
  busy: boolean;
  onSave: (next: HistoryFigure) => void;
  onClose: () => void;
}) {
  const confirm = useConfirm();
  const [draft, setDraft] = useState(figure);
  const [dirty, setDirty] = useState(false);
  const [errors, setErrors] = useState<{ name?: string; yearStart?: string; yearEnd?: string }>({});
  const patch = (p: Partial<HistoryFigure>) => {
    setDraft((d) => ({ ...d, ...p }));
    setErrors({});
    setDirty(true);
  };
  const hasEnglish = !!(figure.nameEn || figure.roleEn || figure.bioEn);

  const close = async () => {
    if (
      dirty &&
      !(await confirm({
        title: "Хадгалахгүй хаах уу?",
        message: "Таны хийсэн өөрчлөлт алга болно.",
        confirmLabel: "Хадгалахгүй хаах",
        cancelLabel: "Үргэлжлүүлж засах",
        variant: "warning",
      }))
    )
      return;
    onClose();
  };

  const submit = () => {
    const found: typeof errors = {};
    const year = /^\d{4}$/;
    if (!draft.name.trim()) found.name = "Нэрийг оруулна уу.";
    if (draft.yearStart !== figure.yearStart && draft.yearStart.trim() && !year.test(draft.yearStart.trim())) found.yearStart = "Жилийг 4 оронтой тоогоор, жишээ нь 1998.";
    if (draft.yearEnd !== figure.yearEnd && draft.yearEnd.trim() && !year.test(draft.yearEnd.trim())) found.yearEnd = "Жилийг 4 оронтой тоогоор, жишээ нь 2004.";
    if (!found.yearStart && !found.yearEnd && draft.yearStart && draft.yearEnd && draft.yearEnd < draft.yearStart)
      found.yearEnd = "Дууссан жил эхэлсэн жилээс өмнө байна.";
    setErrors(found);
    if (Object.keys(found).length > 0) return focusFirstError();
    onSave({ ...draft, name: draft.name.trim(), yearStart: draft.yearStart.trim(), yearEnd: draft.yearEnd.trim() });
  };

  return (
    <Modal
      title={isNew ? "Захирал нэмэх" : "Мэдээлэл засах"}
      width={680}
      busy={busy}
      onClose={() => void close()}
      footer={
        <>
          <button type="button" className={ADMIN_BTN_CLS} onClick={() => void close()} disabled={busy}>
            Болих
          </button>
          <button type="button" className={`${ADMIN_BTN_CLS} ${ADMIN_BTN_PRIMARY_CLS}`} onClick={submit} disabled={busy}>
            {busy ? "Хадгалж байна…" : isNew ? "Нэмэх" : "Өөрчлөлтийг хадгалах"}
          </button>
        </>
      }
    >
      <TextField label="Овог нэр" required value={draft.name} onChange={(name) => patch({ name })} error={errors.name} placeholder="Жишээ: Б. Бат" />
      <TextField label="Албан тушаал" value={draft.role} onChange={(role) => patch({ role })} />
      <Columns>
        <TextField label="Ажилласан: эхэлсэн жил" inputMode="numeric" value={draft.yearStart} onChange={(yearStart) => patch({ yearStart })} error={errors.yearStart} placeholder="1998" />
        <TextField label="Ажилласан: дууссан жил" inputMode="numeric" value={draft.yearEnd} onChange={(yearEnd) => patch({ yearEnd })} error={errors.yearEnd} placeholder="2004" hint="Одоо ажиллаж байгаа бол хоосон үлдээнэ." />
      </Columns>
      <ImageField label="Хөрөг зураг" value={draft.image} onChange={(image) => patch({ image })} ratio="3 / 4" maxWidth={180} disabled={busy} />
      <TextArea label="Намтар" value={draft.bio} onChange={(bio) => patch({ bio })} rows={6} />
      <Disclosure title="Англи орчуулга" note={hasEnglish ? "бөглөсөн" : "заавал биш"} defaultOpen={hasEnglish}>
        <Columns>
          <TextField label="Овог нэр, англиар" value={draft.nameEn} onChange={(nameEn) => patch({ nameEn })} />
          <TextField label="Албан тушаал, англиар" value={draft.roleEn} onChange={(roleEn) => patch({ roleEn })} />
        </Columns>
        <TextArea label="Намтар, англиар" value={draft.bioEn} onChange={(bioEn) => patch({ bioEn })} rows={6} />
      </Disclosure>
    </Modal>
  );
}

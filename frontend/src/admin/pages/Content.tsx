import { useEffect, useState, type ReactNode } from "react";
import { Editor } from "@tinymce/tinymce-react";
import "../lib/tinymce-setup";
import { getHomeContent, updateHomeContent } from "../../data/store";
import { api } from "../../lib/api";
import { useToast } from "../components/Toast";
import { useConfirm } from "../components/ConfirmDialog";
import { EmptyState } from "../components/EmptyState";
import { Disclosure, Field, focusFirstError, ImageField, Modal, PageHeader, TextField } from "../components/Form";
import { SkeletonCardList } from "../components/Skeleton";
import { dateText } from "../lib/dates";
import type { HomeContent, NewsItem, Partner } from "../../data/store";
import {
  ADMIN_BADGE_CLS,
  ADMIN_BADGE_FEATURED_CLS,
  ADMIN_BTN_CLS,
  ADMIN_BTN_DANGER_CLS,
  ADMIN_BTN_PRIMARY_CLS,
  ADMIN_BTN_SM_CLS,
  ADMIN_TABS_CLS,
} from "../_adminStyles";

type Tab = "news" | "partners";
type Editing = { tab: "news"; item: NewsItem; isNew: boolean } | { tab: "partners"; item: Partner; isNew: boolean };

const randomId = (prefix: string) => `${prefix}-${Math.random().toString(36).slice(2, 9)}`;

const newNews = (): NewsItem => ({
  id: randomId("news"),
  label: "Мэдээ",
  title: "",
  body: "",
  image: "",
  featured: false,
  blocks: [],
  createdAt: new Date().toISOString(),
  sortOrder: 0,
  labelEn: "",
  titleEn: "",
  bodyEn: "",
});

const newPartner = (): Partner => ({ id: randomId("partner"), image: "", alt: "", href: "" });

export default function Content() {
  const toast = useToast();
  const confirm = useConfirm();
  const [tab, setTab] = useState<Tab>("news");
  const [content, setContent] = useState<HomeContent | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setFailed(false);
    // Saving replaces the whole list, so never edit on top of a failed load:
    // an empty fallback would wipe what is stored.
    const probe = await api.getHomeContent(true);
    const next = probe.ok ? await getHomeContent(true) : null;
    if (!probe.ok || !next || next.news.length !== probe.data.news.length) {
      setContent(null);
      return setFailed(true);
    }
    setContent(next);
  };

  useEffect(() => {
    void load();
  }, []);

  const save = async (next: Partial<Pick<HomeContent, "news" | "partners">>, done: string) => {
    if (!content) return false;
    setBusy(true);
    try {
      await updateHomeContent(next);
      toast.success(done);
      // Row ids change on save, so always continue from what is stored.
      await load();
      return true;
    } catch (e) {
      toast.error(`Хадгалж чадсангүй: ${(e as Error).message || "дахин оролдоно уу."}`);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const saveNews = async (item: NewsItem, isNew: boolean) => {
    if (!content) return;
    const news = isNew ? [...content.news, item] : content.news.map((n) => (n.id === item.id ? item : n));
    if (await save({ news }, isNew ? "Мэдээ нэмэгдлээ." : "Мэдээ хадгалагдлаа.")) setEditing(null);
  };

  const savePartner = async (item: Partner, isNew: boolean) => {
    if (!content) return;
    const partners = isNew ? [...content.partners, item] : content.partners.map((p) => (p.id === item.id ? item : p));
    if (await save({ partners }, isNew ? "Хамтрагч нэмэгдлээ." : "Хамтрагч хадгалагдлаа.")) setEditing(null);
  };

  const removeNews = async (item: NewsItem) => {
    if (!content) return;
    const ok = await confirm({
      title: "Мэдээг устгах уу?",
      message: `«${item.title || "Гарчиггүй мэдээ"}» сайтаас устна. Буцаах боломжгүй.`,
      confirmLabel: "Мэдээг устгах",
      cancelLabel: "Болих",
      variant: "danger",
    });
    if (ok && (await save({ news: content.news.filter((n) => n.id !== item.id) }, "Мэдээ устлаа."))) setEditing(null);
  };

  const removePartner = async (item: Partner) => {
    if (!content) return;
    const ok = await confirm({
      title: "Хамтрагчийг устгах уу?",
      message: `«${item.alt || "Нэргүй хамтрагч"}» нүүр хуудаснаас устна. Буцаах боломжгүй.`,
      confirmLabel: "Хамтрагчийг устгах",
      cancelLabel: "Болих",
      variant: "danger",
    });
    if (ok && (await save({ partners: content.partners.filter((p) => p.id !== item.id) }, "Хамтрагч устлаа.")))
      setEditing(null);
  };

  const feature = (item: NewsItem) =>
    content &&
    save(
      { news: content.news.map((n) => ({ ...n, featured: n.id === item.id })) },
      "Нүүр хуудасны онцлох мэдээ солигдлоо.",
    );

  const add = () =>
    setEditing(
      tab === "news"
        ? { tab: "news", item: newNews(), isNew: true }
        : { tab: "partners", item: newPartner(), isNew: true },
    );
  const addLabel = tab === "news" ? "Мэдээ нэмэх" : "Хамтрагч нэмэх";

  return (
    <>
      <PageHeader title="Мэдээ ба хамтрагч" lead="Сайтын нүүр хуудсанд харагдах мэдээ, хамтрагч байгууллагууд.">
        {content && (
          <button type="button" className={`${ADMIN_BTN_CLS} ${ADMIN_BTN_PRIMARY_CLS}`} onClick={add} disabled={busy}>
            {addLabel}
          </button>
        )}
      </PageHeader>

      {failed ? (
        <EmptyState
          variant="error"
          title="Ачаалж чадсангүй"
          description="Интернэт холболтоо шалгаад дахин оролдоно уу."
          action={
            <button type="button" className={ADMIN_BTN_CLS} onClick={() => void load()}>
              Дахин ачаалах
            </button>
          }
        />
      ) : !content ? (
        <SkeletonCardList rows={5} />
      ) : (
        <>
          <div className={ADMIN_TABS_CLS}>
            <button type="button" className={tab === "news" ? "is-active" : undefined} onClick={() => setTab("news")}>
              Мэдээ ({content.news.length})
            </button>
            <button type="button" className={tab === "partners" ? "is-active" : undefined} onClick={() => setTab("partners")}>
              Хамтрагч ({content.partners.length})
            </button>
          </div>

          {content[tab].length === 0 ? (
            <EmptyState
              title={tab === "news" ? "Мэдээ алга" : "Хамтрагч алга"}
              description={tab === "news" ? "Эхний мэдээгээ нэмээрэй." : "Эхний хамтрагчаа нэмээрэй."}
              action={
                <button type="button" className={`${ADMIN_BTN_CLS} ${ADMIN_BTN_PRIMARY_CLS}`} onClick={add}>
                  {addLabel}
                </button>
              }
            />
          ) : (
            <ul className="m-0 list-none overflow-hidden rounded-xl border border-[#e6e8ee] bg-white p-0">
              {tab === "news"
                ? // Stored oldest first; shown newest first.
                  [...content.news].reverse().map((n) => (
                    <Row
                      key={n.id}
                      image={n.image}
                      title={n.title || "Гарчиггүй мэдээ"}
                      meta={[n.label, n.createdAt && dateText(new Date(n.createdAt))].filter(Boolean).join(", ")}
                      badge={n.featured ? <span className={`${ADMIN_BADGE_CLS} ${ADMIN_BADGE_FEATURED_CLS}`}>Онцлох</span> : null}
                    >
                      {!n.featured && (
                        <button type="button" className={`${ADMIN_BTN_CLS} ${ADMIN_BTN_SM_CLS}`} disabled={busy} onClick={() => void feature(n)} title="Нүүр хуудасны хамгийн том мэдээ болгох">
                          Онцлох болгох
                        </button>
                      )}
                      <button type="button" className={`${ADMIN_BTN_CLS} ${ADMIN_BTN_SM_CLS}`} disabled={busy} onClick={() => setEditing({ tab: "news", item: n, isNew: false })} aria-label={`«${n.title}» мэдээг засах`}>
                        Засах
                      </button>
                      <button type="button" className={`${ADMIN_BTN_CLS} ${ADMIN_BTN_SM_CLS} ${ADMIN_BTN_DANGER_CLS}`} disabled={busy} onClick={() => void removeNews(n)} aria-label={`«${n.title}» мэдээг устгах`}>
                        Устгах
                      </button>
                    </Row>
                  ))
                : content.partners.map((p) => (
                    <Row key={p.id} image={p.image} contain title={p.alt || "Нэргүй хамтрагч"} meta={p.href || "Веб хаяггүй"}>
                      <button type="button" className={`${ADMIN_BTN_CLS} ${ADMIN_BTN_SM_CLS}`} disabled={busy} onClick={() => setEditing({ tab: "partners", item: p, isNew: false })} aria-label={`«${p.alt}» хамтрагчийг засах`}>
                        Засах
                      </button>
                      <button type="button" className={`${ADMIN_BTN_CLS} ${ADMIN_BTN_SM_CLS} ${ADMIN_BTN_DANGER_CLS}`} disabled={busy} onClick={() => void removePartner(p)} aria-label={`«${p.alt}» хамтрагчийг устгах`}>
                        Устгах
                      </button>
                    </Row>
                  ))}
            </ul>
          )}
        </>
      )}

      {editing?.tab === "news" && (
        <NewsDialog
          key={editing.item.id}
          item={editing.item}
          isNew={editing.isNew}
          busy={busy}
          onSave={saveNews}
          onClose={() => setEditing(null)}
        />
      )}
      {editing?.tab === "partners" && (
        <PartnerDialog
          key={editing.item.id}
          item={editing.item}
          isNew={editing.isNew}
          busy={busy}
          onSave={savePartner}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}

function Row({
  image,
  contain,
  title,
  meta,
  badge,
  children,
}: {
  image?: string;
  contain?: boolean;
  title: string;
  meta?: string;
  badge?: ReactNode;
  children: ReactNode;
}) {
  return (
    <li className="flex items-center gap-4 border-b border-[#eceef3] px-5 py-3.5 last:border-b-0 max-[760px]:flex-wrap max-[760px]:px-4">
      {image ? (
        <img src={image} alt="" loading="lazy" className={`h-12 w-[72px] shrink-0 rounded-md border border-[#eceef3] bg-[#f6f7fa] ${contain ? "object-contain" : "object-cover"}`} />
      ) : (
        <span className="grid h-12 w-[72px] shrink-0 place-items-center rounded-md bg-[#f1f3f8] text-[11.5px] text-zinc-600">Зураггүй</span>
      )}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-[14.5px] font-medium text-zinc-900">{title}</span>
          {badge}
        </div>
        {meta && <div className="mt-0.5 truncate text-[13px] text-zinc-600">{meta}</div>}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2 max-[760px]:w-full max-[760px]:[&>*]:grow">{children}</div>
    </li>
  );
}

function useDiscardGuard(dirty: boolean, onClose: () => void) {
  const confirm = useConfirm();
  return async () => {
    if (dirty) {
      const ok = await confirm({
        title: "Хадгалахгүй хаах уу?",
        message: "Таны хийсэн өөрчлөлт алга болно.",
        confirmLabel: "Хадгалахгүй хаах",
        cancelLabel: "Үргэлжлүүлж засах",
        variant: "warning",
      });
      if (!ok) return;
    }
    onClose();
  };
}

function NewsDialog({
  item,
  isNew,
  busy,
  onSave,
  onClose,
}: {
  item: NewsItem;
  isNew: boolean;
  busy: boolean;
  onSave: (item: NewsItem, isNew: boolean) => Promise<void>;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(item);
  const [dirty, setDirty] = useState(false);
  const [titleError, setTitleError] = useState("");
  const close = useDiscardGuard(dirty, onClose);
  const patch = (p: Partial<NewsItem>) => {
    setDraft((d) => ({ ...d, ...p }));
    setDirty(true);
  };
  const hasEnglish = !!(item.titleEn || item.bodyEn || item.labelEn);

  const submit = () => {
    if (!draft.title.trim()) {
      setTitleError("Гарчиг оруулна уу.");
      focusFirstError();
      return;
    }
    void onSave({ ...draft, title: draft.title.trim() }, isNew);
  };

  return (
    <Modal
      title={isNew ? "Мэдээ нэмэх" : "Мэдээ засах"}
      width={920}
      busy={busy}
      onClose={() => void close()}
      footer={
        <>
          <button type="button" className={ADMIN_BTN_CLS} onClick={() => void close()} disabled={busy}>
            Болих
          </button>
          <button type="button" className={`${ADMIN_BTN_CLS} ${ADMIN_BTN_PRIMARY_CLS}`} onClick={submit} disabled={busy}>
            {busy ? "Хадгалж байна…" : isNew ? "Мэдээг нийтлэх" : "Өөрчлөлтийг хадгалах"}
          </button>
        </>
      }
    >
      <TextField
        label="Гарчиг"
        required
        value={draft.title}
        onChange={(title) => {
          setTitleError("");
          patch({ title });
        }}
        error={titleError}
      />
      <TextField label="Ангилал" value={draft.label} onChange={(label) => patch({ label })} hint="Гарчгийн дээр жижгээр харагдана. Жишээ: Мэдээ, Спорт." />
      <ImageField label="Зураг" value={draft.image} onChange={(image) => patch({ image })} maxWidth={360} ratio="4 / 3" disabled={busy} />
      <Field label="Агуулга">{() => <TinyEditor value={draft.body || ""} onChange={(body) => patch({ body, blocks: [] })} initial={item.body || ""} />}</Field>
      <Disclosure title="Англи орчуулга" note={hasEnglish ? "бөглөсөн" : "заавал биш"} defaultOpen={hasEnglish}>
        <TextField label="Гарчиг, англиар" value={draft.titleEn || ""} onChange={(titleEn) => patch({ titleEn })} />
        <TextField label="Ангилал, англиар" value={draft.labelEn || ""} onChange={(labelEn) => patch({ labelEn })} />
        <Field label="Агуулга, англиар">
          {() => <TinyEditor value={draft.bodyEn || ""} onChange={(bodyEn) => patch({ bodyEn })} initial={item.bodyEn || ""} />}
        </Field>
      </Disclosure>
    </Modal>
  );
}

function PartnerDialog({
  item,
  isNew,
  busy,
  onSave,
  onClose,
}: {
  item: Partner;
  isNew: boolean;
  busy: boolean;
  onSave: (item: Partner, isNew: boolean) => Promise<void>;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(item);
  const [dirty, setDirty] = useState(false);
  const [errors, setErrors] = useState<{ alt?: string; image?: string; href?: string }>({});
  const close = useDiscardGuard(dirty, onClose);
  const patch = (p: Partial<Partner>) => {
    setDraft((d) => ({ ...d, ...p }));
    setErrors({});
    setDirty(true);
  };

  const submit = () => {
    const href = (draft.href ?? "").trim();
    const found: typeof errors = {};
    if (!draft.alt.trim()) found.alt = "Байгууллагын нэрийг оруулна уу.";
    if (!draft.image) found.image = "Лого оруулна уу.";
    if (href && !/^https?:\/\//i.test(href)) found.href = "Хаяг https:// гэж эхлэх ёстой.";
    setErrors(found);
    if (Object.keys(found).length > 0) return focusFirstError();
    void onSave({ ...draft, alt: draft.alt.trim(), href }, isNew);
  };

  return (
    <Modal
      title={isNew ? "Хамтрагч нэмэх" : "Хамтрагч засах"}
      width={560}
      busy={busy}
      onClose={() => void close()}
      footer={
        <>
          <button type="button" className={ADMIN_BTN_CLS} onClick={() => void close()} disabled={busy}>
            Болих
          </button>
          <button type="button" className={`${ADMIN_BTN_CLS} ${ADMIN_BTN_PRIMARY_CLS}`} onClick={submit} disabled={busy}>
            {busy ? "Хадгалж байна…" : isNew ? "Хамтрагч нэмэх" : "Өөрчлөлтийг хадгалах"}
          </button>
        </>
      }
    >
      <TextField label="Байгууллагын нэр" required value={draft.alt} onChange={(alt) => patch({ alt })} error={errors.alt} />
      <div>
        <ImageField label="Лого" value={draft.image} onChange={(image) => patch({ image })} ratio="3 / 1" fit="contain" disabled={busy} />
        {errors.image && (
          <p data-field-error="" role="alert" className="m-0 mt-1.5 text-[12.5px] font-medium text-red-700">
            {errors.image}
          </p>
        )}
      </div>
      <TextField
        label="Веб хаяг"
        inputMode="url"
        value={draft.href ?? ""}
        onChange={(href) => patch({ href })}
        error={errors.href}
        placeholder="https://…"
        hint="Лого дээр дарахад нээгдэнэ. Хоосон байж болно."
      />
    </Modal>
  );
}

function TinyEditor({ value, initial, onChange }: { value: string; initial: string; onChange: (html: string) => void }) {
  return (
    <Editor
      licenseKey="gpl"
      value={value}
      // The editor reports its own clean-up of the loaded text as a change;
      // only the admin's typing should count.
      onEditorChange={(html, editor) => {
        if (html === initial || !editor.isDirty()) return;
        onChange(html);
      }}
      init={{
        height: 440,
        menubar: "edit insert format table",
        plugins: [
          "anchor", "autolink", "charmap", "code", "codesample", "image",
          "link", "lists", "media", "searchreplace", "table", "visualblocks",
          "wordcount",
        ],
        toolbar:
          "undo redo | blocks | bold italic underline strikethrough | " +
          "alignleft aligncenter alignright | " +
          "bullist numlist | link image media | " +
          "removeformat | code",
        images_upload_handler: async (blobInfo) => {
          const file = new File([blobInfo.blob()], blobInfo.filename(), { type: blobInfo.blob().type });
          const res = await api.admin.uploadImage(file);
          if (!res.ok) throw new Error(res.error ?? "Upload failed");
          return res.data.url;
        },
        automatic_uploads: true,
        file_picker_types: "image",
        content_style: `
          body { font-family: Inter, system-ui, sans-serif; font-size: 15px; line-height: 1.7; color: #1f2937; margin: 16px; }
          img { max-width: 100%; height: auto; border-radius: 8px; }
          h1 { font-size: 26px; font-weight: 700; margin-bottom: 12px; }
          h2 { font-size: 22px; font-weight: 700; margin-bottom: 10px; }
          h3 { font-size: 18px; font-weight: 600; margin-bottom: 8px; }
          p  { margin-bottom: 12px; }
          ul, ol { padding-left: 22px; margin-bottom: 12px; }
        `,
        branding: false,
        promotion: false,
        resize: true,
      }}
    />
  );
}

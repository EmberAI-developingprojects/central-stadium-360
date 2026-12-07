import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type ReactNode,
} from "react";
import { Link } from "react-router-dom";
import { api } from "../../lib/api";
import { ADMIN_BTN_CLS, ADMIN_BTN_DANGER_CLS, ADMIN_BTN_GHOST_CLS, ADMIN_BTN_SM_CLS } from "../_adminStyles";

// Every admin form is built from these, so a field looks and behaves the same
// on every screen.

export const INPUT_CLS =
  "block w-full min-w-0 h-10 px-3 rounded-md border border-[#d9dbe3] bg-white font-[inherit] text-[14px] text-zinc-900 outline-none transition-shadow placeholder:text-zinc-400 " +
  "hover:border-[#b9bdca] focus:border-[#2230C6] focus:shadow-[0_0_0_3px_rgba(34,48,198,0.12)] " +
  "disabled:bg-zinc-50 disabled:text-zinc-500 disabled:cursor-not-allowed " +
  "aria-[invalid=true]:border-red-500 aria-[invalid=true]:focus:shadow-[0_0_0_3px_rgba(220,38,38,0.12)] " +
  "max-[640px]:h-11 max-[640px]:text-[16px]";

export function PageHeader({
  title,
  lead,
  backTo,
  backLabel,
  badges,
  children,
}: {
  title: string;
  lead?: ReactNode;
  backTo?: string;
  backLabel?: string;
  badges?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="mb-6 max-[640px]:mb-4">
      {backTo && (
        <Link
          to={backTo}
          className="inline-flex items-center gap-1.5 min-h-[32px] mb-1.5 text-[13px] font-medium text-zinc-500 no-underline hover:text-[#2230C6]"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M19 12H5" />
            <polyline points="12 19 5 12 12 5" />
          </svg>
          {backLabel ?? "Буцах"}
        </Link>
      )}
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1 basis-[280px]">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="m-0 text-[22px] font-semibold leading-tight tracking-[-0.02em] text-zinc-900 [overflow-wrap:anywhere] max-[640px]:text-[20px]">
              {title}
            </h2>
            {badges}
          </div>
          {lead && <p className="m-0 mt-1.5 max-w-[70ch] text-[14px] text-zinc-600">{lead}</p>}
        </div>
        {children && (
          <div className="flex flex-wrap items-center gap-2 max-[640px]:w-full max-[640px]:[&>*]:grow">{children}</div>
        )}
      </div>
    </div>
  );
}

export function Section({
  title,
  hint,
  aside,
  children,
}: {
  title: string;
  hint?: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="rounded-xl border border-[#e6e8ee] bg-white p-6 max-[640px]:p-4">
      <header className="mb-5 flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">
          <h3 className="m-0 text-[16px] font-semibold tracking-[-0.01em] text-zinc-900">{title}</h3>
          {hint && <p className="m-0 mt-1 max-w-[65ch] text-[13px] text-zinc-600">{hint}</p>}
        </div>
        {aside}
      </header>
      <div className="flex flex-col gap-5">{children}</div>
    </section>
  );
}

export function Columns({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-2 gap-x-5 gap-y-5 max-[760px]:grid-cols-1">{children}</div>;
}

/** Label, control, help and error in one fixed order. */
export function Field({
  label,
  hint,
  error,
  required,
  count,
  children,
}: {
  label: string;
  hint?: ReactNode;
  error?: string;
  required?: boolean;
  count?: string;
  children: (a: { id: string; "aria-invalid"?: boolean; "aria-describedby"?: string }) => ReactNode;
}) {
  const id = useId();
  const note = error || hint;
  return (
    <div className="min-w-0" data-field-error={error ? "" : undefined}>
      <div className="mb-1.5 flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-[13px] font-medium text-zinc-800">
          {label}
          {required && <span className="ml-1 text-red-600" aria-hidden="true">*</span>}
        </label>
        {count && <span className="text-[12px] tabular-nums text-zinc-500">{count}</span>}
      </div>
      {children({
        id,
        "aria-invalid": error ? true : undefined,
        "aria-describedby": note ? `${id}-note` : undefined,
      })}
      {note && (
        <p id={`${id}-note`} className={`m-0 mt-1.5 text-[12.5px] ${error ? "font-medium text-red-700" : "text-zinc-600"}`} role={error ? "alert" : undefined}>
          {note}
        </p>
      )}
    </div>
  );
}

type TextProps = {
  label: string;
  value: string;
  onChange: (v: string) => void;
  hint?: ReactNode;
  error?: string;
  required?: boolean;
  placeholder?: string;
  maxLength?: number;
  disabled?: boolean;
};

export function TextField({
  type = "text",
  inputMode,
  autoComplete,
  ...p
}: TextProps & { type?: string; inputMode?: "text" | "url" | "email" | "numeric"; autoComplete?: string }) {
  return (
    <Field label={p.label} hint={p.hint} error={p.error} required={p.required} count={p.maxLength ? `${p.value.length}/${p.maxLength}` : undefined}>
      {(a) => (
        <input
          {...a}
          type={type}
          inputMode={inputMode}
          autoComplete={autoComplete}
          className={INPUT_CLS}
          value={p.value}
          placeholder={p.placeholder}
          maxLength={p.maxLength}
          disabled={p.disabled}
          onChange={(e) => p.onChange(e.target.value)}
        />
      )}
    </Field>
  );
}

export function TextArea({ rows = 5, ...p }: TextProps & { rows?: number }) {
  return (
    <Field label={p.label} hint={p.hint} error={p.error} required={p.required} count={p.maxLength ? `${p.value.length}/${p.maxLength}` : undefined}>
      {(a) => (
        <textarea
          {...a}
          rows={rows}
          className={`${INPUT_CLS} !h-auto py-2.5 leading-[1.55] resize-y`}
          value={p.value}
          placeholder={p.placeholder}
          maxLength={p.maxLength}
          disabled={p.disabled}
          onChange={(e) => p.onChange(e.target.value)}
        />
      )}
    </Field>
  );
}

/** Whole numbers only, shown with thousands separators and a unit. */
export function NumberInput({
  value,
  onChange,
  unit,
  placeholder,
  disabled,
  ...a11y
}: {
  value: string;
  onChange: (digits: string) => void;
  unit?: string;
  placeholder?: string;
  disabled?: boolean;
  id?: string;
  "aria-label"?: string;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
}) {
  const shown = value === "" ? "" : Number(value).toLocaleString("en-US");
  return (
    <div className="relative">
      <input
        {...a11y}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        className={`${INPUT_CLS} tabular-nums ${unit ? (unit.length > 2 ? "pr-16" : "pr-8") : ""}`}
        value={shown}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value.replace(/\D+/g, "").replace(/^0+(?=\d)/, "").slice(0, 10))}
      />
      {unit && (
        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[13px] text-zinc-500">{unit}</span>
      )}
    </div>
  );
}

export function NumberField({
  label,
  hint,
  error,
  required,
  ...p
}: {
  label: string;
  hint?: ReactNode;
  error?: string;
  required?: boolean;
  value: string;
  onChange: (digits: string) => void;
  unit?: string;
  placeholder?: string;
  disabled?: boolean;
}) {
  return (
    <Field label={label} hint={hint} error={error} required={required}>
      {(a) => <NumberInput {...a} {...p} />}
    </Field>
  );
}

export function Toggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: ReactNode;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-3">
      <input
        type="checkbox"
        role="switch"
        className="peer sr-only"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span
        aria-hidden="true"
        className={`relative mt-0.5 h-[22px] w-[38px] shrink-0 rounded-full transition-colors peer-focus-visible:shadow-[0_0_0_3px_rgba(34,48,198,0.25)] ${checked ? "bg-[#2230C6]" : "bg-[#c3c7d3]"}`}
      >
        <span className={`absolute top-[3px] h-4 w-4 rounded-full bg-white transition-[left] duration-150 ${checked ? "left-[19px]" : "left-[3px]"}`} />
      </span>
      <span className="min-w-0">
        <span className="block text-[14px] font-medium text-zinc-900">{label}</span>
        {hint && <span className="mt-0.5 block text-[13px] text-zinc-600">{hint}</span>}
      </span>
    </label>
  );
}

/** Optional extras (English text, advanced settings) kept out of the way. */
export function Disclosure({
  title,
  note,
  defaultOpen = false,
  children,
}: {
  title: string;
  note?: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="border-t border-[#e6e8ee] pt-4">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-[36px] w-full items-center gap-2 border-0 bg-transparent p-0 text-left text-[14px] font-medium text-zinc-800 hover:text-[#2230C6] max-[640px]:min-h-[44px]"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`shrink-0 transition-transform ${open ? "rotate-90" : ""}`}>
          <polyline points="9 18 15 12 9 6" />
        </svg>
        {title}
        {note && <span className="font-normal text-zinc-500">{note}</span>}
      </button>
      {open && <div className="mt-4 flex flex-col gap-5">{children}</div>}
    </div>
  );
}

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
const IMAGE_MAX = 5 * 1024 * 1024;

/** Upload by click or drop; the link field is there for pictures already online. */
export function ImageField({
  label = "Зураг",
  hint,
  value,
  onChange,
  ratio = "16 / 9",
  fit = "cover",
  maxWidth = 460,
  disabled,
}: {
  label?: string;
  hint?: string;
  value: string;
  onChange: (url: string) => void;
  ratio?: string;
  fit?: "cover" | "contain";
  maxWidth?: number;
  disabled?: boolean;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [over, setOver] = useState(false);
  const [error, setError] = useState("");
  const [linkOpen, setLinkOpen] = useState(false);

  const upload = async (file: File | undefined) => {
    if (!file) return;
    if (!IMAGE_TYPES.includes(file.type)) return setError("JPG, PNG, WEBP эсвэл GIF зураг сонгоно уу.");
    if (file.size > IMAGE_MAX) return setError("Зураг 5 MB-аас бага байх ёстой.");
    setError("");
    setUploading(true);
    const res = await api.admin.uploadImage(file);
    setUploading(false);
    if (!res.ok) return setError("Зураг ачаалж чадсангүй. Дахин оролдоно уу.");
    onChange(res.data.url);
  };
  const onFile = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    void upload(f);
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    void upload(e.dataTransfer.files?.[0]);
  };
  const busy = uploading || disabled;

  return (
    <div className="min-w-0">
      <div className="mb-1.5 text-[13px] font-medium text-zinc-800">{label}</div>
      <input ref={fileRef} type="file" accept={IMAGE_TYPES.join(",")} onChange={onFile} className="hidden" aria-label={label} />
      <div style={{ maxWidth }}>
        {value ? (
          <img
            src={value}
            alt=""
            className="block w-full rounded-lg border border-[#e6e8ee] bg-[#f6f7fa]"
            style={{ aspectRatio: ratio, objectFit: fit }}
          />
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() => fileRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={onDrop}
            className={`flex w-full flex-col items-center justify-center gap-1 rounded-lg border border-dashed px-4 py-8 text-center transition-colors ${
              over ? "border-[#2230C6] bg-[#EEF0FD]" : "border-[#b9bdca] bg-[#fafbfd] hover:border-[#2230C6] hover:bg-[#f5f6ff]"
            }`}
          >
            <span className="text-[14px] font-medium text-[#2230C6]">{uploading ? "Ачаалж байна…" : "Зураг сонгох"}</span>
            <span className="text-[12.5px] text-zinc-600">эсвэл энд чирж тавина. JPG, PNG, WEBP, GIF, 5 MB хүртэл</span>
          </button>
        )}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {value && (
          <>
            <button type="button" className={`${ADMIN_BTN_CLS} ${ADMIN_BTN_SM_CLS}`} disabled={busy} onClick={() => fileRef.current?.click()}>
              {uploading ? "Ачаалж байна…" : "Зураг солих"}
            </button>
            <button type="button" className={`${ADMIN_BTN_CLS} ${ADMIN_BTN_SM_CLS} ${ADMIN_BTN_DANGER_CLS}`} disabled={busy} onClick={() => {
                setError("");
                onChange("");
              }}>
              Зураг хасах
            </button>
          </>
        )}
        <button type="button" className={`${ADMIN_BTN_CLS} ${ADMIN_BTN_SM_CLS} ${ADMIN_BTN_GHOST_CLS}`} onClick={() => setLinkOpen((v) => !v)} aria-expanded={linkOpen}>
          Холбоосоор оруулах
        </button>
      </div>
      {linkOpen && (
        <input
          type="url"
          aria-label="Зургийн холбоос"
          className={`${INPUT_CLS} mt-2 max-w-[460px]`}
          placeholder="https://…"
          value={value}
          onChange={(e) => {
            setError("");
            onChange(e.target.value);
          }}
          disabled={busy}
        />
      )}
      {(error || hint) && (
        <p className={`m-0 mt-1.5 text-[12.5px] ${error ? "font-medium text-red-700" : "text-zinc-600"}`} role={error ? "alert" : undefined}>
          {error || hint}
        </p>
      )}
    </div>
  );
}

/** Sticks to the bottom so saving is always in reach on long forms. */
export function FormBar({ children, error }: { children: ReactNode; error?: string }) {
  return (
    <div className="sticky bottom-0 z-10 -mx-8 mt-6 border-t border-[#e6e8ee] bg-white px-8 py-3.5 max-[640px]:-mx-4 max-[640px]:px-4 max-[480px]:-mx-3 max-[480px]:px-3 max-[640px]:[padding-bottom:max(0.875rem,env(safe-area-inset-bottom))]">
      {error && (
        <p className="m-0 mb-2.5 text-[13.5px] font-medium text-red-700" role="alert">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2.5 max-[640px]:[&>*]:grow">{children}</div>
    </div>
  );
}

export function Modal({
  title,
  busy,
  onClose,
  width = 720,
  footer,
  children,
}: {
  title: string;
  busy?: boolean;
  onClose: () => void;
  width?: number;
  footer: ReactNode;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    ref.current?.querySelector<HTMLElement>("[data-modal-body] input:not([type=file]), [data-modal-body] textarea, [data-modal-body] select")?.focus();
    return () => {
      document.body.style.overflow = overflow;
      before?.focus?.();
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A confirm dialog on top handles its own Escape.
      if (document.querySelector("[role=alertdialog]")) return;
      if (e.key === "Escape" && !busy) close.current();
      if (e.key !== "Tab" || !ref.current) return;
      const nodes = [...ref.current.querySelectorAll<HTMLElement>("button, [href], input, select, textarea, iframe, [tabindex]")].filter(
        (n) => !n.hasAttribute("disabled") && n.tabIndex >= 0 && n.offsetParent !== null,
      );
      if (nodes.length === 0) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy]);

  return (
    <div className="fixed inset-0 z-[300] grid place-items-center bg-[rgba(11,21,51,0.5)] p-4 max-[640px]:p-0" role="dialog" aria-modal="true" aria-label={title}>
      <div
        ref={ref}
        className="flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-xl bg-white shadow-[0_24px_64px_rgba(11,21,51,0.28)] max-[640px]:h-[100dvh] max-[640px]:max-h-none max-[640px]:rounded-none"
        style={{ maxWidth: width }}
      >
        <header className="flex items-center justify-between gap-3 border-b border-[#e6e8ee] px-6 py-4 max-[640px]:px-4">
          <h3 className="m-0 min-w-0 truncate text-[17px] font-semibold tracking-[-0.01em] text-zinc-900">{title}</h3>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Хаах" className="grid h-9 w-9 shrink-0 place-items-center rounded-md text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 max-[640px]:h-11 max-[640px]:w-11">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M18 6 6 18" />
              <path d="m6 6 12 12" />
            </svg>
          </button>
        </header>
        <div data-modal-body="" className="flex flex-1 flex-col gap-5 overflow-y-auto px-6 py-5 max-[640px]:px-4">
          {children}
        </div>
        <footer className="flex flex-wrap items-center justify-end gap-2.5 border-t border-[#e6e8ee] px-6 py-3.5 max-[640px]:px-4 max-[640px]:[&>*]:grow max-[640px]:[padding-bottom:max(0.875rem,env(safe-area-inset-bottom))]">
          {footer}
        </footer>
      </div>
    </div>
  );
}

/** Bring the first field with an error into view after a failed save. */
export function focusFirstError() {
  requestAnimationFrame(() => {
    const el = document.querySelector<HTMLElement>("[data-field-error]");
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
    el?.querySelector<HTMLElement>("input, textarea, button")?.focus({ preventScroll: true });
  });
}

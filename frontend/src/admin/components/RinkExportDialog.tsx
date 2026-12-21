import { useState } from "react";
import { api } from "../../lib/api";
import { ADMIN_BTN_CLS, ADMIN_BTN_PRIMARY_CLS } from "../_adminStyles";
import { buildRinkWorkbook, rinkExportFilename } from "../lib/rink-export";
import { downloadXlsx } from "../lib/xlsx";
import DatePicker from "./DatePicker";
import { Modal } from "./Form";

type Preset = "day" | "week" | "month" | "last_month" | "custom";

/** YYYY-MM-DD moved by `n` days. */
function shift(ymd: string, n: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function monthStart(ymd: string): string {
  return `${ymd.slice(0, 7)}-01`;
}

function range(preset: Preset, today: string, day: string, from: string, to: string): [string, string] {
  switch (preset) {
    case "day":
      return [day, day];
    case "week":
      return [shift(today, -6), today];
    case "month":
      return [monthStart(today), today];
    case "last_month": {
      const end = shift(monthStart(today), -1);
      return [monthStart(end), end];
    }
    default:
      return from <= to ? [from, to] : [to, from];
  }
}

const dotted = (ymd: string) => ymd.replaceAll("-", ".");

/**
 * Pick a span and download the rink's sales as an Excel file: a sheet of
 * daily totals and a sheet with every ticket. No phone numbers in it.
 */
export function RinkExportDialog({
  today,
  day,
  onClose,
}: {
  /** Today in Ulaanbaatar, YYYY-MM-DD. */
  today: string;
  /** The day the page is showing. */
  day: string;
  onClose: () => void;
}) {
  const [preset, setPreset] = useState<Preset>("day");
  const [from, setFrom] = useState(monthStart(today));
  const [to, setTo] = useState(today);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [a, b] = range(preset, today, day, from, to);

  const options: { id: Preset; label: string; note: string }[] = [
    { id: "day", label: day === today ? "Өнөөдөр" : "Сонгосон өдөр", note: dotted(day) },
    { id: "week", label: "Сүүлийн 7 хоног", note: `${dotted(shift(today, -6))} – ${dotted(today)}` },
    { id: "month", label: "Энэ сар", note: `${dotted(monthStart(today))} – ${dotted(today)}` },
    { id: "last_month", label: "Өмнөх сар", note: (() => { const [f, t] = range("last_month", today, day, from, to); return `${dotted(f)} – ${dotted(t)}`; })() },
    { id: "custom", label: "Өөрөө сонгох", note: "Эхлэх, дуусах өдөр" },
  ];

  const download = async () => {
    setBusy(true);
    setError(null);
    const res = await api.admin.rink.export(a, b);
    if (!res.ok) {
      setBusy(false);
      setError(
        res.error === "range_too_long"
          ? "Хугацаа хэт урт байна. 1 жилээс богино хугацаа сонгоно уу."
          : res.status === 0
            ? "Сүлжээнд холбогдож чадсангүй. Дахин оролдоно уу."
            : "Татаж чадсангүй. Дахин оролдоно уу.",
      );
      return;
    }
    if (res.data.rows.length === 0 && (res.data.refunds?.length ?? 0) === 0) {
      setBusy(false);
      setError(`${dotted(a)}${a === b ? "" : ` – ${dotted(b)}`} хугацаанд зарагдсан тасалбар алга.`);
      return;
    }
    downloadXlsx(buildRinkWorkbook(res.data), rinkExportFilename(a, b));
    setBusy(false);
    onClose();
  };

  return (
    <Modal
      title="Excel татах"
      width={520}
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <button type="button" className={ADMIN_BTN_CLS} onClick={onClose} disabled={busy}>
            Болих
          </button>
          <button
            type="button"
            className={`${ADMIN_BTN_CLS} ${ADMIN_BTN_PRIMARY_CLS}`}
            onClick={() => void download()}
            disabled={busy}
          >
            {busy ? "Бэлдэж байна…" : "Татах"}
          </button>
        </>
      }
    >
      <fieldset className="m-0 p-0 border-0 min-w-0">
        <legend className="mb-2 p-0 text-[13px] font-medium text-zinc-800">Хугацаа</legend>
        <div className="grid gap-2">
          {options.map((o) => (
            <label
              key={o.id}
              className={`flex items-center gap-3 rounded-lg border border-solid px-3 py-2.5 cursor-pointer ${
                preset === o.id ? "border-[#2230C6] bg-[#2230C6]/[0.05]" : "border-zinc-200 bg-white hover:border-zinc-300"
              }`}
            >
              <input
                type="radio"
                name="rink-export-range"
                checked={preset === o.id}
                onChange={() => {
                  setPreset(o.id);
                  setError(null);
                }}
                className="m-0 accent-[#2230C6]"
              />
              <span className="flex-1 text-[14px] text-zinc-900">{o.label}</span>
              <span className="text-[13px] tabular-nums text-zinc-500">{o.note}</span>
            </label>
          ))}
        </div>
      </fieldset>

      {preset === "custom" && (
        <div className="grid grid-cols-2 gap-3 max-[420px]:grid-cols-1">
          <div className="min-w-0">
            <span className="block mb-1.5 text-[13px] font-medium text-zinc-800">Эхлэх өдөр</span>
            <DatePicker
              aria-label="Эхлэх өдөр"
              value={from}
              onChange={(v) => v && (setFrom(v), setError(null))}
              max={today}
              allowPast
              clearable={false}
            />
          </div>
          <div className="min-w-0">
            <span className="block mb-1.5 text-[13px] font-medium text-zinc-800">Дуусах өдөр</span>
            <DatePicker
              aria-label="Дуусах өдөр"
              value={to}
              onChange={(v) => v && (setTo(v), setError(null))}
              max={today}
              allowPast
              clearable={false}
            />
          </div>
        </div>
      )}

      <p className="m-0 text-[13px] leading-relaxed text-zinc-600">
        Хоёр хуудастай файл: <b className="font-semibold text-zinc-800">Өдрийн нэгтгэл</b> (өдөр бүрийн орлого QPay,
        карт, бэлнээр) ба <b className="font-semibold text-zinc-800">Тасалбар</b> (тасалбар бүр, хэтэрсэн төлбөртэй нь).
        Огноо нь тасалбар зарагдсан өдөр. Утасны дугаар орохгүй.
      </p>

      {error && (
        <p className="m-0 text-[13px] font-medium text-red-700" role="alert">
          {error}
        </p>
      )}
    </Modal>
  );
}

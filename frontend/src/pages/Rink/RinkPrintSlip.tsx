import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { QRCodeSVG } from "qrcode.react";
import type { RinkCashierSale } from "@cs360/shared";
import { mnt, ubClock } from "./format";

// The paper ticket for the desk's own 80 mm printer, laid out like the slip the
// kiosk prints. Printed by the browser: one long page as tall as the slip, so
// the roll is not fed to a full A4 length. A QPay sale's e-barimt is joined under
// the tickets; the POS terminal prints its own.

/** Kept per computer: a phone at the rink has no printer, the desk has one. */
const AUTO_KEY = "rink-kass-auto-print";
const PAPER_MM = 80;
/** The cutter sits past the print head: without this tail it cuts the last lines. */
const TAIL_MM = 14;

function readAuto(): boolean {
  try {
    return localStorage.getItem(AUTO_KEY) === "1";
  } catch {
    return false;
  }
}

const CSS = `
.rink-print { position: absolute; left: -10000px; top: 0; width: ${PAPER_MM}mm; box-sizing: border-box; padding: 2mm 4mm ${TAIL_MM}mm;
  background: #fff; color: #000; font-family: Arial, "Helvetica Neue", sans-serif; font-size: 3.4mm; line-height: 1.35; }
.rink-print .c { text-align: center; }
.rink-print .sm { font-size: 3mm; }
.rink-print .venue { font-size: 4.6mm; font-weight: 700; }
.rink-print .no { font-size: 17mm; line-height: 1.05; font-weight: 900; font-variant-numeric: tabular-nums; }
.rink-print .lottery { font-size: 6mm; font-weight: 700; }
.rink-print .kv { display: flex; justify-content: space-between; gap: 3mm; }
.rink-print .kv b { text-align: right; }
.rink-print .rule { border-top: 0.3mm dashed #000; margin: 2mm 0; }
.rink-print .cut { border-top: 0.6mm solid #000; margin: 5mm 0; }
.rink-print .qr { display: flex; justify-content: center; margin: 2mm 0 1mm; }
.rink-print .qr svg { width: 38mm; height: 38mm; }
@media print {
  html, body { margin: 0 !important; padding: 0 !important; min-height: 0 !important; height: auto !important; background: #fff !important; }
  body > *:not(.rink-print) { display: none !important; }
  .rink-print { position: static; }
}`;

/** Tax lines keep their two decimals, as on the kiosk's slip. */
const tax = (n: number) => `${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}₮`;

export function RinkPrintSlip({
  ready,
  sale,
  venue,
  methodLabel,
  durationLabel,
  purchased,
}: {
  /** False while the e-barimt is awaited: printing by itself holds off. */
  ready: boolean;
  sale: RinkCashierSale;
  venue: string;
  methodLabel: string;
  durationLabel: string;
  purchased: string;
}) {
  const paper = useRef<HTMLDivElement>(null);
  const [auto, setAuto] = useState(readAuto);
  const tickets = sale.tickets?.length ? sale.tickets : sale.ticket ? [sale.ticket] : [];
  const many = tickets.length > 1;

  const print = useCallback(() => {
    const el = paper.current;
    if (!el) return;
    // CSS has no "as tall as the content" page, so measure it (96 px an inch).
    const mm = Math.ceil((el.getBoundingClientRect().height * 25.4) / 96) + 2;
    const page = document.createElement("style");
    page.textContent = `@page { size: ${PAPER_MM}mm ${Math.max(mm, PAPER_MM + 1)}mm; margin: 0; }`;
    document.head.appendChild(page);
    window.addEventListener("afterprint", () => page.remove(), { once: true });
    window.print();
  }, []);

  // Once per sale, as it is paid. Ticking the box later must not print by itself.
  const printed = useRef<string | null>(null);
  useEffect(() => {
    if (!ready || printed.current === sale.order_id) return;
    const t = setTimeout(() => {
      printed.current = sale.order_id;
      if (readAuto()) print();
    }, 150);
    return () => clearTimeout(t);
  }, [ready, sale.order_id, print]);

  const kv = (k: string, v: string) => (
    <div className="kv">
      <span>{k}</span>
      <b>{v}</b>
    </div>
  );

  if (tickets.length === 0) return null;
  return (
    <>
      <button
        type="button"
        onClick={print}
        className="rounded-xl bg-white text-zinc-950 border-2 border-solid border-zinc-950 cursor-pointer font-bold py-4 text-[17px] font-[inherit]"
      >
        Тасалбар хэвлэх
      </button>
      <label className="flex items-center justify-center gap-3 py-2 text-[15px] text-zinc-700 cursor-pointer">
        <input
          type="checkbox"
          checked={auto}
          onChange={(e) => {
            setAuto(e.target.checked);
            try {
              localStorage.setItem(AUTO_KEY, e.target.checked ? "1" : "0");
            } catch {
              // Private window: the choice lasts until the page closes.
            }
          }}
          className="w-5 h-5"
        />
        Энэ компьютер дээр төлсний дараа автоматаар хэвлэх
      </label>
      {createPortal(
        <div ref={paper} className="rink-print" aria-hidden="true" data-testid="print-slip">
          <style>{CSS}</style>
          {tickets.map((t, i) => (
            <div key={t.code}>
              {i > 0 && <div className="cut" />}
              <div className="c venue">{venue}</div>
              <div className="c sm">{sale.package ? "ЧАРГА + КОНКИ БАГЦ" : "МӨСӨН ГУЛГУУРЫН ТАСАЛБАР"}</div>
              <div className="rule" />
              {t.number && (
                <>
                  <div className="c sm">
                    <b>ТАНЫ ДУГААР</b>
                  </div>
                  <div className="c no">{t.number}</div>
                  <div className="c sm">
                    {sale.package ? "Конки эхэлсний дараа LED дэлгэцээс цагаа харна." : "LED дэлгэцээс энэ дугаараар цагаа харна."}
                  </div>
                  <div className="rule" />
                </>
              )}
              {kv("Гутлын размер", sale.size)}
              {!sale.package && kv("Гулгах хугацаа", durationLabel)}
              {sale.package ? (
                <>
                  {kv("Чарга", "1 цаг")}
                  {kv("Конки", "2 цаг")}
                </>
              ) : (
                kv("Дуусах цаг", ubClock(t.ends_at))
              )}
              {kv("Тасалбар", many ? `${i + 1} / ${tickets.length}` : "1 ширхэг")}
              {kv("Үнэ", mnt(sale.amount / tickets.length))}
              {kv("Худалдан авсан", purchased)}
              <div className="c sm" style={{ marginTop: "1.5mm" }}>
                {sale.package
                  ? "Чарга авахдаа, дараа нь мөсөн гулгуур дээр QR-аа уншуулахад цаг тань эхэлнэ. Зөвхөн өнөөдөр хүчинтэй."
                  : "Цаг тань худалдан авснаас эхэлсэн."}
                <br />
                Цаг хэтэрвэл 10 минутаас хойш минут бүрт нэмэлт төлбөртэй.
                <br />
                Гутлаа кассанд буцааж өгнө үү.
              </div>
              <div className="qr">
                <QRCodeSVG value={t.code} size={200} level="M" />
              </div>
              <div className="c">
                <b>{t.code}</b>
              </div>
            </div>
          ))}
          <div className="rule" />
          {many && kv("Нийт үнэ", mnt(sale.amount))}
          {sale.cash_amount > 0 ? (
            <>
              {kv("Бэлэн мөнгө", mnt(sale.cash_amount))}
              {kv(methodLabel, mnt(sale.amount - sale.cash_amount))}
            </>
          ) : (
            kv("Төлбөр", methodLabel)
          )}
          {sale.ebarimt && (
            <>
              <div className="rule" />
              <div className="c">
                <b>И-БАРИМТ</b>
              </div>
              <div className="c sm">Иргэн (B2C)</div>
              <div className="sm">
                ДДТД
                <br />
                <b style={{ overflowWrap: "anywhere" }}>{sale.ebarimt.ddtd}</b>
              </div>
              {kv("Дүн", mnt(sale.amount - sale.cash_amount))}
              {sale.ebarimt.vat > 0 && kv("НӨАТ", tax(sale.ebarimt.vat))}
              {sale.ebarimt.city_tax > 0 && kv("НХАТ", tax(sale.ebarimt.city_tax))}
              <div className="qr">
                <QRCodeSVG value={sale.ebarimt.qr_data} size={200} level="M" />
              </div>
              {sale.ebarimt.lottery && (
                <>
                  <div className="c sm">Сугалааны дугаар</div>
                  <div className="c lottery">{sale.ebarimt.lottery}</div>
                </>
              )}
            </>
          )}
        </div>,
        document.body,
      )}
    </>
  );
}

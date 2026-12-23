/** One renderable block of a thermal-printer document (consumed by winprint.ts / print_doc.ps1). */
export type PrintBlock =
    | { type: 'text'; text: string; align?: 'left' | 'center' | 'right'; size?: 'sm' | 'md' | 'lg' | 'xl' | 'xxl'; bold?: boolean }
    | { type: 'kv'; k: string; v: string }
    | { type: 'rule' }
    | { type: 'space'; mm: number }
    | { type: 'qr'; data: string; sizeMm?: number };

/** A full printable document: title (spooler job name) + ordered blocks. */
export interface PrintSpec {
    title: string;
    blocks: PrintBlock[];
}

/** Input for the entry ticket (routes/print.ts TicketBody, cloudprint.ts). */
export interface TicketInput {
    orderRef: string;
    /** Short human-readable ticket code (the QR payload) printed under the QR. */
    code?: string;
    event: string;
    zone: string;
    quantity: number;
    /** "n / total" label for one physical ticket of a multi-ticket order. */
    seq?: string;
    price?: number | null;
    startsAt: string;
    purchasedAt?: string;
    venue: string;
    qrData: string;
    /** Joined onto one slip with the receipt — drop rows the receipt repeats. */
    compact?: boolean;
    /**
     * Ice rink skate rental: the zone is a skate size, the time starts at
     * purchase (not at a fixed date), and the skater finds themselves on the
     * LED board by this day number ("007"). The phone is never printed.
     * sledMinutes: the sled + skating package; nothing has started yet, each
     * half starts when its own staff scan the ticket.
     */
    rink?: { durationMinutes: number; number?: string | null; endsAt?: string | null; sledMinutes?: number | null };
}

function rinkDuration(minutes: number): string {
    return minutes % 60 === 0 ? `${minutes / 60} цаг` : `${minutes} минут`;
}

/** HH:MM in Ulaanbaatar, whatever the box's own clock zone. */
function ubClock(iso: string): string | null {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime()))
        return null;
    return new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Ulaanbaatar', hour: '2-digit', minute: '2-digit', hour12: false,
    }).format(d);
}

/** Full receipt item as issued by POSAPI / built by cloudprint.ts. */
export interface ReceiptItem {
    name: string;
    qty: number;
    unitPrice: number;
    totalAmount?: number;
    totalVAT?: number;
    measureUnit?: string;
}

/** Minimal line shape accepted by routes/print.ts /receipt (no VAT breakdown). */
export interface ReceiptLine {
    name: string;
    qty: number;
    unitPrice: number;
}

/** Input for the И-Баримт fiscal receipt (routes/print.ts, routes/ebarimt.ts, cloudprint.ts). */
export interface ReceiptInput {
    /** Joined onto one slip under the ticket — drop the repeated venue header. */
    compact?: boolean;
    orderRef?: string;
    /** ДДТД — fiscal receipt id from POSAPI. */
    id?: string;
    date?: string;
    merchantName?: string;
    merchantTin?: string;
    posNo?: string;
    districtCode?: string;
    branchNo?: string;
    customerTin?: string;
    items?: ReceiptItem[];
    lines?: ReceiptLine[];
    subtotal?: number;
    totalVAT?: number;
    totalCityTax?: number;
    total?: number;
    paymentLabel?: string;
    ebarimtQrData?: string;
    ebarimtLottery?: string;
}

function mnt(n: number): string {
    return `${Math.round(n).toLocaleString('en-US')}₮`;
}
/** Tax lines keep 2 decimals — VAT is 1/11 of an inclusive price, never round. */
function tax(n: number): string {
    return `${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}₮`;
}
function dt(iso: string): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime()))
        return iso;
    const p = (x: number) => String(x).padStart(2, '0');
    return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
function trimTrailingSpace(blocks: PrintBlock[]): PrintBlock[] {
    let end = blocks.length;
    while (end > 0 && blocks[end - 1].type === 'space')
        end--;
    return blocks.slice(0, end);
}

/**
 * Join several documents onto ONE slip so a purchase comes out as a single
 * piece of paper instead of a ticket plus a separate receipt. Every section but
 * the last loses its trailing cutter margin — that 14mm tail only earns its
 * place at the very end, where the guillotine actually sits.
 */
export function combineSpecs(title: string, specs: PrintSpec[]): PrintSpec {
    const parts = specs.filter((s) => s.blocks.length > 0);
    const blocks: PrintBlock[] = [];
    parts.forEach((s, i) => {
        const last = i === parts.length - 1;
        blocks.push(...(last ? s.blocks : trimTrailingSpace(s.blocks)));
        if (!last) {
            blocks.push({ type: 'space', mm: 3 }, { type: 'rule' }, { type: 'space', mm: 3 });
        }
    });
    return { title, blocks };
}

export function ticketSpec(t: TicketInput): PrintSpec {
    if (t.rink) return rinkTicketSpec(t, t.rink);
    const blocks: PrintBlock[] = [
        { type: 'text', text: t.venue, align: 'center', size: 'lg', bold: true },
        { type: 'text', text: 'НЭВТРЭХ ТАСАЛБАР', align: 'center', size: 'sm' },
        { type: 'rule' },
        { type: 'kv', k: 'Арга хэмжээ', v: t.event },
        { type: 'kv', k: 'Бүс', v: t.zone },
        // Single-ticket orders read "1 ширхэг"; multi-ticket orders keep the
        // "2 / 3" numbering so gate staff can tell the physical tickets apart.
        { type: 'kv', k: 'Тасалбар', v: t.seq ?? `${t.quantity} ширхэг` },
    ];
    if (t.price != null && !t.compact)
        blocks.push({ type: 'kv', k: 'Үнэ', v: mnt(t.price) });
    blocks.push({ type: 'kv', k: 'Тоглолтын огноо', v: dt(t.startsAt) });
    if (t.purchasedAt && !t.compact)
        blocks.push({ type: 'kv', k: 'Худалдан авсан', v: dt(t.purchasedAt) });
    // Below the QR: the short ticket code only. The trailing space is deliberately
    // large — a thermal printer's cutter sits ~12mm past the print head, so a
    // short tail gets the last printed lines guillotined mid-document.
    blocks.push({ type: 'space', mm: 2 }, { type: 'qr', data: t.qrData, sizeMm: t.compact ? 34 : 38 }, { type: 'text', text: t.code ?? t.qrData, align: 'center', size: 'md', bold: true }, { type: 'space', mm: 14 });
    return { title: `Ticket ${t.orderRef}`, blocks };
}
function rinkTicketSpec(t: TicketInput, rink: NonNullable<TicketInput['rink']>): PrintSpec {
    const sled = rink.sledMinutes || 0;
    const blocks: PrintBlock[] = [
        { type: 'text', text: t.venue, align: 'center', size: 'lg', bold: true },
        { type: 'text', text: sled ? 'ЧАРГА + КОНКИ БАГЦ' : 'МӨСӨН ГУЛГУУРЫН ТАСАЛБАР', align: 'center', size: 'sm' },
        { type: 'rule' },
    ];
    if (rink.number) {
        // The number is what the skater looks for on the LED board: big, first.
        blocks.push(
            { type: 'text', text: 'ТАНЫ ДУГААР', align: 'center', size: 'sm', bold: true },
            { type: 'text', text: rink.number, align: 'center', size: 'xxl', bold: true },
            // A package is on the board only once the skating has started.
            ...(sled ? [] : [{ type: 'text', text: 'LED дэлгэцээс энэ дугаараар цагаа харна.', align: 'center', size: 'sm' } as PrintBlock]),
            { type: 'rule' },
        );
    }
    blocks.push({ type: 'kv', k: 'Гутлын размер', v: t.zone });
    if (sled)
        blocks.push({ type: 'kv', k: 'Чарга', v: rinkDuration(sled) });
    blocks.push({ type: 'kv', k: sled ? 'Конки' : 'Гулгах хугацаа', v: rinkDuration(rink.durationMinutes) });
    const ends = rink.endsAt ? ubClock(rink.endsAt) : null;
    if (ends)
        blocks.push({ type: 'kv', k: 'Дуусах цаг', v: ends });
    blocks.push({ type: 'kv', k: 'Тасалбар', v: t.seq ?? `${t.quantity} ширхэг` });
    if (t.price != null && !t.compact)
        blocks.push({ type: 'kv', k: 'Үнэ', v: mnt(t.price) });
    if (t.purchasedAt && !t.compact)
        blocks.push({ type: 'kv', k: 'Худалдан авсан', v: dt(t.purchasedAt) });
    const notes = sled
        ? [
            'Чарга авахдаа, мөсөн гулгуур дээр очиходоо',
            'энэ QR-ийг уншуулахад цаг тань эхэлнэ.',
            'Чаргаа буцааж өгөхдөө дахин уншуулна уу.',
            'Зөвхөн өнөөдөр хүчинтэй.',
        ]
        : ['Цаг тань худалдан авснаас эхэлсэн.'];
    blocks.push(
        { type: 'space', mm: 1 },
        ...notes.map((text): PrintBlock => ({ type: 'text', text, align: 'center', size: 'sm' })),
        { type: 'text', text: 'Цаг хэтэрвэл минут бүрт нэмэлт төлбөртэй.', align: 'center', size: 'sm' },
        { type: 'text', text: 'Гутлаа кассанд буцааж өгнө үү.', align: 'center', size: 'sm' },
        { type: 'space', mm: 2 },
        { type: 'qr', data: t.qrData, sizeMm: t.compact ? 34 : 38 },
        { type: 'text', text: t.code ?? t.qrData, align: 'center', size: 'md', bold: true },
        { type: 'space', mm: 14 },
    );
    return { title: `Ticket ${t.orderRef}`, blocks };
}

export function receiptSpec(r: ReceiptInput): PrintSpec {
    const items: ReceiptItem[] = r.items ?? (r.lines ?? []).map((l) => ({
        name: l.name, qty: l.qty, unitPrice: l.unitPrice,
        totalAmount: l.qty * l.unitPrice, totalVAT: 0, measureUnit: 'ширхэг',
    }));
    const subtotal = r.subtotal ?? items.reduce((s, i) => s + (i.totalAmount ?? i.qty * i.unitPrice), 0);
    const totalVAT = r.totalVAT ?? items.reduce((s, i) => s + (i.totalVAT ?? 0), 0);
    const total = r.total ?? subtotal;
    const paymentLabel = r.paymentLabel ?? 'Карт';
    const billTypeLabel = r.customerTin ? 'ААН (B2B)' : 'Иргэн (B2C)';

    const blocks: PrintBlock[] = [];

    if (r.merchantName && !r.compact) {
        blocks.push({ type: 'text', text: r.merchantName.toUpperCase(), align: 'center', size: 'lg', bold: true });
    }
    blocks.push({ type: 'text', text: 'И-БАРИМТ', align: 'center', size: 'md', bold: true });
    blocks.push({ type: 'text', text: billTypeLabel, align: 'center', size: 'sm' });
    blocks.push({ type: 'rule' });
    if (r.merchantTin)
        blocks.push({ type: 'kv', k: 'ТТД', v: r.merchantTin });
    if (r.districtCode || r.branchNo) {
        blocks.push({ type: 'kv', k: 'Салбар', v: `${r.districtCode ?? ''}-${r.branchNo ?? ''}` });
    }
    if (r.posNo)
        blocks.push({ type: 'kv', k: 'Кассын №', v: r.posNo });
    if (r.customerTin)
        blocks.push({ type: 'kv', k: 'Худ.авагч ТТД', v: r.customerTin });
    blocks.push({ type: 'rule' });

    blocks.push({ type: 'kv', k: 'Огноо', v: dt(r.date ?? new Date().toISOString()) });
    if (r.id) {
        // Long fiscal ids wrap across the full width, so the key would print
        // over the value in a shared kv row — stack them instead.
        blocks.push({ type: 'text', text: 'ДДТД', align: 'left', size: 'sm' });
        blocks.push({ type: 'text', text: r.id, align: 'left', size: 'sm', bold: true });
    }
    blocks.push({ type: 'rule' });

    for (const it of items) {
        const unit = it.measureUnit ?? 'ширхэг';
        const line = `${it.name}`;
        const breakdown = `${it.qty} ${unit} × ${mnt(it.unitPrice)}`;
        blocks.push({ type: 'kv', k: line, v: mnt(it.totalAmount ?? it.qty * it.unitPrice) });
        blocks.push({ type: 'text', text: breakdown, align: 'right', size: 'sm' });
    }
    blocks.push({ type: 'rule' });

    blocks.push({ type: 'kv', k: 'Барааны дүн', v: mnt(subtotal) });
    if (totalVAT > 0)
        blocks.push({ type: 'kv', k: 'НӨАТ (10%)', v: tax(totalVAT) });
    if (r.totalCityTax && r.totalCityTax > 0)
        blocks.push({ type: 'kv', k: 'НХАТ', v: tax(r.totalCityTax) });
    blocks.push({ type: 'rule' });
    blocks.push({ type: 'text', text: `НИЙТ ДҮН   ${mnt(total)}`, align: 'right', size: 'md', bold: true });
    blocks.push({ type: 'space', mm: 1 });
    blocks.push({ type: 'kv', k: 'Төлбөрийн хэлбэр', v: paymentLabel });
    blocks.push({ type: 'space', mm: 2 });

    if (r.ebarimtQrData)
        blocks.push({ type: 'qr', data: r.ebarimtQrData, sizeMm: r.compact ? 36 : 40 });
    if (r.ebarimtLottery) {
        blocks.push({ type: 'space', mm: 1 });
        blocks.push({ type: 'text', text: 'Сугалааны дугаар', align: 'center', size: 'sm' });
        blocks.push({ type: 'text', text: r.ebarimtLottery, align: 'center', size: 'xl', bold: true });
    }

    if (!r.compact) {
        blocks.push({ type: 'space', mm: 2 });
        blocks.push({ type: 'text', text: 'И-Баримт аппаар уншуулж', align: 'center', size: 'sm' });
        blocks.push({ type: 'text', text: 'баталгаажуулна уу', align: 'center', size: 'sm' });
        if (r.orderRef) {
            blocks.push({ type: 'space', mm: 1 });
            blocks.push({ type: 'text', text: `Захиалга: ${r.orderRef}`, align: 'center', size: 'sm' });
        }
    }
    // Cutter offset — see ticketSpec: a short tail loses the last lines.
    blocks.push({ type: 'space', mm: 14 });

    return { title: `И-Баримт ${r.orderRef ?? r.id ?? ''}`.trim(), blocks };
}

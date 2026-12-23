// node --test test/  (runs against the built dist/)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ticketSpec } from '../dist/print/layout.js';

const base = {
    orderRef: 'ORD-1',
    code: 'NS-ABCDEF0123456789',
    event: 'Мөсөн гулгуур',
    zone: '38',
    quantity: 1,
    price: 15000,
    startsAt: '2026-11-26T02:00:00Z',
    purchasedAt: '2026-11-26T02:05:00Z',
    venue: 'Төв цэнгэлдэх',
    qrData: 'NS-ABCDEF0123456789',
};
const kv = (spec) => Object.fromEntries(spec.blocks.filter((b) => b.type === 'kv').map((b) => [b.k, b.v]));
const texts = (spec) => spec.blocks.filter((b) => b.type === 'text').map((b) => b.text);

test('a rink slip shows the day number big, size and duration, and no phone', () => {
    const spec = ticketSpec({ ...base, rink: { durationMinutes: 120, number: '007' } });
    const rows = kv(spec);
    assert.equal(rows['Гутлын размер'], '38');
    assert.equal(rows['Гулгах хугацаа'], '2 цаг');
    assert.equal(rows['Утас'], undefined);
    assert.equal(rows['Тоглолтын огноо'], undefined);
    assert.equal(rows['Бүс'], undefined);
    const num = spec.blocks.find((b) => b.type === 'text' && b.text === '007');
    assert.ok(num, 'no number on the slip');
    assert.equal(num.size, 'xxl');
    assert.equal(num.bold, true);
    // The number comes before the details, right under the heading.
    const idx = (pred) => spec.blocks.findIndex(pred);
    assert.ok(idx((b) => b.text === '007') < idx((b) => b.type === 'kv'));
    assert.ok(texts(spec).includes('МӨСӨН ГУЛГУУРЫН ТАСАЛБАР'));
    assert.ok(texts(spec).some((t) => t.includes('худалдан авснаас эхэлсэн')));
    assert.ok(!texts(spec).some((t) => t.includes('уншуулснаас')), 'old wording: time no longer starts at a scan');
    assert.ok(!JSON.stringify(spec).match(/\d{2}\*{3}\d{3}/), 'a masked phone on the slip');
    const qr = spec.blocks.find((b) => b.type === 'qr');
    assert.equal(qr.data, base.qrData);
});

test('a rink slip prints when the time is up, in Ulaanbaatar time', () => {
    const spec = ticketSpec({ ...base, rink: { durationMinutes: 120, number: '007', endsAt: '2026-11-26T04:05:00Z' } });
    assert.equal(kv(spec)['Дуусах цаг'], '12:05');
    assert.equal(kv(ticketSpec({ ...base, rink: { durationMinutes: 120, number: '007' } }))['Дуусах цаг'], undefined);
    assert.equal(kv(ticketSpec({ ...base, rink: { durationMinutes: 120, endsAt: 'nope' } }))['Дуусах цаг'], undefined);
});

test('a rink slip without a number (sold before numbers) still prints', () => {
    const spec = ticketSpec({ ...base, rink: { durationMinutes: 90, number: null } });
    const rows = kv(spec);
    assert.equal(rows['Гулгах хугацаа'], '90 минут');
    assert.ok(!texts(spec).includes('ТАНЫ ДУГААР'));
});

test('the compact rink slip drops price and purchase time (the receipt repeats them)', () => {
    const rows = kv(ticketSpec({ ...base, compact: true, rink: { durationMinutes: 60, number: '123' } }));
    assert.equal(rows['Үнэ'], undefined);
    assert.equal(rows['Худалдан авсан'], undefined);
    assert.equal(rows['Гулгах хугацаа'], '1 цаг');
});

test('a sled + skating package says how to start, not that the time has started', () => {
    const spec = ticketSpec({ ...base, price: 20000, rink: { durationMinutes: 120, number: '008', endsAt: null, sledMinutes: 60 } });
    const rows = kv(spec);
    assert.equal(rows['Чарга'], '1 цаг');
    assert.equal(rows['Конки'], '2 цаг');
    assert.equal(rows['Гутлын размер'], '38');
    assert.equal(rows['Дуусах цаг'], undefined);
    assert.equal(rows['Үнэ'], '20,000₮');
    const all = texts(spec);
    assert.ok(all.includes('ЧАРГА + КОНКИ БАГЦ'));
    assert.ok(all.includes('008'));
    assert.ok(all.some((t) => t.includes('уншуулахад цаг тань эхэлнэ')));
    assert.ok(all.includes('Зөвхөн өнөөдөр хүчинтэй.'));
    assert.ok(!all.some((t) => t.includes('эхэлсэн') || t.includes('LED')));
});

test('a match ticket is unchanged', () => {
    const spec = ticketSpec({ ...base, event: 'Наадам', zone: 'VIP' });
    const rows = kv(spec);
    assert.equal(rows['Арга хэмжээ'], 'Наадам');
    assert.equal(rows['Бүс'], 'VIP');
    assert.ok(rows['Тоглолтын огноо']);
    assert.ok(texts(spec).includes('НЭВТРЭХ ТАСАЛБАР'));
    assert.equal(rows['Гутлын размер'], undefined);
});

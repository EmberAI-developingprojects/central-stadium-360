const WEEKDAYS = ["Ням", "Даваа", "Мягмар", "Лхагва", "Пүрэв", "Баасан", "Бямба"];
const two = (n: number) => String(n).padStart(2, "0");

// Written out by hand: most browsers have no mn-MN date names and fall back to English.
export const dateText = (d: Date) => `${d.getFullYear()}.${two(d.getMonth() + 1)}.${two(d.getDate())}`;
export const timeText = (d: Date) => `${two(d.getHours())}:${two(d.getMinutes())}`;
export const weekdayText = (d: Date) => WEEKDAYS[d.getDay()];

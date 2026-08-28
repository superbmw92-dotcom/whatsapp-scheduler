// lib/datetime.js - pure date/time math for the WA Scheduler picker.
// No DOM, no chrome.* - classic script (no import/export) so it loads in
// both content_scripts and extension pages. Exposes globalThis.WADate.
// Unit tests load this file with require() and read globalThis.WADate.
// Week starts on Sunday (matches the dial/grid design).

'use strict';
// Idempotent guard: chrome.scripting.executeScript on a tab that the
// manifest already auto-injects into will run this twice. Top-level
// const declarations throw SyntaxError on re-execution, so wrap the
// whole body so it bails out after the first load.
(function () {
  if (globalThis.__WA_LOAD_DATETIME__) return;
  globalThis.__WA_LOAD_DATETIME__ = true;


/**
 * Returns a 6x7=42-cell grid for the given month, Sunday-aligned.
 * Each cell: { date: Date, inMonth: bool, isToday: bool }.
 * @param {number} year  full year (e.g. 2026)
 * @param {number} month 0-11
 */
function monthGrid(year, month) {
  const today = new Date();
  const first = new Date(year, month, 1);
  const lead = first.getDay(); // 0 = Sunday
  const cells = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(year, month, 1 - lead + i);
    cells.push({
      date: d,
      inMonth: d.getMonth() === month,
      isToday:
        d.getFullYear() === today.getFullYear() &&
        d.getMonth() === today.getMonth() &&
        d.getDate() === today.getDate(),
    });
  }
  return cells;
}

/**
 * Month arithmetic with year rollover.
 * @returns {{y: number, m: number}} m is 0-11
 */
function addMonths(y, m, delta) {
  const total = y * 12 + m + delta;
  return { y: Math.floor(total / 12), m: ((total % 12) + 12) % 12 };
}

/**
 * 24h hour -> {h12: 1..12, meridiem: 'AM'|'PM'}.
 */
function to12h(h24) {
  const meridiem = h24 < 12 ? 'AM' : 'PM';
  let h12 = h24 % 12;
  if (h12 === 0) h12 = 12;
  return { h12, meridiem };
}

/**
 * Inverse of to12h. Meridiem is case-insensitive ('am'/'pm').
 */
function from12h(h12, meridiem) {
  const pm = String(meridiem).toUpperCase() === 'PM';
  const base = h12 % 12; // 12 -> 0
  return base + (pm ? 12 : 0);
}

/**
 * Dial minute options: 0..59 stepped.
 */
function minuteOptions(step = 5) {
  const out = [];
  for (let m = 0; m < 60; m += step) out.push(m);
  return out;
}

/**
 * True when `d` is strictly before `now`. Same-instant is NOT past.
 */
function isPast(d, now = new Date()) {
  return d.getTime() < now.getTime();
}

const pad2 = (n) => String(n).padStart(2, '0');

/**
 * Formats a Date as the input's display format: MM/DD/YYYY hh:mm AM/PM.
 */
function formatInputValue(d) {
  const { h12, meridiem } = to12h(d.getHours());
  return `${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}/${d.getFullYear()} ` +
    `${pad2(h12)}:${pad2(d.getMinutes())} ${meridiem}`;
}

/**
 * Parses MM/DD/YYYY h:mm AM/PM (case-insensitive meridiem, single-digit
 * hours/days tolerated). Strict on impossible dates. Returns Date or null.
 */
function parseInputValue(str) {
  if (!str || typeof str !== 'string') return null;
  const m = str.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
  if (!m) return null;
  const month = Number(m[1]);
  const day = Number(m[2]);
  const year = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const mer = (m[6] || '').toUpperCase();
  if (month < 1 || month > 12) return null;
  if (minute > 59) return null;
  if (hour < 1 || hour > 12) return null;
  // Construct and verify round-trip (catches Feb 30 etc. - JS Date would
  // silently roll over to Mar 2).
  const h24 = from12h(hour, mer || 'AM');
  const d = new Date(year, month - 1, day, h24, minute, 0, 0);
  if (d.getMonth() !== month - 1 || d.getDate() !== day) return null;
  return d;
}

globalThis.WADate = {
  monthGrid, addMonths, to12h, from12h, minuteOptions,
  isPast, formatInputValue, parseInputValue,
};
})();

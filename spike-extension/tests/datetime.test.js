// tests/datetime.test.js - pure date math for the WA Scheduler picker.
// Run: node --test tests/datetime.test.js
// lib/datetime.js is a classic script exposing globalThis.WADate.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../lib/datetime.js';
const { monthGrid, addMonths, to12h, from12h, minuteOptions, isPast, formatInputValue, parseInputValue } = globalThis.WADate;

// ---- monthGrid -----------------------------------------------------------

test('monthGrid returns 42 cells (6 weeks x 7 days)', () => {
  assert.equal(monthGrid(2026, 7).length, 42); // Aug 2026 (month index 7)
});

test('monthGrid cells are Sunday-aligned: cell 0 is the Sunday on/before the 1st', () => {
  // Aug 1 2026 is a Saturday. First cell must be Sunday Jul 26.
  const grid = monthGrid(2026, 7);
  assert.equal(grid[0].inMonth, false);
  assert.equal(grid[0].date.getFullYear(), 2026);
  assert.equal(grid[0].date.getMonth(), 6);  // July
  assert.equal(grid[0].date.getDate(), 26);
  assert.equal(grid[0].date.getDay(), 0);    // Sunday
});

test('monthGrid marks inMonth correctly across leading/trailing cells', () => {
  const grid = monthGrid(2026, 7); // Aug 2026: Aug 1 = Saturday
  const inMonth = grid.filter((c) => c.inMonth);
  assert.equal(inMonth.length, 31);
  assert.equal(inMonth[0].date.getDate(), 1);
  assert.equal(inMonth[31 - 1].date.getDate(), 31);
});

test('monthGrid flags isToday only for the actual today cell', () => {
  const now = new Date();
  const grid = monthGrid(now.getFullYear(), now.getMonth());
  const todays = grid.filter((c) => c.isToday);
  assert.equal(todays.length, 1);
  assert.equal(todays[0].date.getDate(), now.getDate());
  // A different month has no today.
  const other = monthGrid(now.getFullYear(), (now.getMonth() + 6) % 12);
  assert.equal(other.filter((c) => c.isToday).length, 0);
});

test('monthGrid February leap year: Feb 2024 has 29 in-month cells', () => {
  const grid = monthGrid(2024, 1);
  assert.equal(grid.filter((c) => c.inMonth).length, 29);
});

test('monthGrid February non-leap: Feb 2026 has 28 in-month cells', () => {
  const grid = monthGrid(2026, 1);
  assert.equal(grid.filter((c) => c.inMonth).length, 28);
});

test('monthGrid month starting on Sunday: no leading blanks', () => {
  // Nov 2026 starts on a Sunday.
  const grid = monthGrid(2026, 10);
  assert.equal(grid[0].inMonth, true);
  assert.equal(grid[0].date.getDate(), 1);
});

// ---- addMonths -----------------------------------------------------------

test('addMonths rolls within the year', () => {
  assert.deepEqual(addMonths(2026, 7, 1), { y: 2026, m: 8 });
  assert.deepEqual(addMonths(2026, 7, -1), { y: 2026, m: 6 });
});

test('addMonths rolls across year boundaries', () => {
  assert.deepEqual(addMonths(2026, 11, 1), { y: 2027, m: 0 });
  assert.deepEqual(addMonths(2026, 0, -1), { y: 2025, m: 11 });
});

// ---- to12h / from12h ------------------------------------------------------

test('to12h maps all 24 hours into 1..12 + meridiem', () => {
  const cases = [
    [0, 12, 'AM'],   // midnight
    [1, 1, 'AM'],
    [11, 11, 'AM'],
    [12, 12, 'PM'],  // noon
    [13, 1, 'PM'],
    [23, 11, 'PM'],
  ];
  for (const [h24, h12, mer] of cases) {
    assert.deepEqual(to12h(h24), { h12, meridiem: mer }, `hour ${h24}`);
  }
});

test('from12h round-trips every hour through to12h', () => {
  for (let h = 0; h < 24; h++) {
    const { h12, meridiem } = to12h(h);
    assert.equal(from12h(h12, meridiem), h, `round-trip ${h}`);
  }
});

test('from12h accepts lowercase and any-case meridiem', () => {
  assert.equal(from12h(7, 'pm'), 19);
  assert.equal(from12h(7, 'Pm'), 19);
});

// ---- minuteOptions --------------------------------------------------------

test('minuteOptions default step 5 gives 12 options ending at 55', () => {
  const opts = minuteOptions();
  assert.deepEqual(opts, [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55]);
});

test('minuteOptions step 1 gives 60 options', () => {
  assert.equal(minuteOptions(1).length, 60);
});

// ---- isPast ---------------------------------------------------------------

test('isPast: yesterday is past regardless of time', () => {
  const now = new Date(2026, 7, 26, 12, 0); // Aug 26 2026 12:00
  const yesterday = new Date(2026, 7, 25, 23, 59);
  assert.equal(isPast(yesterday, now), true);
});

test('isPast: today earlier hour is past, later hour is not', () => {
  const now = new Date(2026, 7, 26, 12, 0);
  assert.equal(isPast(new Date(2026, 7, 26, 11, 59), now), true);
  assert.equal(isPast(new Date(2026, 7, 26, 12, 1), now), false);
});

test('isPast: exact same instant is not past (boundary)', () => {
  const now = new Date(2026, 7, 26, 12, 0);
  assert.equal(isPast(new Date(2026, 7, 26, 12, 0), now), false);
});

test('isPast: tomorrow is never past', () => {
  const now = new Date(2026, 7, 26, 23, 59);
  assert.equal(isPast(new Date(2026, 7, 27, 0, 0), now), false);
});

// ---- formatInputValue / parseInputValue ------------------------------------

test('formatInputValue produces MM/DD/YYYY hh:mm AM/PM', () => {
  const d = new Date(2026, 7, 26, 13, 32); // 1:32 PM
  assert.equal(formatInputValue(d), '08/26/2026 01:32 PM');
  const d2 = new Date(2026, 0, 3, 0, 5);   // 12:05 AM
  assert.equal(formatInputValue(d2), '01/03/2026 12:05 AM');
});

test('parseInputValue round-trips its own format', () => {
  const d = new Date(2026, 7, 26, 13, 32);
  const s = formatInputValue(d);
  const back = parseInputValue(s);
  assert.ok(back instanceof Date);
  assert.equal(back.getTime(), d.getTime());
});

test('parseInputValue accepts lowercase am/pm and single-digit hours', () => {
  const back = parseInputValue('08/26/2026 1:32 pm');
  assert.ok(back instanceof Date);
  assert.equal(back.getHours(), 13);
  assert.equal(back.getMinutes(), 32);
});

test('parseInputValue returns null on garbage', () => {
  assert.equal(parseInputValue('hello'), null);
  assert.equal(parseInputValue(''), null);
  assert.equal(parseInputValue('99/99/9999 99:99 PM'), null);
  assert.equal(parseInputValue(null), null);
});

test('parseInputValue rejects month/day impossibilities', () => {
  assert.equal(parseInputValue('13/26/2026 01:32 PM'), null); // month 13
  assert.equal(parseInputValue('02/30/2026 01:32 PM'), null); // Feb 30
});

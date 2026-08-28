// lib/schedule.js - pure scheduling math for WA Scheduler.
// Extracted so the jitter logic is unit-testable without a browser.
//
// Why jitter: a message that fires at exactly HH:MM:00 every time is a
// statistical automation fingerprint. A random 0-90s delay makes the
// send pattern look human.
//
// ESM (named export) - consumed by background.js (module SW) and tests.

'use strict';

// Spec: jitter window is 0..20 seconds.
export const MAX_JITTER_MS = 20 * 1000;

/**
 * Returns the effective send time for a job scheduled at `at`.
 * Always >= at (a message never sends early) and < at + MAX_JITTER_MS.
 * @param {number} at - scheduled epoch ms
 * @param {() => number} [rand] - injectable RNG for tests
 * @returns {number}
 */
export function effectiveSendAt(at, rand = Math.random) {
  return at + Math.floor(rand() * MAX_JITTER_MS);
}

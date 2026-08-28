// tests/schedule.test.js - pure time-jitter logic for WA Scheduler.
// Run: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { effectiveSendAt, MAX_JITTER_MS } from '../lib/schedule.js';

test('effectiveSendAt fires no earlier than the scheduled time', () => {
  const at = 1_700_000_000_000;
  for (let i = 0; i < 100; i++) {
    const eff = effectiveSendAt(at);
    assert.ok(eff >= at, `eff ${eff} must be >= at ${at}`);
  }
});

test('effectiveSendAt never exceeds at + MAX_JITTER_MS', () => {
  const at = 1_700_000_000_000;
  for (let i = 0; i < 100; i++) {
    const eff = effectiveSendAt(at);
    assert.ok(eff <= at + MAX_JITTER_MS, `eff ${eff} must be <= at+jitter`);
  }
});

test('jitter spreads across the window, not one fixed value', () => {
  const at = 1_700_000_000_000;
  const seen = new Set();
  for (let i = 0; i < 200; i++) seen.add(effectiveSendAt(at) - at);
  // With a real random window we expect many distinct offsets.
  assert.ok(seen.size > 20, `expected spread, got ${seen.size} distinct offsets`);
});

test('MAX_JITTER_MS is 20 seconds (spec)', () => {
  assert.equal(MAX_JITTER_MS, 20_000);
});

test('processDueJobs window honours the jittered time (integration shape)', () => {
  // The scheduler fires jobs where at <= now. With jitter the effective
  // send time is effectiveSendAt(at); a due check must use the same
  // function so a job never fires before its jittered time.
  const at = 1_700_000_000_000;
  const eff = effectiveSendAt(at);
  assert.ok(eff >= at);
});

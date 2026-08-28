// tests/background.wiring.test.js
//
// Feedback loop for the SW's scheduling wiring (diagnosing-bugs Phase 1).
// Mocks chrome.* and imports the REAL background.js as an ES module, then
// drives processDueJobs through the public alarm seam.
//
// Red-capable on:
// - SW fails to load as ES module (import breakage) -> no alarm listener
// - job fires before its jittered effAt (early send)
// - effAt ignored (job never sends / sends at wrong window)
// - finalize() not persisted (status stays pending)
//
// Run: node --test tests/background.wiring.test.js

import { test } from 'node:test';
import assert from 'node:assert/strict';

// ---- chrome mock (must exist BEFORE importing background.js) ----
const alarmListeners = [];
const storeData = new Map();
let sentToTabs = [];
let fakeTabs = [];

globalThis.chrome = {
  runtime: {
    onInstalled: { addListener() {} },
    onStartup: { addListener() {} },
    onMessage: { addListener() {} },
    sendMessage: async () => ({}),
    getURL: (p) => 'chrome-extension://test-ext/' + p,
  },
  storage: {
    local: {
      get: async (key) => (storeData.has(key) ? { [key]: storeData.get(key) } : {}),
      set: async (obj) => { for (const [k, v] of Object.entries(obj)) storeData.set(k, v); },
    },
  },
  alarms: {
    get: async () => undefined,
    create() {},
    onAlarm: { addListener: (fn) => alarmListeners.push(fn) },
  },
  tabs: {
    query: async () => fakeTabs,
    sendMessage: async (tabId, msg) => { sentToTabs.push(msg); return { ok: true, result: { ok: true, msgId: 'm1' } }; },
  },
  scripting: { executeScript: async () => {} },
  notifications: { create() {} },
};

// SW globals the script touches.
globalThis.self = globalThis;
globalThis.self.clients = { claim: async () => {} };
globalThis.addEventListener = () => {};   // SW 'activate' listener target

// Import the real thing.
await import('../background.js');

const tick = (scheduledTime) => {
  for (const fn of alarmListeners) fn({ name: 'tick', scheduledTime });
};
const getJobs = () => storeData.get('jobs') || [];
const setJobs = (jobs) => storeData.set('jobs', jobs);
const flush = () => new Promise((r) => setTimeout(r, 25));

test('SW loaded as ES module and registered the tick alarm listener', () => {
  assert.ok(alarmListeners.length >= 1, 'alarm listener must be registered (SW import must not have thrown)');
});

test('job never fires before its jittered effAt (early-fire guard)', async () => {
  const now = Date.now();
  setJobs([{ id: 'j-early', chatId: 'X@g.us', text: 'hi', at: now - 5_000, status: 'pending', effAt: now + 15_000 }]);
  sentToTabs = [];
  tick(now);          // tick arrives before effAt -> must NOT send
  await flush();
  assert.equal(sentToTabs.length, 0, 'must not send before effAt');
  assert.equal(getJobs()[0].status, 'pending');
});

test('job fires once effAt has passed, and is finalized as sent', async () => {
  const now = Date.now();
  const job = { id: 'j-due', chatId: 'X@g.us', text: 'hello', at: now - 30_000, status: 'pending', effAt: now - 1_000 };
  setJobs([job]);
  fakeTabs = [{ id: 7, discarded: false }];
  sentToTabs = [];
  tick(now);
  await flush();
  assert.equal(sentToTabs.length, 1, 'due job must be sent');
  assert.equal(sentToTabs[0].type, 'send');
  assert.equal(sentToTabs[0].chatId, 'X@g.us');
  assert.equal(getJobs()[0].status, 'sent', 'job must be finalized as sent and persisted');
});

test('job without a stored effAt gets one and still sends within the window', async () => {
  const now = Date.now();
  setJobs([{ id: 'j-fresh', chatId: 'Y@g.us', text: 'yo', at: now - 1_000, status: 'pending' }]);
  fakeTabs = [{ id: 7, discarded: false }];
  sentToTabs = [];
  tick(now + 60_000);  // processNow-style window: now + 60s
  await flush();
  const j = getJobs()[0];
  assert.equal(sentToTabs.length, 1, 'job in window must send');
  assert.ok(j.effAt !== undefined, 'effAt must be computed and persisted');
  assert.ok(j.effAt >= j.at && j.effAt <= j.at + 20_000, `effAt ${j.effAt} must be in [at, at+20s]`);
  assert.equal(j.status, 'sent');
});

test('missed job with no tab parks for retry, stays pending', async () => {
  const now = Date.now();
  setJobs([{ id: 'j-miss', chatId: 'Z@g.us', text: 'hm', at: now - 60_000, status: 'pending' }]);
  fakeTabs = [];       // no WA Web tab
  sentToTabs = [];
  tick(now);
  await flush();
  const j = getJobs()[0];
  assert.equal(sentToTabs.length, 0);
  assert.equal(j.status, 'pending', 'first miss stays pending for retry');
  assert.ok(j.retryAt > now, 'retryAt must be in the future');
});

test('retried job with still no tab is finalized as missed', async () => {
  const now = Date.now();
  setJobs([{ id: 'j-giveup', chatId: 'Z@g.us', text: 'hm', at: now - 600_000, status: 'pending', retryAt: now - 1_000 }]);
  fakeTabs = [];
  tick(now);
  await flush();
  assert.equal(getJobs()[0].status, 'missed', 'second miss gives up');
});

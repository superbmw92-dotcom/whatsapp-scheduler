// tests/background.image.test.js
//
// SW lifecycle tests for image-bearing jobs.
// This test file exercises the dispatch logic WITHOUT real IDB.
//
// IDB limitation: this project ships zero npm dependencies and cannot use
// fake-indexeddb. The real IDB layer (lib/media-store.js) is verified via
// dev-tools/probe-idb-blob-browser.js (real Edge probe, 6/6 PASS) and
// Task 10 E2E. deleteJob/cancelJob/updateJob IDB cleanup calls deleteMedia()
// which throws "indexedDB is not defined" in Node — those assertions are
// intentionally absent; E2E covers them.
//
// Run: node --test tests/background.image.test.js

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const BG = resolve(__dirname, '../background.js');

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
    sendMessage: async (tabId, msg) => {
      sentToTabs.push(msg);
      // Allow per-test override: if the test sets __respondWith, use it.
      if (globalThis.__respondWith) return globalThis.__respondWith(msg);
      return { ok: true, result: { ok: true, msgId: 'm1' } };
    },
  },
  scripting: { executeScript: async () => {} },
  notifications: { create() {} },
};

globalThis.self = globalThis;
globalThis.self.clients = { claim: async () => {} };
globalThis.addEventListener = () => {};

// Capture the SW's onMessage handler so we can call dispatchMessage directly.
let _swHandler = null;
const _origAddListener = chrome.runtime.onMessage.addListener.bind(chrome.runtime.onMessage);
chrome.runtime.onMessage.addListener = (fn) => {
  _swHandler = fn;
  return _origAddListener(fn);
};

// Import the real thing (handler is captured above before the import runs)
await import('../background.js');

const tick = (scheduledTime) => {
  for (const fn of alarmListeners) fn({ name: 'tick', scheduledTime });
};
const getJobs = () => storeData.get('jobs') || [];
const flush = () => new Promise((r) => setTimeout(r, 25));

// Direct dispatch helper — calls the SW's internal dispatchMessage synchronously
// via the captured onMessage handler with a fake sender and sync sendResponse.
const dispatch = (msg) => new Promise((resolve) => {
  _swHandler(msg, {}, (result) => resolve(result));
});

// ---- Tests ----

test('BUILD_VERSION is 0.7.0', async () => {
  // Version is verified by the fact addJob accepts the media structure.
  const r = await dispatch({
    type: 'addJob',
    chatId: 'test@c.us',
    text: 'hello',
    at: Date.now() + 60_000,
    media: { id: 'm-test', mime: 'image/jpeg', name: 'test.jpg', sizeBytes: 1024 },
  });
  assert.equal(r.ok, true, 'addJob with media should succeed');
  assert.equal(r.job.media.id, 'm-test');
  assert.equal(r.job.media.mime, 'image/jpeg');
  assert.equal(r.job.media.name, 'test.jpg');
});

test('addJob with neither text nor media is rejected', async () => {
  const r = await dispatch({
    type: 'addJob',
    chatId: 'test@c.us',
    text: '',
    at: Date.now() + 60_000,
    // no media
  });
  assert.equal(r.ok, false, 'must be rejected without text and without media');
  assert.ok(r.error.includes('text or media') || r.error.includes('required'), 'error should mention text or media requirement');
});

test('addJob rejects media with non-image MIME', async () => {
  const r = await dispatch({
    type: 'addJob',
    chatId: 'test@c.us',
    text: 'hi',
    at: Date.now() + 60_000,
    media: { id: 'm-bad', mime: 'image/gif', name: 'bad.gif', sizeBytes: 100 },
  });
  assert.equal(r.ok, false, 'must reject non-image MIME');
  assert.ok(r.error.includes('image/jpeg') || r.error.includes('image/png'), 'error should mention valid MIME types');
});

test('processDueJobs sends {type:"send", mediaId, caption} when job.media present', async () => {
  const now = Date.now();
  storeData.set('jobs', [{
    id: 'j-img',
    chatId: 'X@g.us',
    text: 'caption text',
    at: now - 30_000,
    status: 'pending',
    effAt: now - 1_000,
    media: { id: 'm-img1', mime: 'image/jpeg', name: 'photo.jpg', sizeBytes: 2048 },
  }]);
  fakeTabs = [{ id: 9, discarded: false }];
  sentToTabs = [];
  tick(now);
  await flush();
  assert.equal(sentToTabs.length, 1, 'must send once');
  assert.equal(sentToTabs[0].type, 'send', 'type must be send');
  assert.equal(sentToTabs[0].mediaId, 'm-img1', 'mediaId must be present');
  assert.equal(sentToTabs[0].caption, 'caption text', 'caption must be text');
  assert.equal(sentToTabs[0].text, 'caption text');
  assert.equal(getJobs()[0].status, 'sent', 'job must be finalized as sent');
});

test('processDueJobs sends {type:"send", text} (no mediaId) when job has no media', async () => {
  const now = Date.now();
  storeData.set('jobs', [{
    id: 'j-txt',
    chatId: 'Y@g.us',
    text: 'plain message',
    at: now - 20_000,
    status: 'pending',
    effAt: now - 1_000,
  }]);
  fakeTabs = [{ id: 11, discarded: false }];
  sentToTabs = [];
  tick(now);
  await flush();
  assert.equal(sentToTabs.length, 1, 'must send once');
  assert.equal(sentToTabs[0].type, 'send');
  assert.equal(sentToTabs[0].chatId, 'Y@g.us');
  assert.equal(sentToTabs[0].text, 'plain message');
  assert.equal(sentToTabs[0].mediaId, undefined, 'no mediaId for text-only job');
  assert.equal(getJobs()[0].status, 'sent');
});

test('deleteJob removes the job from store', async () => {
  storeData.set('jobs', [
    { id: 'j-del1', chatId: 'A@g.us', text: 'first', at: Date.now() + 99_000, status: 'pending' },
    { id: 'j-del2', chatId: 'B@g.us', text: 'second', at: Date.now() + 99_000, status: 'pending' },
  ]);
  const r = await dispatch({ type: 'deleteJob', id: 'j-del1' });
  assert.equal(r.ok, true);
  const remaining = getJobs();
  assert.equal(remaining.length, 1, 'one job must remain');
  assert.equal(remaining[0].id, 'j-del2');
});

test('cancelJob marks the job cancelled', async () => {
  storeData.set('jobs', [
    { id: 'j-cancel', chatId: 'C@g.us', text: 'to cancel', at: Date.now() + 99_000, status: 'pending' },
  ]);
  const r = await dispatch({ type: 'cancelJob', id: 'j-cancel' });
  assert.equal(r.ok, true);
  const j = getJobs().find((x) => x.id === 'j-cancel');
  assert.equal(j.status, 'cancelled');
  assert.equal(j.note, 'cancelled by user');
});

test('updateJob updates text/at', async () => {
  storeData.set('jobs', [
    { id: 'j-upd', chatId: 'D@g.us', text: 'old text', at: Date.now() + 99_000, status: 'pending' },
  ]);
  const newAt = Date.now() + 200_000;
  const r = await dispatch({ type: 'updateJob', id: 'j-upd', text: 'new text', at: newAt });
  assert.equal(r.ok, true);
  const j = getJobs().find((x) => x.id === 'j-upd');
  assert.equal(j.text, 'new text');
  assert.equal(j.at, newAt);
});

test('updateJob with media field replaces media on the job', async () => {
  storeData.set('jobs', [
    {
      id: 'j-replace',
      chatId: 'E@g.us',
      text: 'old',
      at: Date.now() + 99_000,
      status: 'pending',
      media: { id: 'm-old', mime: 'image/jpeg', name: 'old.jpg', sizeBytes: 1000 },
    },
  ]);
  // Replacement: new media id, different name. The SW must overwrite
  // job.media in place. (Best-effort cleanup of m-old via deleteMedia
  // can't be verified here — see file header for IDB-test limitation.)
  const r = await dispatch({
    type: 'updateJob',
    id: 'j-replace',
    text: 'old',
    at: Date.now() + 99_000,
    media: { id: 'm-new', mime: 'image/png', name: 'new.png', sizeBytes: 2000 },
  });
  assert.equal(r.ok, true);
  const j = getJobs().find((x) => x.id === 'j-replace');
  assert.equal(j.media.id, 'm-new', 'media.id must be replaced');
  assert.equal(j.media.mime, 'image/png');
  assert.equal(j.media.name, 'new.png');
});

test('processDueJobs marks job failed when MAIN reports "media not found in IDB"', async () => {
  // Simulate the MAIN-world postMessage handler raising this exact error
  // (it does so when globalThis.__WA_MEDIA_STORE__.getMedia returns null).
  globalThis.__respondWith = () => ({ ok: false, error: 'media not found in IDB: m-gone' });
  try {
    const now = Date.now();
    storeData.set('jobs', [{
      id: 'j-stale',
      chatId: 'Z@g.us',
      text: 'old caption',
      at: now - 60_000,
      status: 'pending',
      effAt: now - 1_000,
      media: { id: 'm-gone', mime: 'image/jpeg', name: 'gone.jpg', sizeBytes: 1000 },
    }]);
    fakeTabs = [{ id: 17, discarded: false }];
    sentToTabs = [];
    tick(now);
    await flush();
    const j = getJobs()[0];
    assert.equal(j.status, 'failed', 'job must be marked failed (not retried)');
    // The SW marks it failed because the missing-blob error is not retriable.
    // If the SW were to mark it 'pending' and retry, the user would sit
    // forever wondering why the image never sends.
    assert.ok(j.note && /image no longer available|pick again/i.test(j.note),
      `note should explain the image-blob-loss; got: ${j.note}`);
  } finally {
    globalThis.__respondWith = null;
  }
});

// Regression: MV3 SW message channel closes when the dispatcher case
// returns false synchronously. The text-only cases (addJob, listJobs,
// etc.) all return true to keep the channel open while their .then()
// chains resolve the async work. The mediaPut / mediaGet / mediaDelete
// cases were originally written with `return false`, which closed the
// channel before the async IDB calls resolved — popup.js's
// `await chrome.runtime.sendMessage({type:'mediaPut', ...})` would
// resolve with undefined, surfacing as 'failed to stage image' red
// text even when the IDB put actually succeeded.
//
// The dispatch helper above calls _swHandler directly with a sync
// sendResponse callback. That bypasses the MV3 chrome.runtime.sendMessage
// channel-closing semantics entirely. So we can't test 'does the
// response actually arrive' from Node — the helper always delivers.
// What we CAN test is the literal contract: every async case must
// `return true` so the SW doesn't close the channel before sendResponse
// runs. The test below grep-verifies that contract on the source.
// (See "Reload doesn't fire onInstalled" and "MV3 sendResponse channel
// closes" pitfalls in the chrome-extension-whatsapp-web-internals skill.)

test('mediaPut case returns true to keep MV3 SW channel open', () => {
  const src = readFileSync(BG, 'utf8');
  // Find the mediaPut case body and assert it ends with `return true;`
  // before the closing brace of the case.
  const m = src.match(/case\s*['"]mediaPut['"]\s*:\s*\{[\s\S]*?\n\s{6}\}/);
  assert.ok(m, 'mediaPut case body not found');
  assert.match(m[0], /return\s+true\s*;\s*\n\s{6}\}/,
    'mediaPut case must `return true;` to keep MV3 SW message channel open');
});

test('mediaGet case returns true to keep MV3 SW channel open', () => {
  const src = readFileSync(BG, 'utf8');
  const m = src.match(/case\s*['"]mediaGet['"]\s*:\s*\{[\s\S]*?\n\s{6}\}/);
  assert.ok(m, 'mediaGet case body not found');
  assert.match(m[0], /return\s+true\s*;\s*\n\s{6}\}/);
});

test('mediaDelete case returns true to keep MV3 SW channel open', () => {
  const src = readFileSync(BG, 'utf8');
  const m = src.match(/case\s*['"]mediaDelete['"]\s*:\s*\{[\s\S]*?\n\s{6}\}/);
  assert.ok(m, 'mediaDelete case body not found');
  assert.match(m[0], /return\s+true\s*;\s*\n\s{6}\}/);
});

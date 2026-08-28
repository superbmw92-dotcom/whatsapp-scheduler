// tests/watcher.resolve.test.js
//
// TDD for the current-chat watcher in injected/main-world.js.
//
// The bug: when the user clicks a different chat in WA Web, the React header
// re-renders before Store.Chat.getModelsArray() is rehydrated. A naive
// watcher calls findChatByName(name) once on the first MutationObserver
// tick and broadcasts the PREVIOUS chat's wid (because the new chat isn't
// in the models array yet). The fix is to retry: try sync findChatByName
// first; on miss, schedule one short async re-check (findChatByNameAsync
// which can also use the IndexedDB fallback). The function we extract
// here, resolveCurrentChat(deps), is the heart of that.
//
// Run: node --test tests/watcher.resolve.test.js

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveCurrentChat,
  RETRY_DELAYS_MS,
} from '../lib/watcher-resolve.js';

// ---- helpers ---------------------------------------------------------------

// Fake the dependencies. `deps` is the object the watcher builds once
// (readHeaderName, findChatByName, findChatByNameAsync, postMessage).
function makeDeps({ headerName, syncHit = null, asyncHit = null, posts = [] }) {
  return {
    readHeaderName: () => headerName,
    findChatByName: () => syncHit,
    findChatByNameAsync: async () => asyncHit,
    postMessage: (msg) => posts.push(msg),
  };
}

// Wait for the retry timers to fire. resolveCurrentChat internally
// setTimeout's RETRY_DELAYS_MS; the longest entry is ~120ms so 250ms is
// safe with a margin.
const flush = () => new Promise((r) => setTimeout(r, 250));

// ---- tests -----------------------------------------------------------------

test('resolveCurrentChat: name + sync wid → broadcasts once, no retry', async () => {
  const deps = makeDeps({
    headerName: 'Alice',
    syncHit: { wid: '111@c.us', name: 'Alice', isGroup: false },
  });
  const posts = deps.postMessage && []; // captured below
  const capturedPosts = [];
  const allDeps = { ...deps, postMessage: (m) => capturedPosts.push(m) };
  await resolveCurrentChat(allDeps);
  await flush();
  assert.equal(capturedPosts.length, 1, 'should broadcast exactly once');
  assert.equal(capturedPosts[0].chat.wid, '111@c.us');
  assert.equal(capturedPosts[0].chat.name, 'Alice');
});

test('resolveCurrentChat: no header → no broadcast, no retry', async () => {
  const capturedPosts = [];
  const allDeps = {
    readHeaderName: () => null,
    findChatByName: () => null,
    findChatByNameAsync: async () => null,
    postMessage: (m) => capturedPosts.push(m),
  };
  await resolveCurrentChat(allDeps);
  await flush();
  assert.equal(capturedPosts.length, 0, 'no name → must not broadcast');
});

test('resolveCurrentChat: sync miss but IDB hit → broadcasts after async retry', async () => {
  // The hydration race. Sync find returns null because Store.Chat hasn't
  // rehydrated yet, but findChatByNameAsync (which falls back to IDB)
  // resolves it. resolveCurrentChat must NOT broadcast on the first miss
  // and then drop the issue; it must retry and broadcast the IDB hit.
  const capturedPosts = [];
  const allDeps = {
    readHeaderName: () => 'Bob',
    findChatByName: () => null,            // hydration race
    findChatByNameAsync: async () => ({ wid: '222@c.us', name: 'Bob', isGroup: false }),
    postMessage: (m) => capturedPosts.push(m),
  };
  await resolveCurrentChat(allDeps);
  await flush();
  // Should NOT broadcast a name-only "unresolved" entry, then later the
  // resolved one. We only want the resolved one.
  const resolved = capturedPosts.filter((p) => p.chat && p.chat.wid);
  assert.ok(resolved.length >= 1, 'should eventually broadcast with wid');
  assert.equal(resolved[resolved.length - 1].chat.wid, '222@c.us');
  // Must not broadcast an unresolved name-only placeholder.
  const unresolved = capturedPosts.filter((p) => p.chat && !p.chat.wid);
  assert.equal(unresolved.length, 0, 'must not broadcast unresolved placeholder during hydration race');
});

test('resolveCurrentChat: sync miss AND async miss → no broadcast (not noise)', async () => {
  const capturedPosts = [];
  const allDeps = {
    readHeaderName: () => 'Stranger',
    findChatByName: () => null,
    findChatByNameAsync: async () => null,
    postMessage: (m) => capturedPosts.push(m),
  };
  await resolveCurrentChat(allDeps);
  await flush();
  assert.equal(capturedPosts.length, 0, 'no resolution → no broadcast');
});

test('resolveCurrentChat: short retry window (< 500ms) — addresses the "切得慢" bug', async () => {
  // The watcher should converge within a fraction of a second, not the
  // 2-4 second setTimeout retries the old code used. We measure that the
  // last broadcast (if any) happens well before 500ms after the call.
  const t0 = Date.now();
  const capturedPosts = [];
  const allDeps = {
    readHeaderName: () => 'Carol',
    findChatByName: () => null,            // hydration race
    findChatByNameAsync: async () => {
      // Simulate 80ms delay (the IDB read itself).
      await new Promise((r) => setTimeout(r, 80));
      return { wid: '333@c.us', name: 'Carol', isGroup: false };
    },
    postMessage: (m) => capturedPosts.push(m),
  };
  await resolveCurrentChat(allDeps);
  await flush();
  const elapsed = Date.now() - t0;
  assert.ok(elapsed < 500, `should converge in <500ms, took ${elapsed}ms`);
  assert.equal(capturedPosts.at(-1)?.chat?.wid, '333@c.us');
});

test('RETRY_DELAYS_MS is a short ladder (max delay < 500ms)', () => {
  assert.ok(Array.isArray(RETRY_DELAYS_MS));
  // The wall-clock budget is the max single delay, not the sum, because
  // attempts run in parallel and we return as soon as one wid resolves.
  // The user-perceived "slow switch" is bounded by this max.
  const max = Math.max(...RETRY_DELAYS_MS);
  assert.ok(max < 500, `max retry delay ${max}ms should be < 500ms (user-perceived switch time)`);
  // Each step should be short.
  for (const d of RETRY_DELAYS_MS) {
    assert.ok(d >= 0 && d <= 400, `step ${d}ms out of range`);
  }
});

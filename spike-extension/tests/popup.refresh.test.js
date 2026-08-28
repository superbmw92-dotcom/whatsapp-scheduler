// tests/popup.refresh.test.js
//
// TDD for popup.js's "auto-fill on open" path.
//
// The bug: popup.js only calls chrome.runtime.sendMessage({type:'getCurrentChat'})
// which returns the SW's last cached value. If the user switched to a
// different chat in WA Web, then opened the popup, the cached value is
// stale (and on a fresh extension load it might be null). The fix:
// popup.js's refreshCurrent() must ALSO ask for a fresh resolution from
// the main-world (getCurrentChatFresh), and prefer the fresh wid when it
// differs from the cache.
//
// We extract the "decide which to render" step into a pure function
// mergeCurrentChatReports(cacheReport, freshReport) so we can test it
// without spinning up a DOM.
//
// Run: node --test tests/popup.refresh.test.js

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeCurrentChatReports } from '../lib/popup-refresh.js';

test('mergeCurrentChatReports: fresh wid beats stale cache (the fix)', () => {
  // Cache still points to the previous chat; fresh asks WA Web for the
  // current header and resolves the new wid. Fresh should win.
  const merged = mergeCurrentChatReports(
    { wid: 'old-1@c.us', name: 'OldChat', isGroup: false },
    { wid: 'new-2@c.us', name: 'NewChat', isGroup: false }
  );
  assert.equal(merged.wid, 'new-2@c.us');
  assert.equal(merged.name, 'NewChat');
});

test('mergeCurrentChatReports: fresh has no wid but cache does → use cache', () => {
  // Fresh was racy (sync miss) and the async retry hasn't returned yet;
  // the cache has a real wid. Don't regress to "no wid" just because we
  // asked fresh.
  const merged = mergeCurrentChatReports(
    { wid: 'real@c.us', name: 'Real', isGroup: false },
    { name: 'Real', unresolved: true }
  );
  assert.equal(merged.wid, 'real@c.us');
});

test('mergeCurrentChatReports: cache null/undefined → use fresh even if unresolved', () => {
  const merged = mergeCurrentChatReports(
    null,
    { name: 'SomeChat', unresolved: true }
  );
  // No real wid available; return the fresh record so the UI at least
  // shows the chat name.
  assert.equal(merged.name, 'SomeChat');
  assert.ok(!merged.wid, 'wid is still unresolved');
});

test('mergeCurrentChatReports: both null → null', () => {
  assert.equal(mergeCurrentChatReports(null, null), null);
});

test('mergeCurrentChatReports: same chat → no-op merge', () => {
  const merged = mergeCurrentChatReports(
    { wid: 'same@c.us', name: 'Same', isGroup: true },
    { wid: 'same@c.us', name: 'Same', isGroup: true }
  );
  assert.equal(merged.wid, 'same@c.us');
  assert.equal(merged.isGroup, true);
});

test('mergeCurrentChatReports: preserves isGroup flag from fresh', () => {
  // Switched from a 1:1 chat to a group. Fresh report has isGroup:true.
  const merged = mergeCurrentChatReports(
    { wid: 'x@c.us', name: 'X', isGroup: false },
    { wid: 'y@g.us', name: 'GroupY', isGroup: true }
  );
  assert.equal(merged.isGroup, true);
});

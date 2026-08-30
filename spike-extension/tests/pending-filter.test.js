// tests/pending-filter.test.js
//
// TDD Round 1 (vertical slice, RED): pin the per-chat filter rule.
// The bug we are fixing: the floating-button modal's "Now scheduling
// for" header and the pending-jobs list both freeze at modal-open
// time. When the user clicks a different chat in WA Web while the
// modal is open, the header updates (via main-world broadcast -> SW
// -> 'currentChat' message -> popup listener) but the jobs list does
// NOT, because jobsForView() filters against the modal's module-level
// `currentChat` which is set once at openModal() and never refreshed.
//
// Fix surface:
//   1. applyPendingChatFilter(jobs, currentChat) - the pure rule.
//   2. floating-button.js - subscribe to 'currentChat' broadcasts
//      while the modal is open, and call refreshJobs() on each
//      broadcast. closeModal() removes the listener.
//
// This file tests the pure rule. The wiring/static checks live in
// tests/wiring.test.js (Round 3).
//
// Run: node --test tests/pending-filter.test.js

import { test } from 'node:test';
import assert from 'node:assert/strict';

// RED: this import does not exist yet - the file path is intentional
// for the first failing test. After R1 GREEN we'll have the file.
import { applyPendingChatFilter } from '../lib/pending-filter.js';

// ===== The "switched chat while modal open" regression =====
// This is the exact bug from the screenshot: pending list still
// shows OLD chat's job after the user clicked a new chat in WA Web.
test('applyPendingChatFilter: wid present, switch to new chat → only new chat jobs', () => {
  const jobs = [
    { id: 'a', chatId: 'OLD@g.us', status: 'pending', text: 'old one' },
    { id: 'b', chatId: 'NEW@g.us', status: 'pending', text: 'new one' },
    { id: 'c', chatId: 'OLD@g.us', status: 'sent', text: 'sent earlier' },
  ];
  // First the modal opened on OLD chat - show OLD jobs.
  const onOld = applyPendingChatFilter(jobs, { wid: 'OLD@g.us', name: 'Old' });
  assert.deepEqual(onOld.map((j) => j.id), ['a', 'c']);

  // Then the user clicks NEW chat in WA Web. Modal re-filters with
  // the new currentChat. Pending list must update.
  const onNew = applyPendingChatFilter(jobs, { wid: 'NEW@g.us', name: 'New' });
  assert.deepEqual(onNew.map((j) => j.id), ['b']);
});

// Empty jobs → empty result, regardless of chat.
test('applyPendingChatFilter: no jobs at all → empty', () => {
  const out = applyPendingChatFilter([], { wid: 'X@g.us', name: 'X' });
  assert.deepEqual(out, []);
});

// No currentChat.wid → show everything (mirrors today's behaviour
// when the user has no chat selected: see floating-button.js line
// 388's `return jobs`).
test('applyPendingChatFilter: no wid resolved → return all jobs', () => {
  const jobs = [
    { id: 'a', chatId: 'X@g.us' },
    { id: 'b', chatId: 'Y@g.us' },
  ];
  const out = applyPendingChatFilter(jobs, null);
  assert.deepEqual(out.map((j) => j.id), ['a', 'b']);
  const out2 = applyPendingChatFilter(jobs, { wid: undefined, name: 'unresolved' });
  assert.deepEqual(out2.map((j) => j.id), ['a', 'b']);
});

// Empty currentChat.wid string (defensive) → fall through to "no wid".
test('applyPendingChatFilter: wid is empty string → return all jobs', () => {
  const jobs = [{ id: 'a', chatId: 'X@g.us' }];
  const out = applyPendingChatFilter(jobs, { wid: '', name: '' });
  assert.deepEqual(out.map((j) => j.id), ['a']);
});

// All jobs are for OTHER chats (the "switched to a chat with no
// pending" case) → empty result, so the modal shows "No scheduled
// messages for this chat" instead of stale data from the previous
// chat.
test('applyPendingChatFilter: no jobs for current chat → empty', () => {
  const jobs = [
    { id: 'a', chatId: 'OTHER@g.us', status: 'pending' },
    { id: 'b', chatId: 'OTHER2@g.us', status: 'pending' },
  ];
  const out = applyPendingChatFilter(jobs, { wid: 'CURRENT@g.us', name: 'Current' });
  assert.deepEqual(out, []);
});

// Pure-function property: must not mutate input jobs.
test('applyPendingChatFilter: does not mutate input jobs', () => {
  const jobs = [{ id: 'a', chatId: 'X@g.us' }, { id: 'b', chatId: 'Y@g.us' }];
  const snapshot = JSON.parse(JSON.stringify(jobs));
  applyPendingChatFilter(jobs, { wid: 'X@g.us' });
  assert.deepEqual(jobs, snapshot);
});
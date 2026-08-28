// tests/popup.autofill.test.js
//
// TDD for the popup's "auto-fill the Chat ID input from current chat"
// behaviour. Today the popup shows the current chat in the header but
// requires the user to click "Use current chat" to copy the wid into
// the actual Chat ID input. The user wants auto-fill so they can
// skip that click when they have just navigated to the chat they
// want to schedule to.
//
// Design rule: auto-fill only when the user has NOT manually typed
// into the Chat ID input. If the user has touched the input, leave
// their value alone - never overwrite intentional input.
//
// We extract a pure function decideChatIdAutoFill({currentChat,
// inputValue, userTouched}) so the rule is testable without a DOM.
//
// Run: node --test tests/popup.autofill.test.js

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decideChatIdAutoFill } from '../lib/popup-autofill.js';

test('decideChatIdAutoFill: no currentChat → do not change input', () => {
  const out = decideChatIdAutoFill({
    currentChat: null,
    inputValue: '',
    userTouched: false,
  });
  assert.equal(out.action, 'leave');
});

test('decideChatIdAutoFill: currentChat wid present, input empty, untouched → fill', () => {
  // The "happy path": user just opened the popup on a chat they want
  // to schedule to. Auto-fill.
  const out = decideChatIdAutoFill({
    currentChat: { wid: 'X@g.us', name: 'X', isGroup: true },
    inputValue: '',
    userTouched: false,
  });
  assert.equal(out.action, 'fill');
  assert.equal(out.wid, 'X@g.us');
});

test('decideChatIdAutoFill: user has already typed → DO NOT overwrite', () => {
  // The safety guard. If the user has typed a chatId (either manually
  // or by clicking a recent chat in the picker), do not clobber it
  // with a fresh currentChat. This is the whole reason the manual
  // button exists today.
  const out = decideChatIdAutoFill({
    currentChat: { wid: 'NEW@g.us', name: 'NewChat', isGroup: false },
    inputValue: 'OLD@g.us',
    userTouched: true,
  });
  assert.equal(out.action, 'leave');
  assert.equal(out.wid, undefined);
});

test('decideChatIdAutoFill: input has value but untouched (e.g. edit-mode) → leave alone', () => {
  // If the popup is in edit-mode (filling a previously-scheduled
  // job), the chatId input is pre-populated and readOnly - the user
  // is editing time/message, not chat target. Don't touch it.
  const out = decideChatIdAutoFill({
    currentChat: { wid: 'NEW@g.us', name: 'NewChat', isGroup: false },
    inputValue: 'EXISTING@g.us',
    userTouched: false,
  });
  assert.equal(out.action, 'leave');
});

test('decideChatIdAutoFill: currentChat unresolved (no wid) → leave empty input alone', () => {
  // The fresh probe can return {name, unresolved: true} when the
  // header title didn't resolve to a chat. Don't put garbage in the
  // input; leave it empty so the user can paste manually.
  const out = decideChatIdAutoFill({
    currentChat: { name: 'Something', unresolved: true },
    inputValue: '',
    userTouched: false,
  });
  assert.equal(out.action, 'leave');
});

test('decideChatIdAutoFill: same wid already in input → no-op', () => {
  // Avoid uselessly setting input.value when it would not change. This
  // matters because setting input.value on focus can move the cursor
  // and trigger input events.
  const out = decideChatIdAutoFill({
    currentChat: { wid: 'SAME@g.us', name: 'S', isGroup: false },
    inputValue: 'SAME@g.us',
    userTouched: false,
  });
  assert.equal(out.action, 'leave');
});

test('decideChatIdAutoFill: switched chats while popup is closed → fills new wid', () => {
  // The user closed the popup on Chat A, switched to Chat B in
  // WA Web, then re-opened the popup. userTouched is still false
  // (the input was empty when they closed it), input is empty, so
  // auto-fill the new wid.
  const out = decideChatIdAutoFill({
    currentChat: { wid: 'B@g.us', name: 'B', isGroup: false },
    inputValue: '',
    userTouched: false,
  });
  assert.equal(out.action, 'fill');
  assert.equal(out.wid, 'B@g.us');
});

// tests/wiring.test.js
//
// TDD Round 3 (RED): static-analysis regression tests for the
// floating-button modal. The whole point of this file is to catch
// "forgot to wire the new state to a re-render" before it ships.
//
// The exact bug this is built to prevent: floating-button.js sets
// `currentChat` once at openModal() and never refreshes it. When the
// user clicks a different chat in WA Web, the modal's "Now
// scheduling for" header / pending-jobs list freezes at the chat
// they opened with. The fix surface is:
//
//   1. openModal() must register a chrome.runtime.onMessage listener
//      that responds to type:'currentChat'.
//   2. That listener (or a helper it calls) must update the module-
//      level `currentChat` AND call refreshJobs() so the pending
//      list re-filters with the new wid.
//   3. closeModal() must call chrome.runtime.onMessage.removeListener
//      with the same function reference.
//   4. Every place that writes to `currentChat` must also trigger a
//      render (refreshJobs + maybe renderCurrent).
//   5. lib/pending-filter.js (ESM) and lib/pending-filter.classic.js
//      must produce identical outputs for identical inputs (KEEP
//      IN SYNC invariant from the dual-file pattern).
//
// This file encodes those rules as grep-based assertions. They run
// under node:test with zero dependencies. Pattern style lifted from
// tests/send-paths-carry-mediaid pattern (see chrome-extension-
// whatsapp-web-internals skill).
//
// Run: node --test tests/wiring.test.js

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const FAB = path.join(ROOT, 'floating-button.js');
const ESM = path.join(ROOT, 'lib', 'pending-filter.js');
const CLS = path.join(ROOT, 'lib', 'pending-filter.classic.js');

function read(p) { return fs.readFileSync(p, 'utf8'); }

const fabSrc = read(FAB);
const esmSrc = read(ESM);
const clsSrc = read(CLS);

// ===== Rule 5: ESM ↔ classic mirror sync =====
test('wiring: lib/pending-filter.js (ESM) and lib/pending-filter.classic.js keep the same algorithm', () => {
  // Source-byte equality is too strict (arrow vs function(j){return}
  // surface syntax differs by design). Instead we extract the
  // three defining algorithm fragments from each file and assert
  // they all appear in both, in the same order:
  //   1. Array.isArray(jobs) guard
  //   2. currentChat.wid validity check (string + length > 0)
  //   3. Filter predicate j.chatId === wid
  // This catches the kind of drift that breaks behaviour without
  // being a cosmetic mismatch (e.g. someone deletes a guard, or
  // swaps the predicate to === vs !==).
  function tokens(src) {
    return [
      /Array\.isArray\(jobs\)\s*\?\s*jobs\s*:\s*\[\]/,
      /typeof\s+currentChat\.wid\s*===\s*['"]string['"]\s*&&\s*currentChat\.wid\.length\s*>\s*0/,
      /j\s*&&\s*j\.chatId\s*===\s*wid/,
    ].map((re) => re.test(src));
  }
  const esmTokens = tokens(esmSrc);
  const clsTokens = tokens(clsSrc);
  assert.deepEqual(esmTokens, [true, true, true],
    'ESM file is missing one of the three defining algorithm fragments');
  assert.deepEqual(clsTokens, [true, true, true],
    'classic mirror is missing one of the three defining algorithm fragments ' +
    '- they have drifted out of sync. KEEP IN SYNC invariant violated.');

  // Belt-and-braces: assert the filter PREDICATE (the part most
  // likely to drift silently) is present in both with the same
  // comparison operator. A swap from `===` to `!==` would invert
  // behaviour and only this explicit check catches it. We match
  // across function bodies, so use [\s\S]*? (anything, non-greedy)
  // instead of `[^)]*` which would stop at the first closing paren
  // of `function (j)`.
  assert.match(esmSrc, /list\.filter\([\s\S]*?j\.chatId\s*===\s*wid/);
  assert.match(clsSrc, /list\.filter\([\s\S]*?j\.chatId\s*===\s*wid/);
});

// ===== Rule 1: openModal must add a chrome.runtime.onMessage listener =====
test('wiring: openModal registers a chrome.runtime.onMessage listener that handles type:"currentChat"', () => {
  // Slice from "function openModal" to the boot section start
  // ("ensureStyle()" at module top level). Tracking exact brace depth
  // is brittle (try/catch nests arbitrarily); slicing by the known
  // boot marker is robust against any internal structure.
  const startMatch = fabSrc.match(/async\s+function\s+openModal\s*\(\s*\)\s*\{/);
  assert.ok(startMatch, 'openModal must be defined');
  const start = startMatch.index;
  const bootMatch = fabSrc.match(/^\s*ensureStyle\(\);\s*\n\s*ensureButton\(\);/m);
  assert.ok(bootMatch, 'expected module-level ensureStyle(); ensureButton(); boot sequence');
  const end = bootMatch.index;
  const body = fabSrc.slice(start, end);
  assert.match(body, /chrome\.runtime\.onMessage\.addListener/,
    'openModal body must call chrome.runtime.onMessage.addListener');
  assert.match(body, /['"]currentChat['"]/,
    'openModal listener must reference the "currentChat" message type');
});

// ===== Rule 3: closeModal must removeListener with a matching reference =====
test('wiring: closeModal removes the chrome.runtime.onMessage listener it added', () => {
  // Same slicing trick: closeModal body until the boot section.
  const startMatch = fabSrc.match(/(?:async\s+)?function\s+closeModal\s*\(\s*\)\s*\{/);
  assert.ok(startMatch, 'closeModal must be defined');
  const start = startMatch.index;
  const bootMatch = fabSrc.match(/^\s*ensureStyle\(\);\s*\n\s*ensureButton\(\);/m);
  assert.ok(bootMatch, 'expected boot sequence');
  const end = bootMatch.index;
  const body = fabSrc.slice(start, end);
  assert.match(body, /chrome\.runtime\.onMessage\.removeListener/,
    'closeModal body must call chrome.runtime.onMessage.removeListener');
});

// ===== Rule 4: every `currentChat =` write must trigger a render =====
test('wiring: every place that writes `currentChat` triggers a refreshJobs / renderJobs call', () => {
  // Find every write to the module-level `currentChat` variable.
  // Each write site must be within 400 chars (in source order) of a
  // call to refreshJobs(), renderJobs(), or refreshCurrent() — the
  // render entry points that consume the new value.
  //
  // The window is 400 chars so we don't over-constrain unrelated
  // code paths; small enough that an "assigned and forgot" bug fails.
  const LINES_PER_WRITE = 400;
  // Match reassignments, not declarations (`let currentChat = null`
  // is a declaration, not a write - we only want the runtime writes
  // that change state).
  const writes = [];
  const re = /(?<![=!<>])currentChat\s*=\s*/g;
  let m;
  while ((m = re.exec(fabSrc)) !== null) {
    // Skip the line that starts with `let currentChat`.
    const lineStart = fabSrc.lastIndexOf('\n', m.index) + 1;
    const lineHead = fabSrc.slice(lineStart, m.index);
    if (/\blet\s+$/.test(lineHead)) continue;
    writes.push(m.index);
  }

  // After the applyCurrentChat() funnel refactor, the rule is
  // exactly ONE direct write to currentChat - inside the setter.
  // Any other direct write is a bug: a caller that bypasses the
  // funnel would never re-render. (If you split the setter into
  // multiple, the >= 1 still holds.)
  assert.ok(writes.length >= 1,
    'floating-button.js should have at least 1 currentChat write ' +
    '(inside the applyCurrentChat funnel)');

  // Skip writes inside comments / docs.
  const renderedWrites = writes.filter((idx) => {
    const window = fabSrc.slice(idx, idx + LINES_PER_WRITE);
    return /\brefreshJobs\s*\(|\brenderJobs\s*\(|\brefreshCurrent\s*\(/.test(window);
  });

  // We require ALL writes to be followed by a render call within
  // the window. If even one is "naked" (writes currentChat but
  // doesn't trigger a re-render), the test fails - and that's the
  // exact shape of the bug we just fixed.
  assert.equal(renderedWrites.length, writes.length,
    'Every currentChat= write must be followed by refreshJobs/renderJobs/refreshCurrent within ' +
    `${LINES_PER_WRITE} chars. Naked writes at offsets: ${writes.filter(i => !renderedWrites.includes(i)).join(', ')}`);
});

// ===== Rule 4b: only the setter writes `currentChat =` directly =====
test('wiring: direct `currentChat =` writes are allowed ONLY inside applyCurrentChat (the funnel)', () => {
  // The applyCurrentChat() function is the single place that
  // touches the module-level `currentChat`. If a future caller
  // bypasses the funnel (e.g. someone adds `currentChat = r.chat`
  // inside a new code path), the bug returns: a write with no
  // re-render. This test pins the funnel rule.
  const setM = fabSrc.match(/function\s+applyCurrentChat\s*\([^)]*\)\s*\{([\s\S]*?)\n\s*\}/);
  assert.ok(setM, 'applyCurrentChat setter must be defined');
  const setterBody = setM[0];

  // Every `currentChat =` write outside the setter body is a bug.
  // Build the set of offsets inside the setter, then assert no
  // writes exist outside it.
  const setterStart = fabSrc.indexOf(setterBody);
  const setterEnd = setterStart + setterBody.length;
  const writeRe = /(?<![=!<>])currentChat\s*=\s*/g;
  let m;
  const outsideWrites = [];
  while ((m = writeRe.exec(fabSrc)) !== null) {
    const lineStart = fabSrc.lastIndexOf('\n', m.index) + 1;
    const lineHead = fabSrc.slice(lineStart, m.index);
    if (/\blet\s+$/.test(lineHead)) continue;       // declaration, not write
    if (m.index >= setterStart && m.index < setterEnd) continue;
    outsideWrites.push(m.index);
  }
  assert.deepEqual(outsideWrites, [],
    `Direct currentChat= writes outside the applyCurrentChat funnel are bugs. ` +
    `Found at offsets: ${outsideWrites.join(', ')}. ` +
    `All writers must funnel through applyCurrentChat() so the render rule is enforced in one place.`);
});

// ===== Bonus: the classic mirror must be loaded before floating-button.js =====
test('wiring: manifest content_scripts loads lib/pending-filter.classic.js BEFORE floating-button.js', () => {
  const manifest = read(path.join(ROOT, 'manifest.json'));
  const arr = JSON.parse(manifest).content_scripts || [];
  const cs = arr.find((c) => Array.isArray(c.js) && c.js.includes('floating-button.js'));
  assert.ok(cs, 'manifest should declare floating-button.js in a content_scripts[].js array');
  const idxMirror = cs.js.indexOf('lib/pending-filter.classic.js');
  const idxFab = cs.js.indexOf('floating-button.js');
  assert.ok(idxMirror >= 0,
    'manifest should load lib/pending-filter.classic.js into the isolated-world content_scripts');
  assert.ok(idxFab >= 0);
  assert.ok(idxMirror < idxFab,
    `lib/pending-filter.classic.js (idx ${idxMirror}) must be loaded BEFORE floating-button.js (idx ${idxFab})`);
});
// tests/header-read.test.js
//
// TDD for the pure readHeaderName function in lib/read-header.js.
//
// Bug being fixed (user report 2026-08-30):
//   When the user clicks a different chat in WA Web, the in-page modal's
//   "NOW SCHEDULING FOR" + Chat ID freeze at the PREVIOUS chat, and over
//   time drift to whatever name is loudest in the sidebar. Root cause:
//   the watcher's readHeaderName() falls through to
//   `document.querySelectorAll('[title]')` after the testid/data-tab
//   selectors miss, and that scan pulls titles from the side panel —
//   it latches onto the longest chat-row title in the sidebar instead
//   of the active conversation's header.
//
// Spec for readHeaderName(deps):
//   - MUST find the header by anchoring on `#main` (the WA Web main pane).
//   - MUST NOT read title attributes from anywhere outside `#main`.
//   - MUST NOT pull names from the side panel (#pane-side / #pane-chat-list).
//   - MUST return null when #main is missing, or when the header has no
//     title of >= 3 chars.
//   - MUST prefer the title attribute on header children, then the
//     textContent of the same nodes, in that order.
//
// Tests below construct a WA-Web-shaped DOM with a hand-rolled mini-DOM
// (no linkedom, no jsdom — the only DOM-ish primitives we need are
// querySelector('#main'), querySelector('header'), querySelectorAll with
// [data-testid="..."], [title], and the simple `header [dir="..."][title]`
// descendant selector). Zero npm deps so the test runs with stock node.
//
// Run: node --test tests/header-read.test.js

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readHeaderName } from '../lib/read-header.js';
import { makeDoc, buildWaDom } from './_dom-shim.js';

// ---- tests -----------------------------------------------------------------

test('readHeaderName: returns the #main header title (NOT sidebar)', () => {
  // The exact regression scenario: sidebar has louder/longer titles than
  // the active chat header. The function must pick the active header.
  const doc = buildWaDom({
    currentTitleAttr: 'RYS 11A-11-01 30-31 AUG 2026',
    sidebarTitles: [
      // Longer and noisier than the header — historically latched onto.
      'KSL B22-06 29-30 AUG 2026 (last message: ok thank you)',
      'R9xH Royal 10A-21-03A Cleaning',
    ],
  });
  const name = readHeaderName({ root: doc });
  assert.equal(name, 'RYS 11A-11-01 30-31 AUG 2026');
});

test('readHeaderName: NEVER returns a sidebar chat title, even if header has none', () => {
  // If the header is somehow missing/empty, return null. Pulling a sidebar
  // name would broadcast the wrong chat (the exact bug).
  const doc = buildWaDom({
    currentTitleAttr: '', // intentionally blank
    sidebarTitles: ['Sidebar chat that must NOT leak through'],
  });
  const name = readHeaderName({ root: doc });
  assert.notEqual(name, 'Sidebar chat that must NOT leak through');
  assert.equal(name, null);
});

test('readHeaderName: returns null when #main is missing', () => {
  const doc = makeDoc(`<body>
    <div id="pane-side"><div title="KSL B22-06 29-30 AUG 2026">…</div></div>
  </body>`);
  assert.equal(readHeaderName({ root: doc }), null);
});

test('readHeaderName: rejects placeholder titles shorter than 3 chars', () => {
  // WA's avatar initial placeholders ("R", "S") used to latch onto the
  // first selector miss. Require >= 3 chars.
  const doc = buildWaDom({
    currentTitleAttr: 'R', // placeholder
    sidebarTitles: ['KSL B22-06'],
  });
  assert.equal(readHeaderName({ root: doc }), null);
});

test('readHeaderName: ignores data-tab="8" fallback that hit the sidebar in old WA builds', () => {
  // The old code's fallback `[data-tab="8"]` landed on a sidebar element
  // (per user report). The new spec must NOT consult that selector at all.
  const doc = makeDoc(`<body>
    <div id="pane-side">
      <div data-tab="8" title="Loud sidebar element">Sidebar</div>
    </div>
    <div id="main">
      <header>
        <div data-testid="conversation-info-header-chat-title"
             title="Real current chat">Real current chat</div>
      </header>
    </div>
  </body>`);
  assert.equal(readHeaderName({ root: doc }), 'Real current chat');
});

test('readHeaderName: prefers title attribute over textContent when both exist', () => {
  // WA sometimes renders long titles truncated in the visible DOM but
  // full in the title attribute (used as hover tooltip). Prefer the full
  // attribute over the truncated text.
  const doc = makeDoc(`<body>
    <div id="main">
      <header>
        <div data-testid="conversation-info-header-chat-title"
             title="Full long chat subject">
          Full lon…
        </div>
      </header>
    </div>
  </body>`);
  assert.equal(readHeaderName({ root: doc }), 'Full long chat subject');
});

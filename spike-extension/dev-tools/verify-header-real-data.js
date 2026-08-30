// dev-tools/verify-header-real-data.js
//
// Real-data verification of the chat-header reader. Reconstructs a
// WA-Web-shaped DOM from the user's screenshot, runs BOTH the old
// readHeaderName chain (the buggy one) and the new lib/read-header.js
// readHeaderName (the proposed fix) against the same DOM, and prints
// which one returns the correct open chat.
//
// This is not a unit test — it's a one-shot verification using the
// actual data visible in the user's bug-report screenshot.
//
// Zero npm dependencies: builds the DOM with the same hand-rolled mini
// parser the unit tests use (tests/_dom-shim.js). Copy-pasted here to
// keep dev-tools runnable from a fresh clone (no symlinks / no
// relative-import trickery across the dev/ test/ lib boundaries).
//
// Run: node dev-tools/verify-header-real-data.js

import { readHeaderName as readHeaderNameNew } from '../lib/read-header.js';
import { makeDoc } from '../tests/_dom-shim.js';

const sidebarRows = [
  'R9 @(CS) KSL +1',
  'My Openclaw',
  'Today Booking',
  'Note book for R9',
  'R9 pending open Group',
  'MANIAM niam KSL B',
  'Jacky Yoke Loong R9 Ab R',
  'RYS 11A-11-01 30-31 AUG 2026',     // ← the chat the user has open
  'R9 KSL ALL CLEANING GROUP',
  'R9 KSL MAIN Cleaning Group',
  'DangaBay Cleaning Group',
  'R9XM Royal 11A-11-01 Cleaning',
  'KSL B22-06 29-30 AUG 2026',         // ← this is what the modal currently shows
  'RYS 10A-21-03A 30 AUG-01 SEP 2026',
  'DangaBay Cleaning Group',
];
const activeChatTitle = 'RYS 11A-11-01 30-31 AUG 2026';

// Mimic the WA Web DOM shape as observed in the user's screenshot:
//   - #pane-side has the chat list with [title] on each row
//   - #main contains <header> with the active chat's title
//   - the new WA build no longer has [data-testid="conversation-header"]
//     and the [data-tab="8"] fallback is no longer the conversation header
//   - we add a stale [data-tab="8"] element OUTSIDE #main to mimic that
const sidebar = sidebarRows.map((r) => `<div title="${r}">${r}</div>`).join('');
const html = `<body>
  <div id="pane-side">${sidebar}</div>
  <div id="main">
    <header>
      <div data-testid="conversation-info-header-chat-title" title="${activeChatTitle}">${activeChatTitle}</div>
    </header>
  </div>
  <div data-tab="8" title="STALE_SIDEBAR_NOISE">noise</div>
</body>`;

const document = makeDoc(html);

// ---- OLD chain (verbatim from injected/main-world.js before this fix) -----
function readHeaderNameOld(doc) {
  const header = doc.querySelector(
    '[data-testid="conversation-header"], [data-tab="8"]'
  );
  if (!header) return null;
  const narrow = [
    '[data-testid="conversation-info-header-chat-title"]',
    '[data-testid="conversation-subtitle"]',
    'header [dir="auto"][title]',
  ];
  for (const sel of narrow) {
    const nodes = header.querySelectorAll(sel);
    for (const n of nodes) {
      const t = (n.getAttribute('title') || n.textContent || '').trim();
      if (t && t.length >= 3) return t;
    }
  }
  let best = null;
  doc.querySelectorAll('[title]').forEach((el) => {
    const t = (el.getAttribute('title') || '').trim();
    if (!t || t.length < 3) return;
    if (t.length > (best?.length || 0)) best = t;
  });
  return best;
}

const oldResult = readHeaderNameOld(document);
const newResult = readHeaderNameNew({ root: document });

const mark = (ok) => (ok ? '✅' : '❌');
console.log('Active chat (from screenshot) :', JSON.stringify(activeChatTitle));
console.log('OLD readHeaderName returns    :', JSON.stringify(oldResult),
  mark(oldResult === activeChatTitle));
console.log('NEW readHeaderName returns    :', JSON.stringify(newResult),
  mark(newResult === activeChatTitle));
console.log();
const verdict = oldResult !== activeChatTitle && newResult === activeChatTitle;
console.log(verdict
  ? 'PASS — OLD chain returns wrong chat, NEW chain returns correct chat (regression reproduced + fix verified)'
  : `UNEXPECTED — old=${oldResult} new=${newResult} expected=${activeChatTitle}`);
process.exit(verdict ? 0 : 1);

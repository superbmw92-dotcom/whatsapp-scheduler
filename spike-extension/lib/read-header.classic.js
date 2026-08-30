// lib/read-header.classic.js
//
// Classic-script (no `export`/`import` statements) mirror of
// lib/read-header.js. Loaded as a MAIN-world content script BEFORE
// lib/watcher-resolve.classic.js so that by the time
// startCurrentChatWatcher() runs, globalThis.__WA_READ_HEADER__ is
// already populated and main-world.js can call readHeaderName without
// having the function defined inline.
//
// Source of truth for the algorithm is lib/read-header.js (the ESM
// version with the unit tests). This file is the classic-script
// mirror so the function can run in MV3 content scripts.
//
// KEEP IN SYNC with lib/read-header.js (the unit tests cover the ESM
// version, not this one).
//
// Bug being fixed (user report 2026-08-30):
//   The watcher used to fall through to `document.querySelectorAll(
//   '[title]')` after the testid/data-tab selectors missed, pulling
//   titles from the side panel. Anchoring on `#main` is the fix.

'use strict';
(function () {
  if (typeof globalThis === 'undefined') return;
  if (globalThis.__WA_READ_HEADER__) return; // idempotent

  function readHeaderName(deps) {
    const r = (deps && deps.root) || (typeof document !== 'undefined' ? document : null);
    if (!r || typeof r.querySelector !== 'function') return null;

    // Anchor: WA Web's main conversation pane. Present in every recent
    // build. The whole point of this function is to NEVER search
    // outside this subtree — that's the bug.
    const main = r.querySelector('#main');
    if (!main) return null;

    const header = main.querySelector('header');
    if (!header) return null;

    // Narrow, ordered selectors inside #main header.
    const narrow = [
      '[data-testid="conversation-info-header-chat-title"]',
      '[data-testid="conversation-subtitle"]',
      'header [dir="auto"][title]',
    ];
    for (const sel of narrow) {
      const nodes = header.querySelectorAll(sel);
      for (const n of nodes) {
        const t = (n.getAttribute && (n.getAttribute('title') || '').trim())
          || (n.textContent || '').trim();
        if (t && t.length >= 3) return t;
      }
    }
    return null;
  }

  globalThis.__WA_READ_HEADER__ = { readHeaderName };
})();

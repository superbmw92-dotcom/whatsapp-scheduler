// lib/read-header.js
//
// Pure, testable reader for WA Web's currently-open chat header.
//
// Bug being fixed (user report 2026-08-30):
//   The watcher in injected/main-world.js used to fall through to
//   `document.querySelectorAll('[title]')` after the testid/data-tab
//   selectors missed. That scan pulled titles from the side panel
//   (#pane-side) — the chat list rows are full of long [title] attrs —
//   and latched onto them instead of the active conversation's header.
//   Result: the in-page modal's "NOW SCHEDULING FOR" + Chat ID froze
//   at whatever sidebar row was loudest at the moment, and drifted
//   around whenever the sidebar re-rendered.
//
// Fix:
//   Anchor the search on `#main` — the WA Web main conversation pane
//   (present in every build I've seen for years). Read ONLY inside
//   `#main header`. If we can't find a usable title there, return null
//   rather than fall back to a wider scan that might catch sidebar
//   noise. The UI will then show "(no chat selected)" / "(no wid
//   resolved)" instead of broadcasting a wrong chat — which is the
//   lesser evil.
//
// API:
//   readHeaderName({ root }) -> string | null
//     root: a Document or Element (tests inject linkedom's shim;
//           production code passes `document`).
//
// The function is intentionally side-effect-free and synchronous so
// the existing watcher in injected/main-world.js can keep using the
// exact same call shape it used inline.

/**
 * Read the title text of the active conversation header in WA Web.
 *
 * @param {{root?: Document|Element}} deps
 * @returns {string|null} the chat title, or null when nothing usable found
 */
export function readHeaderName({ root } = {}) {
  const r = root || (typeof document !== 'undefined' ? document : null);
  if (!r) return null;

  // WA Web's main conversation pane — present in every recent build.
  // Restricting the search to this subtree is the WHOLE point of the
  // function: the old code's bug was that a wider scan caught the
  // sidebar. If `#main` is missing we're on the wrong page entirely.
  const main = r.querySelector ? r.querySelector('#main') : null;
  if (!main) return null;

  const header = main.querySelector('header');
  if (!header) return null;

  // Narrow, ordered selectors. Each is a leaf node that contains ONLY
  // the chat title or subject text. We require >= 3 chars so we don't
  // latch onto a React placeholder ("r", empty node) before the actual
  // title has rendered, and we never widen to the whole subtree.
  //
  // Note: data-testid was removed in newer WA Web builds, so the
  // testid selector is just one option among several. The real anchor
  // is `#main header` — that's what kept WA's header identifiable
  // across years of rebuilds.
  const narrow = [
    '[data-testid="conversation-info-header-chat-title"]',
    '[data-testid="conversation-subtitle"]',
    'header [dir="auto"][title]',
  ];
  for (const sel of narrow) {
    const nodes = header.querySelectorAll(sel);
    for (const n of nodes) {
      // Prefer the `title` attribute (full text, used as hover tooltip)
      // over the visible textContent (often truncated for layout).
      const t = (n.getAttribute && (n.getAttribute('title') || '').trim())
        || (n.textContent || '').trim();
      if (t && t.length >= 3) return t;
    }
  }

  // No usable title inside #main header. Returning null is the spec —
  // NOT falling through to a wider scan, which is exactly the bug.
  return null;
}

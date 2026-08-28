// lib/popup-refresh.js
//
// Pure merger for the popup's "auto-fill on open" path.
//
// The bug: popup.js's refreshCurrent() only asked the SW for the cached
// currentChat, and the SW only knows what the MAIN-world watcher has
// reported. If the user switched to a different chat while the popup was
// closed, the cache may be stale (or null on a fresh extension load).
//
// The fix in popup.js is to ALSO call getCurrentChatFresh, which goes
// straight to the main-world to re-resolve the current header. Then we
// have two records:
//
//   cacheReport = the SW's last known currentChat (might be stale)
//   freshReport = what the main-world says RIGHT NOW
//
// This function decides which one to render. The rule is "fresh wid
// wins; if fresh has no wid but cache does, keep cache; if cache is
// empty, render the fresh record even if it's just a name". This way
// the UI never goes BACKWARD (cache has wid, fresh is unresolved → keep
// cache) but always moves FORWARD when fresh has a real answer.
//
// Loaded as ES module for node:test; consumed by popup.js via a tiny
// adapter that wraps DOM updates around the pure merge.

/**
 * Pick which currentChat to render given a cache hit and a fresh
 * resolution. Either may be null/undefined. See file header for the
 * decision rule.
 *
 * Returns the chosen chat object (or null if both are null).
 */
export function mergeCurrentChatReports(cacheReport, freshReport) {
  // Both empty.
  if (!cacheReport && !freshReport) return null;

  // No fresh probe at all (probe was skipped or failed) → use cache.
  if (!freshReport) return cacheReport || null;

  // No cache (fresh load) → use fresh even if it's just a name.
  if (!cacheReport) return freshReport;

  const cacheWid = cacheReport.wid || null;
  const freshWid = freshReport.wid || null;

  // Fresh has a real wid and the cache has nothing or a different wid.
  // Always prefer fresh — it was just resolved against the current page.
  if (freshWid && freshWid !== cacheWid) {
    return freshReport;
  }

  // Same wid, or fresh has no wid — keep the cache (don't regress to
  // "name only" when the cache has the real wid).
  return cacheReport;
}

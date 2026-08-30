// lib/pending-filter.js
//
// Pure filter for the floating-button modal's pending-jobs list.
//
// The rule (mirrors the existing `jobsForView` in floating-button.js):
//   - if currentChat has a real wid, return only jobs whose chatId
//     matches that wid
//   - otherwise (no chat resolved, or wid empty), return the full list
//
// This module is the single source of truth for the filter rule.
// The classic-script mirror (lib/pending-filter.classic.js) exposes
// the same function on `globalThis.__WA_PENDING_FILTER__` for
// floating-button.js to call - the ESM file is tested under
// node:test, the classic mirror is the browser-side surface.

/**
 * Filter jobs to those matching the current chat's wid.
 *
 * @param {Array<{chatId?: string}>} jobs
 * @param {{wid?: string|null, name?: string}|null|undefined} currentChat
 * @returns {Array} new array; never mutates input
 */
export function applyPendingChatFilter(jobs, currentChat) {
  // Always copy - callers (modal render loop) iterate the result;
  // mutating the SW-cached list would be a footgun.
  const list = Array.isArray(jobs) ? jobs : [];
  const wid = currentChat && typeof currentChat.wid === 'string' && currentChat.wid.length > 0
    ? currentChat.wid
    : null;
  if (!wid) return list.slice();
  return list.filter((j) => j && j.chatId === wid);
}
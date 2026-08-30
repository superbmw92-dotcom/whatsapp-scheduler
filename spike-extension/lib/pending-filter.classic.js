// lib/pending-filter.classic.js
//
// Classic-script (no `export`/`import` statements) version of
// lib/pending-filter.js. Content scripts run as classic scripts in
// MV3 and cannot use ESM syntax, so we mirror the same logic here
// and publish it on `globalThis.__WA_PENDING_FILTER__`.
//
// floating-button.js reads `globalThis.__WA_PENDING_FILTER__` at
// call time (with a defensive fallback), and the manifest's
// `content_scripts[].js` array loads this file BEFORE floating-button.js
// so the namespace is always populated by the time renderJobs() runs.
//
// KEEP IN SYNC with lib/pending-filter.js (the unit tests cover the
// ESM version, not this one). Any logic change here MUST also land
// in lib/pending-filter.js.

'use strict';
(function () {
  if (typeof globalThis === 'undefined') return;
  if (globalThis.__WA_PENDING_FILTER__) return; // idempotent

  function applyPendingChatFilter(jobs, currentChat) {
    const list = Array.isArray(jobs) ? jobs : [];
    const wid = currentChat && typeof currentChat.wid === 'string' && currentChat.wid.length > 0
      ? currentChat.wid
      : null;
    if (!wid) return list.slice();
    return list.filter(function (j) { return j && j.chatId === wid; });
  }

  globalThis.__WA_PENDING_FILTER__ = { applyPendingChatFilter };
})();
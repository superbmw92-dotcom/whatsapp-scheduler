// lib/watcher-resolve.classic.js
//
// Classic-script (no `export`/`import` statements) version of
// lib/watcher-resolve.js. Loaded as a MAIN-world content script
// BEFORE injected/main-world.js so that when startCurrentChatWatcher()
// runs, globalThis.__WA_WATCHER_RESOLVE__ is already populated.
//
// Source of truth for the algorithm is lib/watcher-resolve.js (the ESM
// version with the unit tests). This file is the classic-script mirror
// so the algorithm can run in MV3 content scripts. If you change the
// algorithm, change BOTH files.
//
// KEEP IN SYNC with lib/watcher-resolve.js (the unit tests cover the
// ESM version, not this one).

'use strict';
(function () {
  if (typeof globalThis === 'undefined') return;
  if (globalThis.__WA_WATCHER_RESOLVE__) return; // idempotent

  const RETRY_DELAYS_MS = Object.freeze([0, 80, 200, 400]);

  async function resolveCurrentChat(deps) {
    const { readHeaderName, findChatByName, findChatByNameAsync, postMessage } = deps;
    if (typeof readHeaderName !== 'function') return null;
    const name = readHeaderName();
    if (!name) return null;

    // Build the ladder of attempts. Each entry is a function returning
    // a Promise<chat|null>. The first entry is the immediate sync hit;
    // the rest go through the async path (which has the IDB fallback).
    //
    // The attempts run in PARALLEL and we resolve as soon as ANY one
    // of them returns a hit with a wid. Wall-clock is bounded by the
    // SLOWEST ladder step, not the sum.
    const attempts = [
      async () => findChatByName(name),
      ...RETRY_DELAYS_MS.slice(1).map((delay) => async () => {
        await new Promise((r) => setTimeout(r, delay));
        return findChatByNameAsync(name);
      }),
    ];

    let best = null;
    let resolved = false;
    await new Promise((outerResolve) => {
      let pending = attempts.length;
      const finish = () => { if (--pending === 0) outerResolve(); };
      for (const attempt of attempts) {
        Promise.resolve()
          .then(attempt)
          .then((hit) => {
            if (resolved) return;
            if (hit && hit.wid) {
              resolved = true;
              postMessage({ chat: hit });
              best = hit;
              outerResolve();
              return;
            }
            if (hit && hit.name && !best) best = hit;
          })
          .catch(() => { /* swallow per-attempt errors */ })
          .finally(finish);
      }
    });
    return best;
  }

  globalThis.__WA_WATCHER_RESOLVE__ = {
    resolveCurrentChat,
    RETRY_DELAYS_MS,
  };
})();

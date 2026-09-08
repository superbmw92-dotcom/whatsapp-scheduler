// injected/injector.js — isolated-world content script that bootstraps the
// MAIN-world WPP bridge.
//
// Phase 3 only: this file is NOT yet wired into manifest.json. Phase 4 adds
// the content_scripts entry. Until then, injector.js is orphaned source.
//
// When wired (Phase 4), this script runs once per WA Web page load:
//   1. Wait for `#side` (WA Web sidebar element). Confirms WA Web has
//      hydrated enough to be safe to inject.
//   2. Inject `injected/wpp.js` into MAIN world via <script src=...>.
//      WPP.js hijacks WA Web's webpack module registry
//      (webpackChunkwhatsapp_web_client) and overrides WAWebSendMsgChatAction
//      + WAWebMediaMmsV4Upload et al with its own implementations, while
//      reusing WA Web's existing WAWebSocketModel (no second socket, no
//      double-socket ban risk).
//   3. Inject `injected/main.js` into MAIN world. main.js attaches a
//      wppReady() check and exposes window.__WA__.sendText / sendFile.
//   4. Apply the link-preview mitigation
//      (WPP.config.linkPreviewApiServers = []) immediately after WPP loads.
//      Three Brazilian link-preview endpoints
//      (cobrancas.uppermesh.com.br, wajsapi.titanchat.com.br,
//      wppc-linkpreview.cloudtrix.com.br) would otherwise be fetched by
//      every URL pasted into a scheduled message.
//
// Vendor source: wppconnect/wa-js v4.6.0 (Apache-2.0). See
// injected/wpp.LICENSE.txt and injected/wpp.SHA256 for the integrity hash.

'use strict';

// Inject a classic script from the extension origin into the page's MAIN
// world. Resolves on script load, rejects on load error. Borrowed shape from
// the WA Scheduler v2.1.17 reference CRX (injector.js:5-19).
//
// SENTINEL: we need to verify that wpp.js's bundle IIFE actually ran past
// its first executable statement, not just that <script src=...> network-
// loaded. We do this by writing a property on `document` (an isolated-world
// / MAIN-world shared object) BEFORE injecting; if the bundle IIFE has
// executed anything that touches `document` (and the wppconnect/wa-js
// v4.6.0 bundle does so in its first synchronously-executed module), the
// property remains; if the IIFE aborts before that, our own property is
// still there too — so this isn't a useful test of "did the bundle run".
//
// The more reliable signal is: did `window.WPP` become defined after load?
// injectScript() can't see that directly (isolated vs MAIN world), but the
// caller's post-load check of `typeof window.WPP` (via a probe injected
// after wpp.js) covers that. So injectScript() here just resolves on
// <script onload> with no extra trickery — keep it boring and reliable.
function injectScript(file) {
  return new Promise((resolve, reject) => {
    try {
      const s = document.createElement('script');
      s.src = chrome.runtime.getURL(file);
      s.async = false;
      s.onload = () => { try { s.remove(); } catch (_) {} resolve(); };
      s.onerror = (err) => { try { s.remove(); } catch (_) {} reject(err || new Error('script load error')); };
      (document.head || document.documentElement).appendChild(s);
    } catch (e) {
      reject(e);
    }
  });
}

// Wait until window.__WA__.wppReady() returns true. Resolves fast on the
// happy path (WPP hijacks synchronously on script load), gives up after
// 15 seconds with a clear error so the SW / popup can surface "WPP failed
// to load" instead of hanging silently.
async function waitForWppReady(timeoutMs = 15000) {
  const start = Date.now();
  // Wait one microtask tick first to let wpp.js finish its bootstrap IIFE.
  await new Promise((r) => setTimeout(r, 0));
  while (Date.now() - start < timeoutMs) {
    try {
      if (window.__WA__ && typeof window.__WA__.wppReady === 'function'
          && window.__WA__.wppReady()) {
        return true;
      }
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
}

// Apply the link-preview mitigation from inside MAIN world. main.js already
// does this on its own boot, but we re-apply here in case wppReady() raced
// ahead of the mitigation (defensive).
//
// WA Web's CSP forbids inline <script> elements ("script-src 'self'
// 'wasm-unsafe-eval' 'inline-specification-rules'"). So we can't appendChild
// a <script> with textContent. Instead we append a <script src=...> that
// points at a tiny inline-free helper file -- but we have no such file yet.
// Workaround: dispatch a CustomEvent that main.js listens for (added in
// Phase 4b) OR call into window.__WA__ if it's already up. For Phase 4a we
// just log that the mitigation is best-effort and rely on main.js's eager
// applyLinkPreviewMitigation() at boot time.
async function applyLinkPreviewMitigation() {
  // Best-effort: main.js calls applyLinkPreviewMitigation() on its own
  // boot (see injected/main.js), which is the canonical path. We don't
  // re-apply here because WA Web's CSP blocks inline scripts and there
  // is no external helper file we can load yet. Phase 4b may add a
  // dedicated helper if we discover wppReady() races ahead of main.js.
}

// Top-level kickoff. Polls for #side, then injects WPP + main.
(async function bootstrap() {
  // 1. Wait for the WA Web sidebar to confirm the page is interactive.
  const sideWaitStart = Date.now();
  while (Date.now() - sideWaitStart < 30000) {
    if (document.getElementById('side')) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  if (!document.getElementById('side')) {
    console.warn('[WA Scheduler] injector.js: WA Web #side never appeared; aborting WPP bridge bootstrap');
    return;
  }

  try {
    // 2. Inject wpp.js (vendor bundle).
    try { console.log('[WA Scheduler] injector: loading wpp.js'); } catch (_) {}
    await injectScript('injected/wpp.js');
    try { console.log('[WA Scheduler] injector: wpp.js loaded; window.WPP type =',
      typeof window.WPP); } catch (_) {}
    // 3. Inject main.js (our MAIN-world bridge).
    try { console.log('[WA Scheduler] injector: loading main.js'); } catch (_) {}
    await injectScript('injected/main.js');
    try { console.log('[WA Scheduler] injector: main.js loaded; window.__WA__ type =',
      typeof window.__WA__, '; wppReady() =',
      window.__WA__ && typeof window.__WA__.wppReady === 'function'
        ? window.__WA__.wppReady() : 'no __WA__'); } catch (_) {}
    // 4. Defensive link-preview mitigation (main.js already does this too).
    await applyLinkPreviewMitigation();
    // 5. Wait for the bridge surface to come up.
    const ready = await waitForWppReady(15000);
    try { console.log('[WA Scheduler] WPP bridge', ready ? 'ready' : 'TIMEOUT',
      '— window.__WA__ =', typeof window.__WA__,
      '— window.WPP =', typeof window.WPP,
      '— WPP.chat =', window.WPP && typeof window.WPP.chat,
      '— sendFileMessage =', window.WPP && window.WPP.chat && typeof window.WPP.chat.sendFileMessage); } catch (_) {}
  } catch (e) {
    try { console.error('[WA Scheduler] injector.js: WPP bridge failed to load:', String(e && e.message || e), '\n', e && e.stack); } catch (_) {}
  }
})();

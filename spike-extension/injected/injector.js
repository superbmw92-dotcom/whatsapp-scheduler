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
function injectScript(file) {
  return new Promise((resolve, reject) => {
    try {
      const s = document.createElement('script');
      s.src = chrome.runtime.getURL(file);
      s.async = false;
      s.onload = () => { try { s.remove(); } catch (_) {} resolve(); };
      s.onerror = (err) => { try { s.remove(); } catch (_) {} reject(err); };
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
async function applyLinkPreviewMitigation() {
  try {
    // We can't poke MAIN-world WPP directly from isolated world, so we use
    // the same <script> injection pattern but with an inline body that runs
    // in MAIN world and returns synchronously via a window.__WA_PATCH flag.
    const s = document.createElement('script');
    s.textContent = "try { if (window.WPP && window.WPP.config) window.WPP.config.linkPreviewApiServers = []; } catch (e) {}";
    s.async = false;
    (document.head || document.documentElement).appendChild(s);
    s.remove();
  } catch (_) {}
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
    await injectScript('injected/wpp.js');
    // 3. Inject main.js (our MAIN-world bridge).
    await injectScript('injected/main.js');
    // 4. Defensive link-preview mitigation (main.js already does this too).
    await applyLinkPreviewMitigation();
    // 5. Wait for the bridge surface to come up.
    const ready = await waitForWppReady(15000);
    try { console.log('[WA Scheduler] WPP bridge', ready ? 'ready' : 'TIMEOUT'); } catch (_) {}
  } catch (e) {
    try { console.error('[WA Scheduler] injector.js: WPP bridge failed to load:', String(e && e.message || e)); } catch (_) {}
  }
})();

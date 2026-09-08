// injected/main.js — MAIN-world WPP bridge.
//
// Loaded into the WA Web page context by injected/injector.js after the
// `side` element appears. Exposes a tiny surface on window.__WA__ that the
// isolated-world content-bridge.js already tunnels to from the popup and SW:
//
//   window.__WA__.sendText(chatId, text)                   -> Promise<{ok, msgId?, error?}>
//   window.__WA__.sendFile(chatId, dataUrl, filename, cap) -> Promise<{ok, msgId?, error?}>
//   window.__WA__.wppReady()                                -> boolean
//
// Vendor: wppconnect/wa-js v4.6.0 (Apache-2.0).
//   See injected/wpp.LICENSE.txt and injected/wpp.SHA256 for the integrity
//   hash and license text. The vendor file is loaded by injector.js via
//   <script src="chrome.runtime.getURL('injected/wpp.js')">.
//
// Phase 3 only: this file is loaded by injector.js but NOT yet wired into
// manifest.json. Phase 4 wires it in. Until then, this file is orphaned
// source — its only job is to compile and run when injector.js loads it.

(function () {
  'use strict';

  // Idempotent guard: WA Web tab + content_scripts may both load this twice
  // on Reload. Top-level const re-declaration throws SyntaxError, so wrap
  // everything and bail out on the second load.
  if (globalThis.__WA_LOAD_MAIN__) return;
  globalThis.__WA_LOAD_MAIN__ = true;

  // wppReady() reflects whether WPP has finished hijacking WA Web's webpack
  // modules. injector.js waits for this before exposing window.__WA__.
  function wppReady() {
    return !!(
      typeof globalThis.WPP !== 'undefined' &&
      globalThis.WPP &&
      globalThis.WPP.chat &&
      typeof globalThis.WPP.chat.sendFileMessage === 'function' &&
      typeof globalThis.WPP.chat.sendTextMessage === 'function'
    );
  }

  // Apply the link-preview fetch mitigation immediately after WPP loads.
  // Reference (ponytail research 2026-09-09): WPP.config.linkPreviewApiServers
  // defaults to three Brazilian link-preview endpoints. Setting to [] disables
  // the WPP-managed preview path. WA Web's own native link preview still
  // works (separate code path).
  function applyLinkPreviewMitigation() {
    try {
      if (globalThis.WPP && globalThis.WPP.config) {
        globalThis.WPP.config.linkPreviewApiServers = [];
        return true;
      }
    } catch (_) {}
    return false;
  }

  // Pure validation inlined so this file stands alone (no require() / import
  // in MAIN world). Mirrors lib/wpp-bridge.js — keep in sync.
  function isValidDataUrl(s) {
    if (typeof s !== 'string') return false;
    if (s.length < 22) return false;
    if (!s.startsWith('data:')) return false;
    return /^data:[a-zA-Z0-9.+\-/]+(?:;charset=[a-zA-Z0-9.+\-/]+)?;base64,[A-Za-z0-9+/=\r\n]+$/.test(s);
  }

  async function sendText(chatId, text) {
    if (!wppReady()) return { ok: false, error: 'WPP not ready' };
    if (!chatId || typeof chatId !== 'string') {
      return { ok: false, error: 'chatId required' };
    }
    try {
      const result = await globalThis.WPP.chat.sendTextMessage(chatId, text || '');
      return {
        ok: true,
        msgId: (result && result.id && result.id._serialized) || (result && result.id) || null,
      };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  }

  async function sendFile(chatId, dataUrl, filename, caption) {
    if (!wppReady()) return { ok: false, error: 'WPP not ready' };
    if (!chatId || typeof chatId !== 'string') {
      return { ok: false, error: 'chatId required' };
    }
    if (!isValidDataUrl(dataUrl)) {
      return { ok: false, error: 'invalid dataUrl' };
    }
    try {
      const opts = {
        type: 'auto',
        caption: caption || '',
        filename: filename || 'image',
        isAudio: false,
      };
      const result = await globalThis.WPP.chat.sendFileMessage(chatId, dataUrl, opts);
      return {
        ok: true,
        msgId: (result && result.id && result.id._serialized) || (result && result.id) || null,
      };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  }

  // Publish the API. Injector.js calls applyLinkPreviewMitigation() and waits
  // for wppReady() before it considers this MAIN-world bridge live.
  globalThis.__WA__ = Object.assign(globalThis.__WA__ || {}, {
    wppReady,
    sendText,
    sendFile,
  });

  // Eagerly apply the link-preview mitigation if WPP is already there (it
  // usually is, because injector.js loads wpp.js BEFORE main.js).
  try { applyLinkPreviewMitigation(); } catch (_) {}
})();

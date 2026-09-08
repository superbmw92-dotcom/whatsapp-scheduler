// lib/wpp-bridge.js — pure logic for the MAIN-world WPP bridge.
//
// Renders the WA Scheduler bridge surface that the popup and SW call through
// the content-bridge / window.postMessage channel. Lives in lib/ so it can be
// unit-tested under Node. The classic-script mirror at
// injected/wpp-bridge.classic.js must stay byte-for-byte equivalent (see
// AGENTS.md / chrome-extension-whatsapp-web-internals skill "TDD for content
// script code").
//
// Surface exposed on window.__WA__ (set by injected/main.js):
//   - sendText(chatId, text)                  -> { ok, msgId? , error? }
//   - sendFile(chatId, dataUrl, filename, caption) -> { ok, msgId? , error? }
//   - wppReady() -> boolean
//
// sendFile accepts a base64 data URL (e.g. "data:image/jpeg;base64,...").
// Caller (popup) is responsible for size/type validation BEFORE calling here.
// We don't re-validate here so the lib is testable without DOM.
//
// WPP.chat.sendFileMessage signature, observed in
// WA Scheduler v2.1.17 reference (script.js:2024):
//   WPP.chat.sendFileMessage(chatId, dataUrl, { type, caption, filename, isAudio })
// type 'auto' lets WPP pick image/video/document from mime detection.
//
// IMPORTANT (ponytail research): WPP.config.linkPreviewApiServers must be []
// BEFORE any user-pasted URL triggers a link preview. injected/main.js does
// this immediately after WPP.js loads. Tests that touch WPP directly must
// do the same.
'use strict';

// --- Pure logic helpers (testable without WPP) ------------------------------

// Validate a base64 data URL. Reject obvious garbage early so we don't hand
// a non-image to WPP.chat.sendFileMessage and watch it explode.
function isValidDataUrl(s) {
  if (typeof s !== 'string') return false;
  if (s.length < 22) return false; // shortest: "data:x;base64,A"
  if (!s.startsWith('data:')) return false;
  // Match: data:<mime>[;base64],<payload>
  // Loose mime check; WPP will accept or reject the actual format.
  return /^data:[a-zA-Z0-9.+\-/]+(?:;charset=[a-zA-Z0-9.+\-/]+)?;base64,[A-Za-z0-9+/=\r\n]+$/.test(s);
}

// Encode a base64 data URL's payload into a Uint8Array (for callers that want
// raw bytes; we keep this for future use and tests).
function decodeDataUrlPayload(dataUrl) {
  if (!isValidDataUrl(dataUrl)) throw new Error('invalid dataUrl');
  const comma = dataUrl.indexOf(',');
  const payload = dataUrl.slice(comma + 1);
  if (typeof atob !== 'function') throw new Error('no atob');
  const bin = atob(payload);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// --- WPP-touching functions (need a WPP object injected by main.js) ---------

// Build the WPP options object for sendFileMessage.
// Pure function: easy to unit-test against expected shape.
function buildFileOptions({ caption = '', filename = 'image', isAudio = false, type = 'auto' } = {}) {
  return { type, caption, filename, isAudio };
}

// Send a text message via WPP. Returns a normalized result.
// `wpp` is the global window.WPP reference passed in by the caller so this
// function remains unit-testable with a mock.
async function sendTextViaWpp(wpp, chatId, text) {
  if (!wpp || !wpp.chat || typeof wpp.chat.sendTextMessage !== 'function') {
    return { ok: false, error: 'wpp.chat.sendTextMessage unavailable' };
  }
  if (!chatId || typeof chatId !== 'string') {
    return { ok: false, error: 'chatId required' };
  }
  try {
    const result = await wpp.chat.sendTextMessage(chatId, text || '');
    return { ok: true, msgId: result?.id?._serialized || result?.id || null };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
}

// Send a file (image/video/audio/document) via WPP.
// `dataUrl` is a base64 data URL; caller has validated size and type.
async function sendFileViaWpp(wpp, chatId, dataUrl, filename, caption) {
  if (!wpp || !wpp.chat || typeof wpp.chat.sendFileMessage !== 'function') {
    return { ok: false, error: 'wpp.chat.sendFileMessage unavailable' };
  }
  if (!chatId || typeof chatId !== 'string') {
    return { ok: false, error: 'chatId required' };
  }
  if (!isValidDataUrl(dataUrl)) {
    return { ok: false, error: 'invalid dataUrl' };
  }
  try {
    const opts = buildFileOptions({
      caption: caption || '',
      filename: filename || 'image',
    });
    const result = await wpp.chat.sendFileMessage(chatId, dataUrl, opts);
    return { ok: true, msgId: result?.id?._serialized || result?.id || null };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
}

// Apply the link-preview mitigation. Called once after WPP.js loads.
// Reference (ponytail research): WPP.config.linkPreviewApiServers defaults to
// ["https://cobrancas.uppermesh.com.br:8000",
//  "https://wajsapi.titanchat.com.br",
//  "https://wppc-linkpreview.cloudtrix.com.br"]
// Setting to [] disables the fallback; WA Web's built-in link preview still
// works because that's a separate WA Web native code path.
function disableLinkPreviewFetch(wpp) {
  if (!wpp || !wpp.config) return false;
  try {
    wpp.config.linkPreviewApiServers = [];
    return true;
  } catch (_) {
    return false;
  }
}

module.exports = {
  isValidDataUrl,
  decodeDataUrlPayload,
  buildFileOptions,
  sendTextViaWpp,
  sendFileViaWpp,
  disableLinkPreviewFetch,
};

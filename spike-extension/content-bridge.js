// content-bridge.js - isolated-world bridge between the extension service
// worker / popup and the MAIN-world injected script that talks to WA Web.
//
// Responsibilities:
// 1. Forward chrome.runtime.onMessage requests into MAIN via window.postMessage
//    and resolve on the matching reply.
// 2. Forward MAIN-world 'currentChat' events up to chrome.runtime.sendMessage
//    so the sidepanel UI can react.

'use strict';
// Idempotent guard: chrome.scripting.executeScript on a tab that the
// manifest already auto-injects into will run this twice. Top-level
// const declarations throw SyntaxError on re-execution, so wrap the
// whole body so it bails out after the first load.
(function () {
  if (globalThis.__WA_LOAD_BRIDGE__) return;
  globalThis.__WA_LOAD_BRIDGE__ = true;


const pending = new Map();
const listeners = new Set();
let seq = 0;

window.addEventListener('message', (event) => {
  if (event.source !== window) return;
  const data = event.data;
  if (!data || data.source !== undefined) return;
  if (data.dir === 'out' && data.src === 'main') {
    const cb = pending.get(data.id);
    if (cb) {
      pending.delete(data.id);
      cb(data);
    }
    return;
  }
  if (data.dir === 'event' && data.src === 'main' && data.type === 'currentChat') {
    listeners.forEach((fn) => {
      try { fn(data.chat); } catch (_) {}
    });
    // Also forward up to the SW so popup / future sidepanel can auto-fill.
    reportCurrentChat(data.chat);
  }
});

function callMain(payload) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, (resp) => {
      if (resp.error) reject(new Error(resp.error));
      else resolve(resp.result);
    });
    window.postMessage({ dir: 'in', src: 'bridge', id, ...payload }, '*');
    setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id);
        reject(new Error('main-world timeout'));
      }
    }, 30000);
  });
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || !msg.type) return false;
  if (msg.type === 'status' || msg.type === 'send' || msg.type === 'getCurrentChat' || msg.type === 'getRecentChats' || msg.type === 'getCurrentChatAsync' || msg.type === 'health' || msg.type === 'mediaPut' || msg.type === 'mediaDelete') {
    callMain({ type: msg.type, ...msg })
      .then((result) => sendResponse({ ok: true, result }))
      .catch((e) => sendResponse({ ok: false, error: String(e.message || e) }));
    return true;
  }
  return false;
});

// Forward MAIN-world currentChat events to the SW (which then broadcasts to
// any open sidepanel via runtime.sendMessage).
function reportCurrentChat(chat) {
  try {
    chrome.runtime.sendMessage({ type: 'currentChatReport', chat });
  } catch (_) {}
}

// Bridge-level subscribe for the sidepanel to attach a listener. (Currently
// unused - the SW forwards via runtime.sendMessage broadcast.)
function onCurrentChat(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// Kick the sidepanel pipeline: poll MAIN for current chat once on script
// load and report it up. This lets the sidepanel auto-fill chat name/id
// immediately after the extension loads.
try {
  callMain({ type: 'getCurrentChat' })
    .then((chat) => reportCurrentChat(chat))
    .catch(() => {});
} catch (_) {}

// Self-bootstrap: tell the SW to re-inject MAIN so the latest source runs.
// Cheaper than full reload - works while WA Web tab is alive.
try {
  chrome.runtime.sendMessage({ type: 'reinjectMe' }, (r) => {
    try { console.log('[WA Scheduler] reinjectMe ->', r && r.ok ? 'ok' : 'fail'); } catch (_) {}
  });
} catch (_) {}

// Suppress noisy unhandled rejections from background events.
self.addEventListener?.('unhandledrejection', (e) => {
  e.preventDefault?.();
});
})();

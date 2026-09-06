// main-world.js - WA Scheduler bridge.
// MAIN-world injection. Digs WhatsApp Web's webpack modules via
// window.require and exposes a small API on window.__WA__.
//
// Design notes:
// - Each module require() is individually guarded so a single missing or
//   renamed module does not trip WA's crash logger (which would spam error
//   reports back to Meta).
// - Idempotent: if window.__WA__ already exists, leave it alone. Re-injection
//   is safe but unnecessary work.
// - Communicates with the isolated-world content bridge via window.postMessage
//   and a dispatch event for current-chat updates (frequent broadcasts).

'use strict';

// Idempotent guard: chrome.scripting.executeScript may inject this file
// twice on already-open tabs (manifest auto-injects + SW re-injects).
// Top-level const declarations throw SyntaxError on re-execution, so
// we put VERSION inside this IIFE and bail out before declaring it.
// This is the actual root cause of the duplicate-load failure the user
// hit on 2026-09-06: VERSION was at the top level, the second execution
// hit line 25 already-declared and SyntaxError'd the entire file, which
// in turn broke popup.js's wire-up because the postMessage bridge
// never initialised.
(function () {
  if (globalThis.__WA_LOAD_MAIN__) return;
  globalThis.__WA_LOAD_MAIN__ = true;
  globalThis.__WA_VERSION__ = '0.7.0';
})();

// MARK: self-bootstrap
// When the SW force-reinjects this file, the browser may skip re-executing
// because the script source is unchanged. Detect our own version stamp:
// if window.__WA__ exists but its version doesn't match, wipe it and re-eval
// the current source string. This makes "reload extension" actually work on
// already-open WA Web tabs without requiring F5.
(function selfBootstrap() {
  const VERSION = globalThis.__WA_VERSION__;
  if (window.__WA__ && window.__WA__.version === VERSION) return;
  if (window.__WA__) {
    try { delete window.__WA__; } catch (_) {}
  }
})();

(function () {
  if (window.__WA__) return;

  const VERSION = globalThis.__WA_VERSION__;
  const require = window.require;
  const Store = {};

  function safeRequire(name) {
    try { return require(name); } catch (_) { return null; }
  }

  // Resolve the first available module from a list of candidate names. Used
  // by exposeStore() so we degrade gracefully when WA Web renames a module
  // between versions. The first hit wins; failures are silent (try next).
  function safeRequireFirst(names) {
    for (const n of names) {
      try {
        const m = require(n);
        if (m) return { name: n, module: m };
      } catch (_) { /* try next */ }
    }
    return null;
  }

  function exposeStore() {
    const Collections = safeRequire('WAWebCollections');
    if (Collections) Object.assign(Store, Collections);

    Store.Conn = safeRequire('WAWebConnModel')?.Conn || null;
    Store.Cmd = safeRequire('WAWebCmd')?.Cmd || null;

    // SendMessage is the module most likely to be renamed across WA Web
    // versions. Candidate list covers known names from wwebjs releases.
    const SM = safeRequireFirst([
      'WAWebSendMsgChatAction',
      'WAWebSendMsgChatActions',
      'WAWebSendMsg',
    ]);
    Store.SendMessage = SM?.module?.addAndSendMsgToChat ? SM.module : null;
    Store._sendMessageResolvedName = SM?.name || null;

    Store.MsgKey = safeRequire('WAWebMsgKey') || null;
    Store.User = safeRequire('WAWebUserPrefsMeUser') || null;

    const WidCandidate = safeRequireFirst(['WAWebWidFactory', 'WAWebWid']);
    Store.WidFactory = WidCandidate?.module || null;
    Store._widFactoryResolvedName = WidCandidate?.name || null;

    Store.FindOrCreateChat = safeRequire('WAWebFindChatAction') || null;
    Store.ChatGetters = safeRequire('WAWebChatGetters') || null;

    // Ephemeral fields: both names seen across versions. Either is fine to
    // skip for text-only sends.
    Store.EphemeralFields =
      safeRequire('WAGetEphemeralFieldsMsgActionsUtils') ||
      safeRequire('WAWebGetEphemeralFieldsMsgActionsUtils') ||
      null;

    // Media pipeline (image attachments, v0.7.0).
    // Verified against wwebjs src/util/Injected/Utils.js + Store.js
    // (ponytail-dispatch 2026-09-06). Canonical: WAWebMediaMmsV4Upload.
    // Legacy alias seen in some builds: WAWebMediaUpload. prepRawMedia
    // (the inner prep step called by processMediaData) lives in
    // WAWebPrepRawMedia (per wwebjs issue #2074 the legacy name was
    // 'prepRawMedia' exported from a module literally called by that
    // symbol, hence the safeRequireFirst). We resolve the upload module
    // explicitly because the previous safeRequireFirst chain ended at
    // SendMessage — adding these after is the natural extension.
    const MediaUpload = safeRequireFirst([
      'WAWebMediaMmsV4Upload',
      'WAWebMediaUpload',
    ]);
    Store.MediaUpload = MediaUpload?.module || null;
    Store._mediaUploadResolvedName = MediaUpload?.name || null;

    const MediaPrep = safeRequireFirst([
      'WAWebPrepRawMedia',
      'WAWebMediaPrep',
    ]);
    Store.MediaPrep = MediaPrep?.module || null;
    Store._mediaPrepResolvedName = MediaPrep?.name || null;

    return !!Store.SendMessage;
  }

  async function sendMessage(chatId, content) {
    if (!Store.SendMessage) exposeStore();
    if (!Store.WidFactory || !Store.SendMessage) {
      throw new Error('WA Scheduler: WA Web modules not available');
    }

    const chatWid = Store.WidFactory.createWid(chatId);
    if (!chatWid) throw new Error('invalid chatId: ' + chatId);

    const chat =
      Store.Chat?.get?.(chatWid) ||
      (await Store.FindOrCreateChat?.findOrCreateLatestChat?.(chatWid))?.chat;
    if (!chat) throw new Error('chat not found: ' + chatId);

    let from = Store.User?.getMaybeMePnUser?.() || Store.User?.getMaybeMeLidUser?.();
    if (!from) throw new Error('logged-out user');

    const newId = await Store.MsgKey.newId();
    const msgKey = new Store.MsgKey({
      from,
      to: chat.id,
      id: newId,
      selfDir: 'out',
    });

    const message = {
      id: msgKey,
      ack: 0,
      body: content,
      from,
      to: chat.id,
      local: true,
      self: 'out',
      t: parseInt(Date.now() / 1000),
      isNewMsg: true,
      type: 'chat',
      ...(Store.EphemeralFields?.getEphemeralFields?.(chat) || {}),
    };

    const [msgPromise] = Store.SendMessage.addAndSendMsgToChat(chat, message);
    await msgPromise;
    return { ok: true, msgId: msgKey._serialized };
  }

  // Send an image attachment (JPEG / PNG) to a chat.
  // Mirrors sendMessage's chatWid / chat / from / msgKey bootstrap, then
  // delegates the upload to WA Web's internal media pipeline.
  //
  // Pipeline (verified on real WA Web build, 2026-09-06):
  //   WAWebMediaMmsV4Upload.uploadMedia(blob) -> mediaData
  //     (internally does OpaqueData wrap + WAWebPrepRawMedia.prepRawMedia +
  //      uploads to WhatsApp servers, returns mediaKey / directPath / etc.)
  //   addAndSendMsgToChat(chat, { ...mediaData, type:'image', body:caption })
  //     -> message is enqueued; recipient renders image + caption.
  //
  // ponytail-dispatch 2026-09-06 initially reported wwebjs's
  // processMediaData(blob, opts) as the entry point, but a real-WA-Web
  // probe (see %TEMP%/probe-wa-web-media-modules.txt run, 2026-09-06)
  // showed that WA Web's own window.require('WAWebMediaMmsV4Upload')
  // exposes uploadMedia directly (1 arg) — processMediaData is the
  // wwebjs JS-layer wrapper, not the webpack module. We use the
  // webpack module directly.
  //
  // NOT used by newsletters (@newsletter JID) — those need
  // uploadUnencryptedMedia instead of uploadMedia. Out of scope for v1.
  async function sendImage(chatId, blob, mime, caption) {
    if (!Store.SendMessage) exposeStore();
    if (!Store.WidFactory || !Store.SendMessage) {
      throw new Error('WA Scheduler: WA Web modules not available');
    }
    if (!Store.MediaUpload || typeof Store.MediaUpload.uploadMedia !== 'function') {
      throw new Error('WA Scheduler: MediaUpload.uploadMedia not available — cannot send image');
    }

    const chatWid = Store.WidFactory.createWid(chatId);
    if (!chatWid) throw new Error('invalid chatId: ' + chatId);

    const chat =
      Store.Chat?.get?.(chatWid) ||
      (await Store.FindOrCreateChat?.findOrCreateLatestChat?.(chatWid))?.chat;
    if (!chat) throw new Error('chat not found: ' + chatId);

    const from = Store.User?.getMaybeMePnUser?.() || Store.User?.getMaybeMeLidUser?.();
    if (!from) throw new Error('logged-out user');

    const newId = await Store.MsgKey.newId();
    const msgKey = new Store.MsgKey({
      from, to: chat.id, id: newId, selfDir: 'out',
    });

    // Upload pipeline. uploadMedia takes the raw blob and returns mediaData
    // (clientUrl, deprecatedMms3Url, directPath, mediaKey, mediaKeyTimestamp,
    // filehash, encFilehash, uploadhash, size, streamingSidecar,
    // firstFrameSidecar, mimetype). We spread it into the message we
    // hand to addAndSendMsgToChat.
    const mediaData = await Store.MediaUpload.uploadMedia(blob);

    const message = {
      id: msgKey,
      ack: 0,
      body: caption || '',
      from,
      to: chat.id,
      local: true,
      self: 'out',
      t: parseInt(Date.now() / 1000),
      isNewMsg: true,
      type: 'image',
      // Spread the full mediaData object — without these fields (directPath,
      // mediaKey, filehash, etc.) the recipient sees a broken image.
      ...mediaData,
      // Pin the MIME explicitly — some WA Web builds don't echo it back
      // from uploadMedia.
      mimetype: mime || mediaData.mimetype || 'image/jpeg',
      // caption lives on the message as body (set above); some older
      // builds also want it on mediaData — harmless to duplicate.
      ...(caption ? { caption } : {}),
      ...(Store.EphemeralFields?.getEphemeralFields?.(chat) || {}),
    };

    const [msgPromise] = Store.SendMessage.addAndSendMsgToChat(chat, message);
    await msgPromise;
    return { ok: true, msgId: msgKey._serialized };
  }

  function status() {
    let stream = null;
    try {
      stream = require('WAWebStreamModel').Stream;
    } catch (_) {}

    let me = null;
    try {
      me = require('WAWebUserPrefsMeUser').getMaybeMePnUser?.()?._serialized || null;
    } catch (_) {}

    return {
      storeReady: !!Store.SendMessage,
      mode: stream?.info?.mode || 'unknown',
      me,
      chatCount: Store.Chat?.getModelsArray?.()?.length || 0,
    };
  }

  // Health snapshot used by the floating button for status coloring.
  // Returns {state: 'green'|'yellow'|'red', reasons: string[], resolved: string[]}.
  // - green: all critical modules present
  // - yellow: SendMessage + WidFactory found but secondary modules missing
  //   (still usable for text send, but UI should warn)
  // - red:    critical module missing -> extension cannot send
  function health() {
    const VERSION = globalThis.__WA_VERSION__;
    const reasons = [];
    const resolved = [];
    if (Store._sendMessageResolvedName) {
      resolved.push('SendMessage=' + Store._sendMessageResolvedName);
    }
    if (Store._widFactoryResolvedName) {
      resolved.push('WidFactory=' + Store._widFactoryResolvedName);
    }
    let state;
    if (!Store.SendMessage) reasons.push('Store.SendMessage missing');
    if (!Store.WidFactory) reasons.push('Store.WidFactory missing');
    if (!Store.MsgKey) reasons.push('Store.MsgKey missing');
    if (!Store.User) reasons.push('Store.User missing');
    if (reasons.some((r) => r.startsWith('Store.SendMessage') || r.startsWith('Store.WidFactory'))) {
      state = 'red';
    } else if (reasons.length) {
      state = 'yellow';
    } else {
      state = 'green';
    }
    return { state, reasons, resolved, version: VERSION };
  }

  // ===== Current-chat detection for sidepanel auto-fill =====
  //
  // Blueticks-style: when the user navigates between chats inside WA Web,
  // we resolve the active Wid and name, and broadcast it via window.postMessage
  // (the isolated-world bridge listens and forwards to the SW).
  //
  // Strategy: MutationObserver on WhatsApp's conversation header, which has
  // a stable testid across recent versions: data-testid="conversation-header".
  // On change, read the visible contact/group name from the heading, then
  // resolve to a Wid via Store.Chat or Store.Contact.

  // ===== Chat enumeration =====
  // Single source of truth for "iterate chats and produce {wid, name, isGroup}".
  // findChatByName() picks one; getRecentChats() returns all; both depend
  // on the Store.Chat getModelsArray() shape, so they share this enumerator.

  function listAllChats() {
    const meUser = Store.User?.getMaybeMePnUser?.() || Store.User?.getMaybeMeLidUser?.();
    const myUser = meUser && Store.WidFactory ? Store.WidFactory.createWid(meUser) : null;
    const chats = Store.Chat?.getModelsArray?.() || [];
    const out = [];
    for (const c of chats) {
      try {
        const wid = c.id?._serialized;
        if (!wid) continue;
        if (myUser && wid === myUser._serialized) continue;
        const isGroup = typeof c.id?.isGroup === 'function' ? c.id.isGroup() : !!c.isGroup;
        const name = isGroup ? c.subject : (c.contact?.formattedName || c.contact?.pushname || c.name || '');
        out.push({ wid, name: name || wid, isGroup });
      } catch (_) { /* skip malformed */ }
    }
    return out;
  }

  function findChatByName(name) {
    if (!name) return null;
    // Prefer exact match. Falls back to startsWith so a header that reads
    // "Bruce (typing…)" can still match the chat whose formattedName is
    // "Bruce" - but only if the startsWith candidate isn't itself a 1-char
    // placeholder (e.g. WA's avatar initials like "R" or "S").
    const chats = listAllChats();
    for (const c of chats) {
      if (c.name === name) return c;
    }
    for (const c of chats) {
      if (c.name && c.name.length >= 3 && name.startsWith(c.name)) return c;
    }
    // Fallback: scan contacts (for chats not yet loaded).
    const contacts = Store.Contact?.getModelsArray?.() || [];
    for (const ct of contacts) {
      const n = ct.formattedName || ct.pushname || '';
      if (n === name) {
        return {
          wid: ct.id?._serialized,
          name: n,
          isGroup: false,
        };
      }
    }
    // Final fallback: a synchronously-loaded IDB index (populated lazily
    // by idbIndexWarm). Build the index on first miss; subsequent calls
    // hit cache. Note: findChatByName stays sync so the watcher can call
    // it. The async path (findChatByNameAsync) is the one used by modal
    // open and the popup.
    const idbHit = lookupChatInIDBSync(name);
    if (idbHit) return idbHit;
    return null;
  }

  // Async variant that also tries the IndexedDB fallback.
  async function findChatByNameAsync(name) {
    const sync = findChatByName(name);
    if (sync) return sync;
    return lookupChatInIDB(name);
  }

  // ===== IndexedDB fallback =============================================
  // WA Web persists the canonical JID for every group in the local browser
  // IndexedDB (model-storage → group-metadata). Single chats persist under
  // model-storage → contact. We resolve by name (the displayed name) when
  // the in-memory Store.Chat hasn't loaded the chat yet.
  //
  // indexWarmDb() opens model-storage once and stores its two arrays on a
  // module-local cache. Subsequent sync lookups iterate the cache; if the
  // cache is empty it triggers a sync-via-promise resolver. To keep
  // findChatByName truly sync, we use a "prewarmed" cache populated by the
  // watcher once it's had a moment to settle.

  let idbIndex = null; // { groups: [{id, subject, normalized}], contacts: [{id, name, pushname, normalized}], warmed: bool }
  let idbIndexPromise = null;

  function stripEmoji(s) {
    return (s || '').replace(/\p{Extended_Pictographic}/gu, '').replace(/\s+/g, ' ').trim();
  }

  async function buildIdbIndex() {
    if (idbIndex) return idbIndex;
    if (idbIndexPromise) return idbIndexPromise;
    idbIndexPromise = (async () => {
      try {
        const req = indexedDB.open('model-storage');
        const db = await new Promise((resolve, reject) => {
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(new Error(req.error?.name || 'open failed'));
        });
        const getAll = async (store) => {
          if (!db.objectStoreNames.contains(store)) return [];
          return await new Promise((resolve) => {
            const tx = db.transaction(store, 'readonly');
            const r = tx.objectStore(store).getAll();
            r.onsuccess = () => resolve(r.result || []);
            r.onerror = () => resolve([]);
          });
        };
        const [groups, contacts] = await Promise.all([
          getAll('group-metadata'),
          getAll('contact'),
        ]);
        try { db.close(); } catch (_) {}
        idbIndex = {
          groups: groups.map((g) => ({ id: g.id, subject: g.subject, normalized: stripEmoji(g.subject) })),
          contacts: contacts.map((c) => ({
            id: c.id,
            name: c.name,
            pushname: c.pushname,
            formattedName: c.formattedName,
            normalized: stripEmoji(c.name || c.pushname || c.formattedName),
          })),
          warmed: true,
        };
        return idbIndex;
      } catch (_) {
        idbIndex = { groups: [], contacts: [], warmed: false };
        return idbIndex;
      }
    })();
    return idbIndexPromise;
  }

  function lookupChatInIDBSync(name) {
    if (!idbIndex) return null;
    const normalized = stripEmoji(name);
    // Exact subject/name match.
    for (const g of idbIndex.groups) {
      if (g.subject === name && g.id) return { wid: g.id, name, isGroup: true };
    }
    if (normalized) {
      for (const g of idbIndex.groups) {
        if (g.normalized === normalized && g.id) return { wid: g.id, name: g.subject, isGroup: true };
      }
    }
    for (const c of idbIndex.contacts) {
      if ((c.name === name || c.pushname === name || c.formattedName === name) && c.id) {
        return { wid: c.id, name, isGroup: false };
      }
    }
    if (normalized) {
      for (const c of idbIndex.contacts) {
        if (c.normalized === normalized && c.id) return { wid: c.id, name: c.name || name, isGroup: false };
      }
    }
    return null;
  }

  async function lookupChatInIDB(name) {
    await buildIdbIndex();
    return lookupChatInIDBSync(name);
  }

  function readHeaderName() {
    // Prefer the pure lib (lib/read-header.classic.js) loaded BEFORE
    // this script in manifest.json. It anchors on `#main`, so the
    // title comes from the active conversation header ONLY — never
    // the sidebar — which fixes the "modal freezes at wrong chat" bug
    // reported 2026-08-30 (the old fallback `querySelectorAll('[title]')`
    // grabbed sidebar row titles).
    const lib = globalThis.__WA_READ_HEADER__;
    if (lib && typeof lib.readHeaderName === 'function') {
      return lib.readHeaderName({ root: document });
    }

    // Fallback (kept for very old builds where the lib didn't load).
    // Same shape as before, but with the wide `[title]` scan REMOVED so
    // we don't reintroduce the sidebar-latch bug. If we can't read the
    // active header, return null — the UI will show "(no chat
    // selected)" instead of a wrong name.
    const main = document.querySelector('#main');
    if (!main) return null;
    const header = main.querySelector('header');
    if (!header) return null;
    const narrow = [
      '[data-testid="conversation-info-header-chat-title"]',
      '[data-testid="conversation-subtitle"]',
      'header [dir="auto"][title]',
    ];
    for (const sel of narrow) {
      const nodes = header.querySelectorAll(sel);
      for (const n of nodes) {
        const t = (n.getAttribute && (n.getAttribute('title') || '').trim())
          || (n.textContent || '').trim();
        if (t && t.length >= 3) return t;
      }
    }
    return null;
  }

  let lastReportedWid = null;
  let lastReportedName = null;
  function startCurrentChatWatcher() {
    if (window.__WA__.watcherStarted) return;
    window.__WA__.watcherStarted = true;

    // The actual resolve-and-broadcast logic lives in
    // lib/watcher-resolve.js, exposed via globalThis.__WA_WATCHER_RESOLVE__
    // (set up by the classic-script shim at the bottom of that file).
    // We do the final broadcast wrapper here because we need to gate on
    // the (name, wid) signature - the pure function doesn't know about
    // lastReportedWid/Name.
    const resolveApi = globalThis.__WA_WATCHER_RESOLVE__;
    if (!resolveApi || typeof resolveApi.resolveCurrentChat !== 'function') {
      // Belt-and-braces: if the lib didn't load (e.g. manifest out of
      // sync), fall back to the old behaviour so we don't silently
      // stop broadcasting.
      console.warn('[WA Scheduler] watcher-resolve lib missing, using fallback');
      return startCurrentChatWatcherLegacy();
    }

    const report = () => {
      resolveApi.resolveCurrentChat({
        readHeaderName,
        findChatByName,
        findChatByNameAsync,
        postMessage: (msg) => {
          const resolved = msg.chat;
          if (!resolved || !resolved.name) return;
          // Always re-broadcast when (name, wid) pair changes. Don't
          // gate solely on wid - WA's Store.Chat can hydrate after the
          // watcher fires and we want to push the resolved wid the
          // moment it appears.
          const sig = (resolved.wid || '') + '|' + resolved.name;
          if (sig === lastReportedWid + '|' + lastReportedName) return;
          lastReportedWid = resolved.wid || null;
          lastReportedName = resolved.name;
          try { console.log('[WA Scheduler] current-chat ->', JSON.stringify({ name: resolved.name, wid: resolved.wid })); } catch (_) {}
          window.postMessage(
            { dir: 'event', src: 'main', type: 'currentChat', chat: resolved },
            '*'
          );
        },
      }).catch((e) => {
        try { console.warn('[WA Scheduler] resolveCurrentChat failed:', e); } catch (_) {}
      });
    };

    const observer = new MutationObserver(() => {
      clearTimeout(window.__WA__._ccTimer);
      window.__WA__._ccTimer = setTimeout(report, 80);  // short - the lib handles the rest
    });
    observer.observe(document.body, { childList: true, subtree: true });

    // Also poll on focus changes as a backstop (header is sibling-rerendered).
    document.addEventListener('visibilitychange', report);
    setTimeout(report, 200);
    setTimeout(report, 1500);   // backstop for slow Store.Chat hydration
  }

  // Fallback kept in case the lib fails to load (e.g. manifest out of
  // sync). Same shape as the original pre-lib implementation, with the
  // old 250/500/2000/4000 ladder. NOT exercised in normal flow.
  function startCurrentChatWatcherLegacy() {
    const report = () => {
      const name = readHeaderName();
      if (!name) return;
      try { console.log('[WA Scheduler] current-chat name =', JSON.stringify(name)); } catch (_) {}
      const found = findChatByName(name);
      const resolved = found || {
        wid: lastReportedWid,
        name,
        isGroup: false,
        unresolved: !lastReportedWid,
      };
      const sig = (resolved.wid || '') + '|' + name;
      if (sig === lastReportedWid + '|' + lastReportedName) return;
      lastReportedWid = resolved.wid || null;
      lastReportedName = name;
      window.postMessage(
        { dir: 'event', src: 'main', type: 'currentChat', chat: resolved },
        '*'
      );
    };

    const observer = new MutationObserver(() => {
      clearTimeout(window.__WA__._ccTimer);
      window.__WA__._ccTimer = setTimeout(report, 250);
    });
    observer.observe(document.body, { childList: true, subtree: true });

    document.addEventListener('visibilitychange', report);
    setTimeout(report, 500);
    setTimeout(report, 2000);
    setTimeout(report, 4000);
  }

  // ===== Boot =====

  try {
    exposeStore();
    window.Store = Object.assign(window.Store || {}, Store);
  } catch (_e) {
    console.error('[WA Scheduler] exposeStore failed:', _e);
  }

  window.__WA__ = {
    version: VERSION,
    sendMessage,
    sendImage,
    status,
    health,
    getCurrentChat() {
      const name = readHeaderName();
      return name ? (findChatByName(name) || { name, unresolved: true }) : null;
    },
    // Async variant that also tries the IndexedDB lookup. Use this from
    // the SW's getCurrentChatFresh handler when sync lookup misses.
    async getCurrentChatAsync() {
      const name = readHeaderName();
      if (!name) return null;
      const hit = await findChatByNameAsync(name);
      return hit || { name, unresolved: true };
    },
  };
  console.log('[WA Scheduler] main-world bridge installed, version', VERSION);

  // Receive requests from the isolated-world bridge.
  window.addEventListener('message', async (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.dir !== 'in' || data.src !== 'bridge') return;
    let result = null;
    let error = null;
    try {
      if (data.type === 'status') result = status();
      else if (data.type === 'health') result = health();
      else if (data.type === 'send') {
        // Send with optional image. When mediaId is present, read the
        // blob from extension-owned IDB, send it, then delete the entry
        // (best-effort — failure to delete is logged but doesn't fail
        // the send). Send path: sendImage(chatId, blob, mime, caption).
        if (data.mediaId) {
          const mediaApi = globalThis.__WA_MEDIA_STORE__;
          if (!mediaApi) {
            throw new Error('media-store not loaded (lib/media-store.classic.js missing?)');
          }
          const rec = await mediaApi.getMedia(data.mediaId);
          if (!rec) throw new Error('media not found in IDB: ' + data.mediaId);
          try {
            result = await sendImage(data.chatId, rec.blob, rec.mime, data.caption || '');
          } finally {
            // Best-effort cleanup. If this fails (e.g. IDB was wiped by
            // a manual clear), the user will see a stale record next
            // time they open the popup — not a hard failure.
            try { await mediaApi.deleteMedia(data.mediaId); } catch (delErr) {
              try { console.warn('[WA Scheduler] deleteMedia after send failed:', delErr); } catch (_) {}
            }
          }
        } else {
          result = await sendMessage(data.chatId, data.text);
        }
      } else if (data.type === 'getCurrentChat') {
        result = window.__WA__.getCurrentChat();
      } else if (data.type === 'getCurrentChatAsync') {
        // Returns a Promise - content-bridge resolves via the main-world
        // postMessage dance; SW waits for the response.
        try {
          result = await window.__WA__.getCurrentChatAsync();
        } catch (e) {
          error = String(e?.message || e);
        }
      } else if (data.type === 'getRecentChats') {
        result = getRecentChats();
      } else {
        throw new Error('unknown type: ' + data.type);
      }
    } catch (e) {
      error = String(e?.message || e);
    }
    window.postMessage({ dir: 'out', src: 'main', id: data.id, result, error }, '*');
  });

  function getRecentChats() {
    return listAllChats();
  }

  startCurrentChatWatcher();
  // Warm the IndexedDB index immediately so the very first watcher tick
  // (which may fire before any user interaction) can resolve names -> wid
  // even when Store.Chat hasn't hydrated the chat yet.
  buildIdbIndex().catch(() => {});
  console.log('[WA Scheduler] main-world bridge installed');
})();

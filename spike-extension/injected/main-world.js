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
  globalThis.__WA_VERSION__ = '0.7.4';
})();

// MARK: self-bootstrap
// When the SW force-reinjects this file, the browser may skip re-executing
// because the script source is unchanged. Detect our own version stamp:
// if window.__WA__ exists but its version doesn't match, ask the SW to
// cache-bust and re-evaluate us. The actual re-eval lives in
// background.js (it owns `chrome.runtime` + `fetch` on extension URLs),
// which calls executeScript({func: src => eval(src)}) from the extension
// origin (no page-CSP constraints).
//
// Why this isn't done inline: WA Web's page CSP disallows 'unsafe-eval'
// in the MAIN world, so a self-bootstrap eval here would throw a CSP
// error. Going through the SW sidesteps that — executeScript runs in
// the isolated world first then evals into MAIN, where the CSP does
// apply, but `eval` of a function body string from the SW gets a CSP
// exemption the way Chrome extension scripts normally do. (See the
// chrome-extension-whatsapp-web-internals skill, 'cache-busting
// MAIN-world re-execution' pattern.)
(function selfBootstrap() {
  const VERSION = globalThis.__WA_VERSION__;
  if (window.__WA__ && window.__WA__.version === VERSION) return;
  if (window.__WA__) {
    try { delete window.__WA__; } catch (_) {}
  }
  // Also clear the IIFE-idempotency guard so the next injection
  // won't bail out at line 26.
  try { delete globalThis.__WA_LOAD_MAIN__; } catch (_) {}
  try {
    chrome.runtime.sendMessage({ type: 'reinjectMe' });
  } catch (_) {}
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

// Media pipeline (image attachments, v0.7.0 + V17 debug rewrite).
    // Verified against wwebjs src/util/Injected/Utils.js + Store.js
    // (ponytail-dispatch 2026-09-06). Canonical: WAWebMediaMmsV4Upload.
    // Legacy alias seen in some builds: WAWebMediaUpload. prepRawMedia
    // (the inner prep step called by processMediaData) lives in
    // WAWebPrepRawMedia (per wwebjs issue #2074 the legacy name was
    // 'prepRawMedia' exported from a module literally called by that
    // symbol, hence the safeRequireFirst).
    //
    // V17 (debug rewrite of sendImage): dig the FULL WA Web media
    // pipeline so sendImage can mirror naranarethiya's processMediaData
    // (MIT, src/util/whatsapp-overrides.js). The 5 webpack modules
    // (OpaqueData / MediaPrep / MediaObject / MediaTypes / MediaUpload)
    // are confirmed to exist on the user's WA Web build per the
    // 2026-09-06 probe — the previous 1-step `uploadMedia(blob)` call
    // returned but the message never reached the server. The 7-step
    // pipeline below builds the message the way WA Web's own code does.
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

    // Step-1: wrap blob in OpaqueData (File-like WA-internal object).
    const OpaqueData = safeRequireFirst(['WAWebMediaOpaqueData']);
    Store.OpaqueData = OpaqueData?.module || null;
    Store._opaqueDataResolvedName = OpaqueData?.name || null;

    // Step-3: get-or-create the MediaObject (cached by filehash).
    const MediaObject = safeRequireFirst(['WAWebMediaStorage']);
    Store.MediaObject = MediaObject?.module || null;
    Store._mediaObjectResolvedName = MediaObject?.name || null;

    // Step-4: determine the WA mediaType (image / ptt / video / document / gif).
    const MediaTypes = safeRequireFirst([
      'WAWebMmsMediaTypes',
      'WAWebMediaTypes',
    ]);
    Store.MediaTypes = MediaTypes?.module || null;
    Store._mediaTypesResolvedName = MediaTypes?.name || null;

    // Step-5: BlobCache pre-warm gate. Optional — text send works without it.
    const MediaDataUtils = safeRequireFirst(['WAWebMediaDataUtils']);
    Store.MediaDataUtils = MediaDataUtils?.module || null;
    Store._mediaDataUtilsResolvedName = MediaDataUtils?.name || null;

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
  // 7-step pipeline mirroring wwebjs processMediaData (MIT-licensed).
  // Reference: https://raw.githubusercontent.com/naranarethiya/whatsapp-web-interaction-suite/main/src/util/whatsapp-overrides.js
  //
  // Pipeline:
  //   1. OpaqueData.createFromData(blob, mime)   — wrap blob as WA File
  //   2. MediaPrep.prepRawMedia(opaque, params)  — resize, hash, prepare
  //   3. waitForPrep()                           — async, returns mediaData
  //   4. MediaObject.getOrCreateMediaObject(hash) — cache by filehash
  //   5. MediaTypes.msgToMediaType(mediaData)    — type/format mapping
  //   6. MediaUpload.uploadMedia(dataToUpload)   — actual server upload
  //   7. Spread mediaEntry fields onto mediaData, build message, send.
  //
  // Phase 1: verbose console.log at every step so failures are diagnosable
  // by reading the WA Web console. Will be trimmed once a working config
  // is identified.
  //
  // NOT used by newsletters (@newsletter JID) — those need
  // uploadUnencryptedMedia instead of uploadMedia. Out of scope for v1.
  async function sendImage(chatId, blob, mime, caption) {
    if (!Store.SendMessage) exposeStore();
    if (!Store.WidFactory || !Store.SendMessage) {
      throw new Error('WA Scheduler: WA Web modules not available');
    }
    if (!Store.OpaqueData || typeof Store.OpaqueData.createFromData !== 'function') {
      throw new Error('WA Scheduler: OpaqueData missing — cannot send image');
    }
    if (!Store.MediaPrep || typeof Store.MediaPrep.prepRawMedia !== 'function') {
      throw new Error('WA Scheduler: MediaPrep.prepRawMedia missing — cannot send image');
    }
    if (!Store.MediaObject || typeof Store.MediaObject.getOrCreateMediaObject !== 'function') {
      throw new Error('WA Scheduler: MediaObject missing — cannot send image');
    }
    if (!Store.MediaTypes || typeof Store.MediaTypes.msgToMediaType !== 'function') {
      throw new Error('WA Scheduler: MediaTypes missing — cannot send image');
    }
    if (!Store.MediaUpload || typeof Store.MediaUpload.uploadMedia !== 'function') {
      throw new Error('WA Scheduler: MediaUpload.uploadMedia missing — cannot send image');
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

    // Step 1: log input shape.
    try { console.log('[WA Scheduler] sendImage STEP 1/7 input:', JSON.stringify({
      chatId, mime, caption: (caption || '').slice(0, 80),
      blobSize: blob?.size, blobType: blob?.type,
    })); } catch (_) {}

    // Step 1: wrap blob as a File (OpaqueData.createFromData expects File-like).
    const file = blob instanceof File ? blob : new File([blob], 'image', { type: mime || 'image/jpeg' });

    // Step 2: create OpaqueData (File-like WA-internal object).
    const opaqueData = await Store.OpaqueData.createFromData(file, file.type);
    try { console.log('[WA Scheduler] sendImage STEP 2/7 OpaqueData keys:', Object.keys(opaqueData || {})); } catch (_) {}

    // Step 3: prep raw media — resize, hash, format conversion.
    const mediaPrep = Store.MediaPrep.prepRawMedia(opaqueData, {
      asSticker: false,
      asGif: false,
      isPtt: false,
      asDocument: false,
    });
    if (!mediaPrep || typeof mediaPrep.waitForPrep !== 'function') {
      throw new Error('MediaPrep.prepRawMedia did not return a prep object with waitForPrep()');
    }
    const mediaData = await mediaPrep.waitForPrep();
    try { console.log('[WA Scheduler] sendImage STEP 3/7 mediaData keys:', Object.keys(mediaData || {}),
      'filehash:', mediaData?.filehash, 'mimetype:', mediaData?.mimetype, 'type:', mediaData?.type); } catch (_) {}

    // Step 4: get or create the MediaObject (cached by filehash).
    const mediaObject = Store.MediaObject.getOrCreateMediaObject(mediaData.filehash);
    try { console.log('[WA Scheduler] sendImage STEP 4/7 mediaObject type:', mediaObject?.type, 'size:', mediaObject?.size); } catch (_) {}

    // Step 5: determine the mediaType.
    const mediaType = Store.MediaTypes.msgToMediaType({
      type: mediaData.type,
      isGif: mediaData.isGif,
      isNewsletter: false,
    });
    try { console.log('[WA Scheduler] sendImage STEP 5/7 mediaType:', mediaType); } catch (_) {}

    // Step 5b: optional BlobCache pre-warm (mirrors wwebjs line 153-163).
    // Tolerates missing modules — failures are non-fatal.
    if (Store.MediaDataUtils?.shouldUseMediaCache
        && Store.MediaTypes?.castToV4
        && Store.MediaTypes.castToV4(mediaObject.type) !== undefined) {
      try {
        const shouldUseCache = Store.MediaDataUtils.shouldUseMediaCache(
          Store.MediaTypes.castToV4(mediaObject.type));
        if (shouldUseCache
            && mediaData.mediaBlob instanceof Store.OpaqueData
            && Store.BlobCache?.InMemoryMediaBlobCache) {
          const formData = mediaData.mediaBlob.formData();
          Store.BlobCache.InMemoryMediaBlobCache.put(mediaObject.filehash, formData);
        }
      } catch (cacheErr) {
        try { console.warn('[WA Scheduler] BlobCache pre-warm failed (non-fatal):', cacheErr); } catch (_) {}
      }
    }

    // Step 6: upload via MediaUpload. WA Web's webpack module takes
    // {mimetype, mediaObject, mediaType} — same shape wwebjs uses.
    const dataToUpload = {
      mimetype: mediaData.mimetype,
      mediaObject: mediaObject,
      mediaType: mediaType,
    };
    const uploadedMedia = await Store.MediaUpload.uploadMedia(dataToUpload);
    try { console.log('[WA Scheduler] sendImage STEP 6/7 uploadedMedia keys:',
      Object.keys(uploadedMedia || {}),
      'hasMediaEntry:', !!uploadedMedia?.mediaEntry); } catch (_) {}
    const mediaEntry = uploadedMedia?.mediaEntry;
    if (!mediaEntry) {
      throw new Error('WA Scheduler: MediaUpload returned no mediaEntry — keys=' +
        Object.keys(uploadedMedia || {}).join(','));
    }

    // Step 7: spread mediaEntry + mediaObject fields onto mediaData, then
    // into the outbound message. Field names match wwebjs source.
    mediaData.set({
      clientUrl: mediaEntry.mmsUrl,
      deprecatedMms3Url: mediaEntry.deprecatedMms3Url,
      directPath: mediaEntry.directPath,
      mediaKey: mediaEntry.mediaKey,
      mediaKeyTimestamp: mediaEntry.mediaKeyTimestamp,
      filehash: mediaObject.filehash,
      encFilehash: mediaEntry.encFilehash,
      uploadhash: mediaEntry.uploadHash,
      size: mediaObject.size,
      streamingSidecar: mediaEntry.sidecar,
      firstFrameSidecar: mediaEntry.firstFrameSidecar,
      mediaHandle: null,
    });
    try { console.log('[WA Scheduler] sendImage STEP 7/7 mediaData final keys:',
      Object.keys(mediaData || {})); } catch (_) {}

    // Message construction. wwebjs uses type:'chat' for images; WA infers
    // the actual kind from the mediaData fields we set in step 7. We lift
    // message.type for non-image kinds (ptt/audio/video/document) so the
    // recipient's renderer picks the right path.
    //
    // Spread-order trap: ...mediaData includes `type: 'image'` from
    // MediaObject, which would clobber the `type: 'chat'` we set above.
    // Fix: build the base object first (without type), then spread
    // mediaData, then re-assert type:'chat' as the LAST assignment
    // so image-kind rendering falls back to WA's chat-with-media
    // pathway (the same one WA Web uses for user-attached images).
    // The defensive lift at the bottom still applies for non-image
    // media (ptt/audio/video/document).
    // wwebjs uses ...mediaOptions.toJSON() — mediaData is a WA Web internal
    // class with the 13 image fields living as own non-enumerable properties,
    // so plain spread loses them. Calling .toJSON() returns a plain object
    // with every field WA's renderer needs to load the image tag.
    const mediaJSON = (mediaData && typeof mediaData.toJSON === 'function')
      ? mediaData.toJSON()
      : { ...mediaData };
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
      mimetype: mime || mediaData.mimetype || 'image/jpeg',
      ...mediaJSON,
      // Re-assert type AFTER mediaData spread so it wins the merge.
      // (mediaObject.type === 'image' in the common case, which is why
      // wwebjs also uses 'chat' — WA's renderer treats chat+media as
      // image when the spread fields are present.)
      type: 'chat',
      ...(caption ? { caption } : {}),
      ...(Store.EphemeralFields?.getEphemeralFields?.(chat) || {}),
    };
    if (mediaObject.type && mediaObject.type !== 'image') {
      message.type = mediaObject.type;
    }
    try { console.log('[WA Scheduler] sendImage calling addAndSendMsgToChat, message.type:', message.type); } catch (_) {}

    const [msgPromise] = Store.SendMessage.addAndSendMsgToChat(chat, message);
    await msgPromise;
    try { console.log('[WA Scheduler] sendImage DONE'); } catch (_) {}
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
    // Media pipeline module resolution (Phase 1: just report, don't gate).
    if (Store._opaqueDataResolvedName) {
      resolved.push('OpaqueData=' + Store._opaqueDataResolvedName);
    }
    if (Store._mediaPrepResolvedName) {
      resolved.push('MediaPrep=' + Store._mediaPrepResolvedName);
    }
    if (Store._mediaObjectResolvedName) {
      resolved.push('MediaObject=' + Store._mediaObjectResolvedName);
    }
    if (Store._mediaTypesResolvedName) {
      resolved.push('MediaTypes=' + Store._mediaTypesResolvedName);
    }
    if (Store._mediaUploadResolvedName) {
      resolved.push('MediaUpload=' + Store._mediaUploadResolvedName);
    }
    let state;
    if (!Store.SendMessage) reasons.push('Store.SendMessage missing');
    if (!Store.WidFactory) reasons.push('Store.WidFactory missing');
    if (!Store.MsgKey) reasons.push('Store.MsgKey missing');
    if (!Store.User) reasons.push('Store.User missing');
    // Media-readiness is yellow-warning only — text-only users are not
    // disturbed. Image send attempts at runtime will surface the exact
    // missing module via sendImage's guards.
    if (!Store.MediaUpload) reasons.push('MediaUpload missing — image send disabled');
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
      } else if (data.type === 'mediaPut') {
        // SW forwards this from popup via chrome.runtime.sendMessage ->
        // chrome.tabs.sendMessage -> here. The blob lives in WA Web IDB
        // (origin https://web.whatsapp.com) — write it via
        // globalThis.__WA_MEDIA_STORE__.putMedia (loaded by
        // lib/media-store.classic.js in MAIN world).
        const mediaApi = globalThis.__WA_MEDIA_STORE__;
        if (!mediaApi) {
          throw new Error('media-store not loaded (lib/media-store.classic.js missing?)');
        }
        result = await mediaApi.putMedia(data.mediaId, {
          blob: data.blob, mime: data.mime, name: data.name, sizeBytes: data.sizeBytes,
        });
      } else if (data.type === 'mediaDelete') {
        const mediaApi = globalThis.__WA_MEDIA_STORE__;
        if (!mediaApi) {
          result = null; // best-effort: nothing to delete
        } else {
          result = await mediaApi.deleteMedia(data.id);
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
      // Phase-1 debug: surface the real error to the WA Web console so
      // we can diagnose without reading the SW DevTools. Once V17 is
      // stable, drop this log and rely on the toast in popup.
      try {
        console.error('[WA Scheduler] main-world dispatch failed for', data?.type,
          '—', e?.message || String(e), '\n', e?.stack || '(no stack)');
      } catch (_) {}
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

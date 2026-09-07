// sandbox-send-image-e2e.mjs
//
// Read-only E2E harness for the V17 sendImage 7-step pipeline in
// spike-extension/injected/main-world.js. Loads the real source into a
// vm context, mounts a fully-mocked WA Web module set on window.require,
// captures every mock call, then drives window.__WA__.sendImage(...) and
// asserts the shape of the final addAndSendMsgToChat message.
//
// Pure Node 22 — no npm install, no network, no disk writes (besides
// stdout). Run from the repo root:
//
//   node spike-extension/dev-tools/sandbox-send-image-e2e.mjs
//
// Exits 0 on full pass, 1 on any assertion failure.

import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(__filename), '..', '..');
const MAIN_WORLD = path.join(REPO_ROOT, 'spike-extension', 'injected', 'main-world.js');

// -------- Assertion helpers ----------------------------------------------
let passes = 0;
let fails = 0;
const failures = [];
function check(label, cond, detail = '') {
  if (cond) {
    passes += 1;
    process.stdout.write(`  [PASS] ${label}\n`);
  } else {
    fails += 1;
    failures.push(label + (detail ? ' — ' + detail : ''));
    process.stdout.write(`  [FAIL] ${label}${detail ? ' — ' + detail : ''}\n`);
  }
}

// -------- Recording mock factory ----------------------------------------
function makeRecorder() {
  const calls = [];
  const fn = function (...args) { calls.push(args); };
  fn.calls = calls;
  return fn;
}
function asyncRecorder() {
  const calls = [];
  const fn = async function (...args) { calls.push(args); };
  fn.calls = calls;
  return fn;
}

// -------- Read source ----------------------------------------------------
const source = readFileSync(MAIN_WORLD, 'utf8');

// -------- Build mock WA Web modules --------------------------------------
// All 5 media-pipeline webpack modules + Collections modules the script
// resolves during exposeStore(). Each mocks the single method the source
// actually calls; we don't bother with anything else.
const MOCKS = {
  // OpaqueData.createFromData(file, type) — returns an opaque object
  // (used as input to MediaPrep.prepRawMedia).
  WAWebMediaOpaqueData: (() => {
    function createFromData(file, type) {
      createFromData.calls.push([file, type]);
      // Return a tagged opaque so source can detect it later.
      const opaque = { __opaque: true, _file: file };
      createFromData.results.push(opaque);
      return opaque;
    }
    createFromData.calls = [];
    createFromData.results = [];
    return { createFromData };
  })(),

  // MediaPrep.prepRawMedia(opaque, params) — returns object with
  // .waitForPrep(). Record the synchronous call; have waitForPrep
  // resolve to a mediaData-shaped object.
  WAWebPrepRawMedia: (() => {
    function prepRawMedia(opaque, params) {
      prepRawMedia.calls.push([opaque, params]);
      // Build mediaData with the 4 keys source reads after waitForPrep.
      const mediaData = {
        filehash: 'mock-filehash-aabbccdd1122',
        mimetype: 'image/jpeg',
        type: 'image',
        isGif: false,
        mediaBlob: { __opaque: true, _file: opaque },
      };
      mediaData.set = function (fields) {
        Object.assign(this, fields);
      };
      // waitForPrep must RESOLVE to mediaData (not just be a spy). The
      // spy pattern below both records the call AND returns mediaData
      // so source's `const mediaData = await mediaPrep.waitForPrep()`
      // gets a populated object.
      const waitForPrep = async function (...args) {
        waitForPrep.calls.push(args);
        return mediaData;
      };
      waitForPrep.calls = [];
      return { waitForPrep };
    }
    // Attach .calls directly to prepRawMedia so the report loop can
    // use MOCKS.WAWebPrepRawMedia.prepRawMedia.calls uniformly.
    prepRawMedia.calls = [];
    return { prepRawMedia };
  })(),

  // MediaObject.getOrCreateMediaObject(hash)
  WAWebMediaStorage: (() => {
    function getOrCreateMediaObject(hash) {
      getOrCreateMediaObject.calls.push([hash]);
      return { filehash: hash, type: 'image', size: 12345 };
    }
    // Attach .calls so the report loop sees the recordings.
    getOrCreateMediaObject.calls = [];
    return { getOrCreateMediaObject };
  })(),

  // MediaTypes.msgToMediaType({type, isGif, isNewsletter})
  WAWebMmsMediaTypes: (() => {
    function msgToMediaType(opts) {
      msgToMediaType.calls.push([opts]);
      return 'image';
    }
    msgToMediaType.calls = [];
    return { msgToMediaType };
  })(),

  // MediaUpload.uploadMedia({mimetype, mediaObject, mediaType})
  // Returns {mediaEntry: {8 wwebjs-canonical fields}}.
  WAWebMediaMmsV4Upload: (() => {
    async function uploadMedia(dataToUpload) {
      uploadMedia.calls.push([dataToUpload]);
      return {
        mediaEntry: {
          mmsUrl: 'https://mmi.whatsapp.net/v/t62.711012/mocks/mms',
          deprecatedMms3Url: 'https://mmi.whatsapp.net/v/t62.711012/mocks/mms3',
          directPath: '/v/t62.711012/mocks/direct-path',
          mediaKey: 'mock-media-key-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
          mediaKeyTimestamp: 1700000000,
          encFilehash: 'mock-encfilehash-aabbccdd',
          uploadHash: 'mock-uploadhash-eeff0011',
          sidecar: 'mock-sidecar-zz',
          firstFrameSidecar: 'mock-firstframe-xx',
        },
      };
    }
    uploadMedia.calls = [];
    return { uploadMedia };
  })(),

  // Collections module (only the symbols exposeStore() actually touches).
  WAWebCollections: {
    Chat: { get: () => null }, // force the findOrCreateLatestChat path
    Msg: {},
    User: {},
    WidFactory: {},
    MsgKey: {},
    FindOrCreateChat: {},
    SendMessage: { addAndSendMsgToChat: () => {} },
    FindChatAction: {},
    ChatGetters: {},
    Contact: {},
  },

  // The other require()s the source makes — minimal shapes.
  WAWebConnModel: { Conn: null },
  WAWebCmd: { Cmd: null },
  WAWebSendMsgChatAction: {
    addAndSendMsgToChat: () => [Promise.resolve(undefined)],
  },
  WAWebMsgKey: {
    newId: async () => 'mock-msg-id',
    // Source calls `new MsgKey({...})` — MockMsgKey below must be a class,
    // NOT a plain object, otherwise `new Store.MsgKey({...})` throws
    // TypeError. We replace the entry below with the class itself so
    // both `Store.MsgKey.newId(...)` and `new Store.MsgKey({...})` work.
  },
  WAWebUserPrefsMeUser: {
    getMaybeMePnUser: () => ({ _serialized: '1111111111@s.whatsapp.net' }),
    getMaybeMeLidUser: () => null,
  },
  WAWebWidFactory: {
    createWid: (id) => ({ _serialized: id, isGroup: () => id.endsWith('@g.us') }),
  },
  WAWebFindChatAction: {
    findOrCreateLatestChat: async (wid) => ({
      chat: { id: wid, subject: 'Mock Group', isGroup: true },
    }),
  },
  WAWebChatGetters: {},
  WAWebEphemeralFieldsMsgActionsUtils: null,
  WAWebMediaDataUtils: null, // null — Step 5b BlobCache pre-warm should be skipped
};

// src expects `new Store.MsgKey({...})` and `Store.MsgKey.newId()`.
// WAWebMsgKey must therefore be a class with static `newId`, not a
// plain object — `new plainObject(...)` throws TypeError.
class MockMsgKey {
  constructor(o) { Object.assign(this, o); }
  static async newId() { return 'mock-msg-id'; }
}
// Replace the entry entirely (Object.assign preserves the class only if
// it's already a function/class — easier to just swap).
MOCKS.WAWebMsgKey = MockMsgKey;

// Re-record addAndSendMsgToChat with proper async resolution.
const sendRecorder = makeRecorder('SendMessage.addAndSendMsgToChat');
MOCKS.WAWebSendMsgChatAction.addAndSendMsgToChat = function (chat, message) {
  sendRecorder(chat, message);
  return [Promise.resolve(undefined)];
};

// -------- Build vm context ------------------------------------------------
const consoleLines = [];
const fakeConsole = {
  log: (...a) => consoleLines.push(a.map(stringify).join(' ')),
  warn: (...a) => consoleLines.push('[warn] ' + a.map(stringify).join(' ')),
  error: (...a) => consoleLines.push('[error] ' + a.map(stringify).join(' ')),
  info: (...a) => consoleLines.push(a.map(stringify).join(' ')),
  debug: () => {},
};
function stringify(v) {
  if (typeof v === 'string') return v;
  try { return JSON.stringify(v); } catch (_) { return String(v); }
}

const sandbox = {
  console: fakeConsole,
  // Provide a minimal `window` and `globalThis` aliased so the source's
  // `globalThis.__WA_LOAD_MAIN__`, `window.__WA__`, `window.require` all
  // resolve through the same object.
  globalThis: {},
  window: {},
  // IndexedDB stub — the source only *kicks off* buildIdbIndex in the
  // background; it won't be awaited in this harness. A bare stub is fine.
  indexedDB: {
    open: () => ({
      onsuccess: null, onerror: null, onupgradeneeded: null,
      result: null, error: null,
    }),
  },
  document: {
    body: {},
    querySelector: () => null,
    addEventListener: () => {},
  },
  MutationObserver: class { observe() {} disconnect() {} },
  File: class File {
    constructor(parts, name, opts) {
      this.parts = parts; this.name = name || 'file';
      this.type = (opts && opts.type) || '';
      this.size = (parts && parts[0] && parts[0].size) || 0;
    }
  },
  Buffer,
  setTimeout, clearTimeout,
};
sandbox.globalThis.setTimeout = setTimeout;
sandbox.globalThis.clearTimeout = clearTimeout;
sandbox.globalThis.__WA_LOAD_MAIN__ = false;
sandbox.globalThis.__WA_VERSION__ = '0.7.0';
sandbox.globalThis.__WA_MEDIA_STORE__ = {
  getMedia: async () => null,
  deleteMedia: async () => {},
};
// Alias window === globalThis so the source's `window.*` and
// `globalThis.*` resolve to the same object.
sandbox.window = sandbox.globalThis;
sandbox.window.addEventListener = () => {};
sandbox.window.postMessage = () => {};
sandbox.window.WADeprecatedSendIq = {};
// `window.require` looks up MOCKS by name.
sandbox.window.require = (name) => {
  if (!(name in MOCKS)) throw new Error('unknown module: ' + name);
  return MOCKS[name];
};
sandbox.globalThis.require = sandbox.window.require;
sandbox.require = sandbox.window.require;

// -------- Load main-world.js into the context -----------------------------
const wrappedSrc = `'use strict';\n${source}\n`;
const fn = new vm.Script(wrappedSrc, { filename: 'main-world.js' });
const ctx = vm.createContext(sandbox);
fn.runInContext(ctx);

// After load, the source sets window.__WA__. Grab it.
const WA = sandbox.window.__WA__;
if (!WA) {
  process.stdout.write('FATAL: window.__WA__ not installed by main-world.js\n');
  process.stdout.write('Console capture during load:\n');
  for (const l of consoleLines) process.stdout.write('  ' + l + '\n');
  process.exit(1);
}

// -------- Drive sendImage -------------------------------------------------
// Fake Blob: 1-byte ArrayBuffer wrapped in our minimal File class via the
// `blob instanceof File` branch — `new File([fakeBuf], 'image', ...)`.
const fakeBuf = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]).buffer; // JPEG magic
const fakeBlob = new sandbox.File([fakeBuf], 'orig.jpg', { type: 'image/jpeg' });
const CHAT_ID = '120363012345678@g.us';
const CAPTION = 'caption text';

(async () => {
  let result, err;
  try {
    result = await WA.sendImage(CHAT_ID, fakeBlob, 'image/jpeg', CAPTION);
  } catch (e) {
    err = e;
  }

  if (err) {
    process.stdout.write('sendImage threw: ' + (err.stack || err.message || err) + '\n');
  }

  // -------- Output: console capture -------------------------------------
  process.stdout.write('\n=== captured console.log (7 STEP lines) ===\n');
  const stepLines = consoleLines.filter((l) => l.includes('sendImage STEP'));
  for (const l of stepLines) process.stdout.write(l + '\n');

  // -------- Output: mock call records -----------------------------------
  // Each entry is an array of arg tuples (one per call). waitForPrep is
  // intentionally absent from this map — it's a per-call closure inside
  // prepRawMedia and we don't have a stable handle on it. Indirect
  // verification: MediaUpload.uploadMedia.calls[0].args[0].mediaObject
  // has the same .filehash as MediaPrep.prepRawMedia's mock return.
  process.stdout.write('\n=== mock call records ===\n');
  const rec = {
    OpaqueData: MOCKS.WAWebMediaOpaqueData.createFromData.calls,
    MediaPrep: MOCKS.WAWebPrepRawMedia.prepRawMedia.calls,
    MediaObject: MOCKS.WAWebMediaStorage.getOrCreateMediaObject.calls,
    MediaTypes: MOCKS.WAWebMmsMediaTypes.msgToMediaType.calls,
    MediaUpload: MOCKS.WAWebMediaMmsV4Upload.uploadMedia.calls,
    SendMessage: sendRecorder.calls,
  };
  for (const [k, v] of Object.entries(rec)) {
    process.stdout.write(`  ${k}: ${v.length} call(s)\n`);
    v.forEach((args, i) => {
      const s = args.map(stringify).join(', ');
      process.stdout.write(`    [${i}] (${s})\n`);
    });
  }

  // -------- Assertions --------------------------------------------------
  process.stdout.write('\n=== assertions ===\n');

  // A) Pipeline didn't throw.
  check('sendImage returned without throwing', !err,
    err ? String(err.message || err) : '');
  check('sendImage returned {ok:true,msgId}', !err && result && result.ok === true,
    !err ? JSON.stringify(result) : '');

  // B) Console capture: all 7 STEP lines present.
  for (let i = 1; i <= 7; i += 1) {
    const re = new RegExp(`sendImage STEP ${i}/7`);
    check(`console.log contains "sendImage STEP ${i}/7"`, stepLines.some((l) => re.test(l)));
  }

  // C) Step 1: OpaqueData.createFromData called with (File, mime).
  const opaqueCalls = MOCKS.WAWebMediaOpaqueData.createFromData.calls;
  check('Step 1: OpaqueData.createFromData called once', opaqueCalls.length === 1,
    'got ' + opaqueCalls.length);
  if (opaqueCalls[0]) {
    check('Step 1: arg0 is File-like', opaqueCalls[0][0] && typeof opaqueCalls[0][0] === 'object');
    check('Step 1: arg1 is the mime string', opaqueCalls[0][1] === 'image/jpeg',
      'got ' + JSON.stringify(opaqueCalls[0][1]));
  }

  // D) Step 2: MediaPrep.prepRawMedia called with (opaque, flags).
  const prepCalls = MOCKS.WAWebPrepRawMedia.prepRawMedia.calls;
  check('Step 2: prepRawMedia called once', prepCalls.length === 1,
    'got ' + prepCalls.length);
  if (prepCalls[0]) {
    check('Step 2: arg0 is the opaqueData from step 1',
      prepCalls[0][0] === MOCKS.WAWebMediaOpaqueData.createFromData.results[0]);
    check('Step 2: arg1 has asSticker:false',
      prepCalls[0][1] && prepCalls[0][1].asSticker === false);
    check('Step 2: arg1 has asGif:false',
      prepCalls[0][1] && prepCalls[0][1].asGif === false);
    check('Step 2: arg1 has isPtt:false',
      prepCalls[0][1] && prepCalls[0][1].isPtt === false);
    check('Step 2: arg1 has asDocument:false',
      prepCalls[0][1] && prepCalls[0][1].asDocument === false);
  }

  // E) Step 4: getOrCreateMediaObject called with the filehash.
  const moCalls = MOCKS.WAWebMediaStorage.getOrCreateMediaObject.calls;
  check('Step 4: getOrCreateMediaObject called once', moCalls.length === 1);
  if (moCalls[0]) {
    check('Step 4: arg0 equals mock filehash',
      moCalls[0][0] === 'mock-filehash-aabbccdd1122',
      'got ' + JSON.stringify(moCalls[0][0]));
  }

  // F) Step 5: msgToMediaType called with {type, isGif, isNewsletter:false}.
  const mtCalls = MOCKS.WAWebMmsMediaTypes.msgToMediaType.calls;
  check('Step 5: msgToMediaType called once', mtCalls.length === 1);
  if (mtCalls[0]) {
    check('Step 5: arg has type=image', mtCalls[0][0]?.type === 'image');
    check('Step 5: arg has isGif=false', mtCalls[0][0]?.isGif === false);
    check('Step 5: arg has isNewsletter=false', mtCalls[0][0]?.isNewsletter === false);
  }

  // G) Step 6: uploadMedia called with {mimetype, mediaObject, mediaType}.
  const upCalls = MOCKS.WAWebMediaMmsV4Upload.uploadMedia.calls;
  check('Step 6: uploadMedia called once', upCalls.length === 1);
  if (upCalls[0]) {
    check('Step 6: arg.mimetype=image/jpeg',
      upCalls[0][0]?.mimetype === 'image/jpeg',
      'got ' + JSON.stringify(upCalls[0][0]?.mimetype));
    check('Step 6: arg.mediaObject is the object from step 4',
      upCalls[0][0]?.mediaObject && upCalls[0][0].mediaObject.filehash === 'mock-filehash-aabbccdd1122');
    check('Step 6: arg.mediaType=="image"',
      upCalls[0][0]?.mediaType === 'image');
  }

  // H) Step 7: addAndSendMsgToChat called once with the full message.
  const sendCalls = sendRecorder.calls;
  check('Step 7: addAndSendMsgToChat called once', sendCalls.length === 1);
  let message;
  if (sendCalls[0]) {
    const chat = sendCalls[0][0];
    message = sendCalls[0][1];
    check('Step 7: arg0 is the chat object',
      chat && chat.id && chat.id._serialized === CHAT_ID);

    // I) 13 wwebjs-canonical fields on the final message.
    // mediaData.set() spreads 12 + mimetype from message base = 13.
    const REQUIRED = [
      // 12 from mediaData.set(...)
      'clientUrl', 'deprecatedMms3Url', 'directPath', 'mediaKey',
      'mediaKeyTimestamp', 'filehash', 'encFilehash', 'uploadhash',
      'size', 'streamingSidecar', 'firstFrameSidecar', 'mediaHandle',
      // 13th: mimetype (from message base; survives the ...mediaData spread
      // because mediaData's mimetype was 'image/jpeg' too, but the message
      // base's explicit `mimetype` from line 369 is the canonical wwebjs
      // field on the OUTBOUND message object).
      'mimetype',
    ];
    for (const f of REQUIRED) {
      check(`final message has wwebjs field "${f}"`,
        message && Object.prototype.hasOwnProperty.call(message, f),
        message ? 'missing — keys=' + Object.keys(message).sort().join(',') : 'no message');
    }

    // Sanity: values for the spread-from-mediaEntry fields come from the mock.
    if (message) {
      check('final message.clientUrl from mock mmsUrl',
        message.clientUrl === 'https://mmi.whatsapp.net/v/t62.711012/mocks/mms');
      check('final message.uploadhash from mock uploadHash',
        message.uploadhash === 'mock-uploadhash-eeff0011');
      check('final message.filehash from mediaObject.filehash',
        message.filehash === 'mock-filehash-aabbccdd1122');
      check('final message.size from mediaObject.size',
        message.size === 12345);
      check('final message.mediaHandle is null (image default)',
        message.mediaHandle === null);
      check('final message.body == caption',
        message.body === CAPTION);
      check('final message.caption == caption',
        message.caption === CAPTION);
      check('final message.type == "chat" (image default)',
        message.type === 'chat',
        message ? 'got type=' + JSON.stringify(message.type) + ', all keys=' + Object.keys(message).sort().join(',') : 'no message');
    }
  }

  // -------- Summary ------------------------------------------------------
  process.stdout.write(`\n=== summary ===\n`);
  process.stdout.write(`assertions: ${passes + fails} (${passes} passed, ${fails} failed)\n`);
  if (fails > 0) {
    process.stdout.write(`FAIL\n`);
    for (const f of failures) process.stdout.write(`  - ${f}\n`);
    process.exit(1);
  }
  process.stdout.write(`PASS\n`);
  process.exit(0);
})();
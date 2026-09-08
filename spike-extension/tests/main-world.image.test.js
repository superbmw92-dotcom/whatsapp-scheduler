// tests/main-world.image.test.js
//
// Static (string-grep) tests for sendImage wiring inside main-world.js.
// Why static: main-world.js is wrapped in an IIFE; we can't `import` it
// from Node without a fake window/globalThis harness, and adding one
// just for this test pulls in significant surface area. Instead we
// grep the source for the contract that sendImage MUST satisfy.
//
// V17 (Phase 1) shape: 7-step pipeline mirroring wwebjs processMediaData.
// The older 2-line sendImage (single uploadMedia call) is gone; tests
// reflect the new shape. Field names are pinned to wwebjs source so a
// future "let's drop this" refactor would break these tests.
//
// Run: node --test tests/main-world.image.test.js

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MAIN = resolve(__dirname, '../injected/main-world.js');

function read() {
  return readFileSync(MAIN, 'utf8');
}

// Helper: extract everything from the start of sendImage to the next
// top-level function/closing brace heuristic. Used to scope grep
// assertions to sendImage's body, not the rest of the file.
function sendImageSection(src) {
  return src.split(/async\s+function\s+sendImage/)[1] || '';
}

function exposeStoreSection(src) {
  return src.split(/function\s+exposeStore/)[1] || '';
}

test('main-world.js exists and is non-empty', () => {
  const src = read();
  assert.ok(src.length > 1000, 'main-world.js is suspiciously short');
});

test('sendImage function is defined as async', () => {
  const src = read();
  assert.match(src, /async\s+function\s+sendImage\s*\(/);
});

test('sendImage takes (chatId, blob, mime, caption) — signature match', () => {
  const src = read();
  assert.match(src, /async\s+function\s+sendImage\s*\(\s*chatId\s*,\s*blob\s*,\s*mime\s*,\s*caption\s*\)/);
});

// ----- Pipeline guards: each module must have a clear missing-error -----

test('sendImage guards on OpaqueData missing', () => {
  const src = read();
  assert.match(sendImageSection(src), /OpaqueData missing/);
});

test('sendImage guards on MediaPrep missing', () => {
  const src = read();
  assert.match(sendImageSection(src), /MediaPrep\.\s*prepRawMedia missing/);
});

test('sendImage guards on MediaObject missing', () => {
  const src = read();
  assert.match(sendImageSection(src), /MediaObject missing/);
});

test('sendImage guards on MediaTypes missing', () => {
  const src = read();
  assert.match(sendImageSection(src), /MediaTypes missing/);
});

test('sendImage guards on MediaUpload.uploadMedia missing', () => {
  const src = read();
  assert.match(sendImageSection(src), /MediaUpload\.uploadMedia missing/);
});

// ----- 7-step pipeline presence -----

test('Step 1/7: OpaqueData.createFromData wraps blob as WA File', () => {
  const src = read();
  const body = sendImageSection(src);
  assert.match(body, /Store\.OpaqueData\.createFromData\(/);
  assert.match(body, /new\s+File\(\s*\[\s*blob\s*\]\s*,\s*['"]image['"]/);
});

test('Step 2/7: MediaPrep.prepRawMedia called with asDocument/asSticker/asGif/isPtt all false', () => {
  const src = read();
  const body = sendImageSection(src);
  assert.match(body, /Store\.MediaPrep\.prepRawMedia\(\s*opaqueData\s*,\s*\{/);
  assert.match(body, /asSticker:\s*false/);
  assert.match(body, /asGif:\s*false/);
  assert.match(body, /isPtt:\s*false/);
  assert.match(body, /asDocument:\s*false/);
});

test('Step 3/7: mediaPrep.waitForPrep() awaited for async prep', () => {
  const src = read();
  const body = sendImageSection(src);
  assert.match(body, /mediaPrep\.waitForPrep\s*\(\s*\)/);
  assert.match(body, /await\s+mediaPrep\.waitForPrep/);
});

test('Step 4/7: MediaObject.getOrCreateMediaObject(mediaData.filehash)', () => {
  const src = read();
  const body = sendImageSection(src);
  assert.match(body, /Store\.MediaObject\.getOrCreateMediaObject\(\s*mediaData\.filehash\s*\)/);
});

test('Step 5/7: MediaTypes.msgToMediaType receives type/isGif/isNewsletter', () => {
  const src = read();
  const body = sendImageSection(src);
  assert.match(body, /Store\.MediaTypes\.msgToMediaType\(\s*\{/);
  assert.match(body, /type:\s*mediaData\.type/);
  assert.match(body, /isGif:\s*mediaData\.isGif/);
  assert.match(body, /isNewsletter:\s*false/);
});

test('Step 6/7: MediaUpload.uploadMedia receives dataToUpload object', () => {
  const src = read();
  const body = sendImageSection(src);
  // Build the dataToUpload object literal — the field names must match
  // wwebjs source so WA Web's webpack module accepts it.
  assert.match(body, /dataToUpload\s*=\s*\{/);
  assert.match(body, /mimetype:\s*mediaData\.mimetype/);
  assert.match(body, /mediaObject:\s*mediaObject/);
  assert.match(body, /mediaType:\s*mediaType/);
  assert.match(body, /Store\.MediaUpload\.uploadMedia\(\s*dataToUpload\s*\)/);
});

test('Step 6/7: mediaEntry extracted and required', () => {
  const src = read();
  const body = sendImageSection(src);
  assert.match(body, /uploadedMedia\?\.mediaEntry/);
  assert.match(body, /if\s*\(\s*!mediaEntry\s*\)/);
  assert.match(body, /MediaUpload returned no mediaEntry/);
});

test('Step 7/7: mediaData.set(...) spreads the 13 wwebjs-canonical fields', () => {
  const src = read();
  const body = sendImageSection(src);
  // Field names from wwebjs processMediaData, lines 174-187.
  for (const f of ['clientUrl', 'deprecatedMms3Url', 'directPath', 'mediaKey',
                   'mediaKeyTimestamp', 'filehash', 'encFilehash', 'uploadhash',
                   'size', 'streamingSidecar', 'firstFrameSidecar', 'mediaHandle']) {
    assert.match(body, new RegExp(f + ':'),
      `Step 7/7 must set the ${f} field`);
  }
});

test('Step 7/7: clientUrl/directPath/etc. read from mediaEntry.* (not from uploadedMedia)', () => {
  const src = read();
  const body = sendImageSection(src);
  for (const f of ['clientUrl: mediaEntry\\.mmsUrl',
                   'directPath: mediaEntry\\.directPath',
                   'mediaKey: mediaEntry\\.mediaKey',
                   'encFilehash: mediaEntry\\.encFilehash',
                   'uploadhash: mediaEntry\\.uploadHash']) {
    assert.match(body, new RegExp(f + ','),
      `mediaEntry field wiring for ${f}`);
  }
});

test('Message: spread mediaData.toJSON() into the outbound message', () => {
  const src = read();
  const body = sendImageSection(src);
  assert.match(body, /\.toJSON\(\)/,
    'sendImage must spread mediaData.toJSON() — WA Web mediaData fields are non-enumerable');
});

test('Message: body is caption (or empty string)', () => {
  const src = read();
  const body = sendImageSection(src);
  assert.match(body, /body:\s*caption\s*\|\|\s*['"]['"]/);
});

test('Message: default type is chat; lifted to mediaObject.type for non-image', () => {
  const src = read();
  const body = sendImageSection(src);
  assert.match(body, /type:\s*['"]chat['"]/);
  // The defensive type-lift for non-image media kinds (ptt/audio/video/document).
  assert.match(body, /if\s*\(\s*mediaObject\.type\s*&&\s*mediaObject\.type\s*!==\s*['"]image['"]\s*\)/);
  assert.match(body, /message\.type\s*=\s*mediaObject\.type/);
});

// ----- Debug logging (Phase 1 marker — removed in Phase 2) -----

test('All 7 STEP markers present (Phase 1 debug logging)', () => {
  const src = read();
  const body = sendImageSection(src);
  for (let n = 1; n <= 7; n++) {
    assert.match(body, new RegExp(`sendImage STEP ${n}/7`),
      `STEP ${n}/7 marker missing`);
  }
});

// ----- exposeStore: each module dig wired correctly -----

test('exposeStore wires WAWebMediaOpaqueData', () => {
  const src = read();
  assert.match(exposeStoreSection(src), /Store\.OpaqueData\s*=\s*OpaqueData\?\.module\s*\|\|\s*null/);
  assert.match(exposeStoreSection(src), /safeRequireFirst\(\s*\[\s*['"]WAWebMediaOpaqueData['"]\s*\]\s*\)/);
});

test('exposeStore wires WAWebPrepRawMedia via safeRequireFirst (candidate list)', () => {
  const src = read();
  assert.match(exposeStoreSection(src), /safeRequireFirst\s*\(\s*\[[\s\S]*?WAWebPrepRawMedia[\s\S]*?WAWebMediaPrep[\s\S]*?\]\s*\)/);
});

test('exposeStore wires WAWebMediaStorage (MediaObject)', () => {
  const src = read();
  assert.match(exposeStoreSection(src), /Store\.MediaObject\s*=/);
  assert.match(exposeStoreSection(src), /safeRequireFirst\(\s*\[\s*['"]WAWebMediaStorage['"]\s*\]\s*\)/);
});

test('exposeStore wires WAWebMmsMediaTypes via safeRequireFirst (candidate list)', () => {
  const src = read();
  assert.match(exposeStoreSection(src), /safeRequireFirst\s*\(\s*\[[\s\S]*?WAWebMmsMediaTypes[\s\S]*?WAWebMediaTypes[\s\S]*?\]\s*\)/);
});

test('exposeStore wires WAWebMediaMmsV4Upload via safeRequireFirst', () => {
  const src = read();
  assert.match(exposeStoreSection(src), /safeRequireFirst\s*\(\s*\[[\s\S]*?WAWebMediaMmsV4Upload[\s\S]*?WAWebMediaUpload[\s\S]*?\]\s*\)/);
});

test('exposeStore wires WAWebMediaDataUtils (optional helper)', () => {
  const src = read();
  assert.match(exposeStoreSection(src), /Store\.MediaDataUtils\s*=/);
});

// ----- health() reports media-pipeline readiness -----

test('health() reports each resolved media module in the resolved[] array', () => {
  const src = read();
  // The OpaqueData / MediaPrep / MediaObject / MediaTypes / MediaUpload
  // resolution labels should appear inside the health function body.
  assert.match(src, /resolved\.push\('OpaqueData='\s*\+\s*Store\._opaqueDataResolvedName\)/);
  assert.match(src, /resolved\.push\('MediaPrep='\s*\+\s*Store\._mediaPrepResolvedName\)/);
  assert.match(src, /resolved\.push\('MediaObject='\s*\+\s*Store\._mediaObjectResolvedName\)/);
  assert.match(src, /resolved\.push\('MediaTypes='\s*\+\s*Store\._mediaTypesResolvedName\)/);
  assert.match(src, /resolved\.push\('MediaUpload='\s*\+\s*Store\._mediaUploadResolvedName\)/);
});

test('health() warns when MediaUpload is missing (yellow, not red)', () => {
  const src = read();
  // The yellow-warning string for missing MediaUpload — not a red-state
  // gate, so text-only users are not disturbed.
  assert.match(src, /MediaUpload missing — image send disabled/);
});

// ----- Postmessage handler / IDB cleanup / public surface (unchanged) -----

test('postMessage send handler dispatches by mediaId presence', () => {
  const src = read();
  assert.match(src, /if\s*\(\s*data\.mediaId\s*\)/);
  assert.match(src, /sendImage\s*\(\s*data\.chatId\s*,\s*rec\.blob\s*,\s*rec\.mime\s*,\s*data\.caption/);
});

test('postMessage send handler reads blob from globalThis.__WA_MEDIA_STORE__', () => {
  const src = read();
  assert.match(src, /globalThis\.__WA_MEDIA_STORE__/);
  assert.match(src, /mediaApi\.getMedia/);
  assert.match(src, /mediaApi\.deleteMedia/);
});

test('postMessage send handler deletes IDB blob after send (best-effort cleanup)', () => {
  const src = read();
  assert.match(src, /finally\s*\{[\s\S]{0,300}deleteMedia/);
});

test('sendImage is exposed on window.__WA__ for DevTools probing', () => {
  const src = read();
  assert.match(src, /window\.__WA__\s*=\s*\{[\s\S]*?sendImage/);
});

// ----- VERSION invariant (kept from before) -----

test('VERSION is no longer a top-level const (root cause of double-decl crash)', () => {
  const src = read();
  const lines = src.split(/\r?\n/);
  const directLiteralDecls = lines.filter((line) => {
    if (/^\s*\/\//.test(line)) return false;
    if (!/^\s*const\s+VERSION\s*=/.test(line)) return false;
    return !/const\s+VERSION\s*=\s*globalThis\.__WA_VERSION__/.test(line);
  });
  assert.equal(directLiteralDecls.length, 0,
    `Every const VERSION must read from globalThis.__WA_VERSION__. ` +
    `Found ${directLiteralDecls.length} bad declaration(s):\n` +
    directLiteralDecls.join('\n'));
});

test('globalThis.__WA_VERSION__ holds the v0.7.4 stamp', () => {
  const src = read();
  assert.match(src, /globalThis\.__WA_VERSION__\s*=\s*['"]0\.7\.4['"]/);
});

// ----- Source comment credits wwebjs (provenance) -----

test('source comment credits wwebjs processMediaData (so a future reader knows the shape origin)', () => {
  const src = read();
  assert.match(src, /wwebjs/i);
  assert.match(src, /processMediaData/);
});

// tests/main-world.image.test.js
//
// Static (string-grep) tests for sendImage wiring inside main-world.js.
// Why static: main-world.js is wrapped in an IIFE; we can't `import` it
// from Node without a fake window/globalThis harness, and adding one
// just for this test pulls in significant surface area. Instead we
// grep the source for the contract that sendImage MUST satisfy.
//
// What we lock down:
//   1. sendImage exists as a top-level function in the IIFE
//   2. sendImage uses Store.MediaUpload.processMediaData (not a renamed
//      or hand-rolled upload pipeline)
//   3. sendImage spreads the full mediaData into the message
//   4. The message has type:'image' (not 'chat' — that would break the
//      recipient's renderer)
//   5. addAndSendMsgToChat is the delivery mechanism (same as text path)
//   6. The postMessage 'send' handler dispatches to sendImage when
//      data.mediaId is present, and to sendMessage otherwise
//   7. IDB cleanup runs after a successful sendImage (deleteMedia in
//      a finally block — best-effort, won't fail the send)
//   8. globalThis.__WA_MEDIA_STORE__ is the bridge to lib/media-store.classic.js
//   9. sendImage is exposed on window.__WA__ so SW/devtools can probe it
//  10. Documentation reference to wwebjs (so a future reader knows
//      where this shape came from)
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

test('main-world.js exists and is non-empty', () => {
  const src = read();
  assert.ok(src.length > 1000, 'main-world.js is suspiciously short');
});

test('sendImage function is defined as async', () => {
  const src = read();
  assert.match(src, /async\s+function\s+sendImage\s*\(/);
});

test('sendImage uses Store.MediaUpload.processMediaData', () => {
  const src = read();
  assert.match(src, /Store\.MediaUpload\.processMediaData/);
});

test('sendImage spreads mediaData into the message (not a manual field pick)', () => {
  // We rely on wwebjs's Injected.sendMessage to copy the right fields
  // from mediaData into the message it builds. If a future contributor
  // reverts to a manual field copy, the recipient sees a broken image.
  const src = read();
  // Look for the spread inside the sendImage body specifically. The
  // text sendMessage does NOT use this spread, so a regex hit near
  // sendImage is what we want.
  const sendImageSection = src.split(/async\s+function\s+sendImage/)[1] || '';
  assert.match(sendImageSection, /\.\.\.mediaData/, 'sendImage must spread mediaData into the message');
});

test('sendImage message has type:image (not type:chat)', () => {
  const src = read();
  const sendImageSection = src.split(/async\s+function\s+sendImage/)[1] || '';
  assert.match(sendImageSection, /type:\s*['"]image['"]/);
  assert.doesNotMatch(sendImageSection, /type:\s*['"]chat['"]/);
});

test('sendImage calls addAndSendMsgToChat (same delivery as text)', () => {
  const src = read();
  const sendImageSection = src.split(/async\s+function\s+sendImage/)[1] || '';
  assert.match(sendImageSection, /addAndSendMsgToChat/);
});

test('sendImage awaits msgPromise from addAndSendMsgToChat return', () => {
  const src = read();
  const sendImageSection = src.split(/async\s+function\s+sendImage/)[1] || '';
  // wwebjs pattern: const [msgPromise, ...] = addAndSendMsgToChat(...); await msgPromise;
  assert.match(sendImageSection, /\[msgPromise\]\s*=\s*Store\.SendMessage\.addAndSendMsgToChat/);
  assert.match(sendImageSection, /await\s+msgPromise/);
});

test('sendImage takes (chatId, blob, mime, caption) — signature match', () => {
  const src = read();
  assert.match(src, /async\s+function\s+sendImage\s*\(\s*chatId\s*,\s*blob\s*,\s*mime\s*,\s*caption\s*\)/);
});

test('sendImage guards on MediaUpload missing with a clear error', () => {
  const src = read();
  const sendImageSection = src.split(/async\s+function\s+sendImage/)[1] || '';
  assert.match(sendImageSection, /MediaUpload module not available/);
});

test('postMessage send handler dispatches by mediaId presence', () => {
  const src = read();
  // Find the 'send' branch in the postMessage handler
  assert.match(src, /if\s*\(\s*data\.mediaId\s*\)/);
  assert.match(src, /sendImage\s*\(\s*data\.chatId\s*,\s*rec\.blob\s*,\s*rec\.mime\s*,\s*data\.caption/);
  assert.match(src, /else\s*\{[\s\S]{0,200}sendMessage\s*\(\s*data\.chatId\s*,\s*data\.text\s*\)/);
});

test('postMessage send handler reads blob from globalThis.__WA_MEDIA_STORE__', () => {
  const src = read();
  // The handler binds __WA_MEDIA_STORE__ to a local `mediaApi` variable
  // and calls mediaApi.getMedia / .deleteMedia on it. Confirm both the
  // global access and the API calls are present.
  assert.match(src, /globalThis\.__WA_MEDIA_STORE__/);
  assert.match(src, /mediaApi\.getMedia/);
  assert.match(src, /mediaApi\.deleteMedia/);
});

test('postMessage send handler deletes IDB blob after send (best-effort cleanup)', () => {
  const src = read();
  // Look for deleteMedia inside a finally block, scoped to the mediaId branch.
  assert.match(src, /finally\s*\{[\s\S]{0,300}deleteMedia/);
});

test('exposeStore wires WAWebMediaMmsV4Upload via safeRequireFirst', () => {
  const src = read();
  assert.match(src, /safeRequireFirst\s*\(\s*\[[\s\S]*?WAWebMediaMmsV4Upload[\s\S]*?WAWebMediaUpload[\s\S]*?\]\s*\)/);
});

test('exposeStore wires WAWebPrepRawMedia via safeRequireFirst', () => {
  const src = read();
  assert.match(src, /safeRequireFirst\s*\(\s*\[[\s\S]*?WAWebPrepRawMedia[\s\S]*?WAWebMediaPrep[\s\S]*?\]\s*\)/);
});

test('sendImage is exposed on window.__WA__ for DevTools probing', () => {
  const src = read();
  assert.match(src, /window\.__WA__\s*=\s*\{[\s\S]*?sendImage/);
});

test('processMediaData is called with v1-safe option flags', () => {
  // All four "as*" toggles must be explicit false so a future change to
  // the option set is visible in code review. forceMediaHd must be false.
  const src = read();
  const sendImageSection = src.split(/async\s+function\s+sendImage/)[1] || '';
  assert.match(sendImageSection, /asDocument:\s*false/);
  assert.match(sendImageSection, /asSticker:\s*false/);
  assert.match(sendImageSection, /asGif:\s*false/);
  assert.match(sendImageSection, /asPtt:\s*false/);
  assert.match(sendImageSection, /forceMediaHd:\s*false/);
});

test('sendImage body sets caption on the message (when caption is provided)', () => {
  const src = read();
  const sendImageSection = src.split(/async\s+function\s+sendImage/)[1] || '';
  assert.match(sendImageSection, /body:\s*caption\s*\|\|\s*['"]['"]/);
});

test('source comment credits wwebjs (so a future reader knows the shape origin)', () => {
  const src = read();
  assert.match(src, /wwebjs/i);
  assert.match(src, /processMediaData/);
});

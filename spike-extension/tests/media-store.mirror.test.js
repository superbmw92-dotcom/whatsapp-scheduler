// tests/media-store.mirror.test.js
//
// Sync invariant: lib/media-store.classic.js MUST mirror lib/media-store.js.
// Any drift between the two is a hidden bug — the ESM file is what tests
// import, but the classic mirror is what the MAIN-world content script
// actually uses. Drift = jobs enqueue via one and read via the other.
//
// What we check:
//   1. Both files export/define the same public names:
//        MAX_MEDIA_BYTES, putMedia, getMedia, deleteMedia
//   2. Both files reference the same DB_NAME / STORE / DB_VERSION constants
//   3. The MAX_MEDIA_BYTES value (the size cap) is the same number
//   4. The cap-check string format is identical (so error messages match)
//
// We compare by reading the files as text and grepping for the expected
// tokens. This is intentionally a string-based test — we do NOT load
// the modules, because the classic mirror uses an IIFE + globalThis
// pattern that doesn't load cleanly under `import()`.
//
// Run: node --test tests/media-store.mirror.test.js

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ESM = resolve(__dirname, '../lib/media-store.js');
const CLASSIC = resolve(__dirname, '../lib/media-store.classic.js');

function read(p) {
  return readFileSync(p, 'utf8');
}

test('ESM file exists and is non-empty', () => {
  const src = read(ESM);
  assert.ok(src.length > 500, 'ESM file is suspiciously short');
});

test('Classic mirror file exists and is non-empty', () => {
  const src = read(CLASSIC);
  assert.ok(src.length > 500, 'classic mirror is suspiciously short');
});

test('Both files define MAX_MEDIA_BYTES', () => {
  const esm = read(ESM);
  const classic = read(CLASSIC);
  assert.match(esm, /export\s+const\s+MAX_MEDIA_BYTES\s*=\s*(\d+)/);
  assert.match(classic, /const\s+MAX_MEDIA_BYTES\s*=\s*(\d+)/);
});

test('MAX_MEDIA_BYTES value is identical between ESM and classic (8 MB cap)', () => {
  const esm = read(ESM);
  const classic = read(CLASSIC);
  // Both files use the same expression form to keep this test honest about
  // the cap value — if you intentionally change one, change both.
  assert.match(esm, /export\s+const\s+MAX_MEDIA_BYTES\s*=\s*8\s*\*\s*1024\s*\*\s*1024/);
  assert.match(classic, /const\s+MAX_MEDIA_BYTES\s*=\s*8\s*\*\s*1024\s*\*\s*1024/);
});

test('Both files reference the same DB_NAME', () => {
  const esm = read(ESM);
  const classic = read(CLASSIC);
  const esmDb = esm.match(/const\s+DB_NAME\s*=\s*['"]([^'"]+)['"]/)[1];
  const classicDb = classic.match(/const\s+DB_NAME\s*=\s*['"]([^'"]+)['"]/)[1];
  assert.equal(esmDb, classicDb, `DB_NAME drift: ESM=${esmDb}, classic=${classicDb}`);
});

test('Both files reference the same objectStore name', () => {
  const esm = read(ESM);
  const classic = read(CLASSIC);
  const esmStore = esm.match(/const\s+STORE\s*=\s*['"]([^'"]+)['"]/)[1];
  const classicStore = classic.match(/const\s+STORE\s*=\s*['"]([^'"]+)['"]/)[1];
  assert.equal(esmStore, classicStore);
});

// IDB-connection-loss retry: the classic mirror caches _dbPromise but
// the browser closes that connection on pagehide / visibilitychange.
// Operations on a closed connection throw InvalidStateError, which
// the classic mirror now recovers from by evicting the cache and
// retrying once. This test verifies the recovery code path exists.
test('classic mirror recovers from InvalidStateError via retry', () => {
  const classic = read(CLASSIC);
  assert.match(classic, /InvalidStateError/);
  assert.match(classic, /withRetry/);
  assert.match(classic, /pagehide/);
  assert.match(classic, /visibilitychange/);
});

test('Both files reference the same DB_VERSION', () => {
  const esm = read(ESM);
  const classic = read(CLASSIC);
  const esmVer = Number(esm.match(/const\s+DB_VERSION\s*=\s*(\d+)/)[1]);
  const classicVer = Number(classic.match(/const\s+DB_VERSION\s*=\s*(\d+)/)[1]);
  assert.equal(esmVer, classicVer);
});

test('Cap-rejection error string is identical (UI surfaces it to the user)', () => {
  const esm = read(ESM);
  const classic = read(CLASSIC);
  const esmMsg = esm.match(/`media too large: \$\{sizeBytes\} bytes exceeds limit of \$\{MAX_MEDIA_BYTES\}`/);
  const classicMsg = classic.match(/`media too large: \$\{sizeBytes\} bytes exceeds limit of \$\{MAX_MEDIA_BYTES\}`/);
  assert.ok(esmMsg, "ESM cap-rejection error template not found — has the message format changed?");
  assert.ok(classicMsg, "classic mirror cap-rejection error template not found — has the message format changed?");
});

test('Both files implement putMedia / getMedia / deleteMedia', () => {
  const esm = read(ESM);
  const classic = read(CLASSIC);
  for (const fn of ['putMedia', 'getMedia', 'deleteMedia']) {
    assert.match(esm, new RegExp(`export\\s+async\\s+function\\s+${fn}\\s*\\(`), `ESM missing ${fn}`);
    assert.match(classic, new RegExp(`async\\s+function\\s+${fn}\\s*\\(`), `classic missing ${fn}`);
  }
});

test('Classic mirror exposes the surface on globalThis.__WA_MEDIA_STORE__', () => {
  const classic = read(CLASSIC);
  assert.match(classic, /globalThis\.__WA_MEDIA_STORE__\s*=\s*\{/);
  // All three functions plus the size cap should be in the exposed object.
  for (const fn of ['putMedia', 'getMedia', 'deleteMedia', 'MAX_MEDIA_BYTES']) {
    assert.match(classic, new RegExp(`\\b${fn}\\b`), `classic surface missing ${fn}`);
  }
});

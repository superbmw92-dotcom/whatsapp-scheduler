'use strict';
// Pure IDB CRUD for image blobs (wa-sched-media).
//
// Purpose: stage scheduled-image attachments. When a user picks a JPEG/PNG
// in the popup or FAB modal, the file is put here under a per-job id.
// At send time, the service worker (or MAIN world) reads the blob back,
// hands it to WAWebUploadMedia.processMediaData(), then deletes the entry.
//
// Production callers: background.js (SW, ESM) and injected/main-world.js
// (classic script, uses the classic mirror at lib/media-store.classic.js).
// No Node-side tests by design — see plan
// `.hermes/plans/2026-09-06_133425-schedule-send-image.md` for the
// verification rationale (project ships zero npm dependencies; IDB is
// verified via Task 1's browser probe + Task 10's E2E).
//
// DB schema:
//   wa-sched-media (version 1)
//     objectStore 'media' { keyPath: 'id' }
//       record: { id, blob, mime, name, sizeBytes }

const DB_NAME = 'wa-sched-media';
const DB_VERSION = 1;
const STORE = 'media';

// Hard cap on per-blob size. Chosen to leave headroom under the per-origin
// 10 MB IDB soft ceiling for a small number of concurrent staged jobs.
// Bump only if you've measured that your Edge profile can sustain more.
export const MAX_MEDIA_BYTES = 8 * 1024 * 1024; // 8 MB

// Single connection promise, shared across calls. Reusing a connection is
// the recommended IDB pattern; opening one per call would deadlock under
// concurrent updates because each open goes through versionchange.
let _dbPromise = null;
function openDb() {
  if (_dbPromise) return _dbPromise;
  _dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) {
        req.result.createObjectStore(STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('idb open failed'));
    // If the DB is blocked (e.g. another tab is holding an older version),
    // surface that as a rejection rather than hanging forever.
    req.onblocked = () => reject(new Error('idb open blocked by another tab'));
  });
  return _dbPromise;
}

function tx(mode) {
  return openDb().then((db) => db.transaction(STORE, mode).objectStore(STORE));
}

export async function putMedia(id, { blob, mime, name, sizeBytes }) {
  if (!id) throw new Error('media id is required');
  if (!blob) throw new Error('media blob is required');
  if (typeof sizeBytes !== 'number' || sizeBytes <= 0) {
    throw new Error('media sizeBytes must be a positive number');
  }
  if (sizeBytes > MAX_MEDIA_BYTES) {
    throw new Error(`media too large: ${sizeBytes} bytes exceeds limit of ${MAX_MEDIA_BYTES}`);
  }
  const store = await tx('readwrite');
  return new Promise((resolve, reject) => {
    const r = store.put({ id, blob, mime: mime || '', name: name || '', sizeBytes });
    r.onsuccess = () => resolve();
    r.onerror = () => reject(r.error);
  });
}

export async function getMedia(id) {
  const store = await tx('readonly');
  return new Promise((resolve, reject) => {
    const r = store.get(id);
    r.onsuccess = () => resolve(r.result || null);
    r.onerror = () => reject(r.error);
  });
}

export async function deleteMedia(id) {
  const store = await tx('readwrite');
  return new Promise((resolve, reject) => {
    const r = store.delete(id);
    r.onsuccess = () => resolve();
    r.onerror = () => reject(r.error);
  });
}

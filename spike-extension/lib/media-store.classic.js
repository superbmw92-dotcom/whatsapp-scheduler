'use strict';
// Classic-script mirror of lib/media-store.js.
//
// Why: injected/main-world.js is a classic script (the manifest's
// content_scripts[0] entry uses world: "MAIN" with no "type": "module").
// Classic scripts can't `import` ESM. So we duplicate the surface as a
// classic IIFE that exposes the same helpers on globalThis.
//
// Surface exposed:
//   globalThis.__WA_MEDIA_STORE__ = { putMedia, getMedia, deleteMedia,
//                                     MAX_MEDIA_BYTES }
//
// Sync rule: keep this in lockstep with lib/media-store.js. Any change
// to the schema, helpers, or MAX_MEDIA_BYTES must be reflected in both
// files. The wiring.test.js style pattern can be extended to enforce
// this with a string-comparison test if the divergence becomes a
// maintenance hazard.

(function () {
  if (globalThis.__WA_MEDIA_STORE__) return;
  globalThis.__WA_MEDIA_STORE__ = true;

  const DB_NAME = 'wa-sched-media';
  const DB_VERSION = 1;
  const STORE = 'media';

  const MAX_MEDIA_BYTES = 8 * 1024 * 1024; // mirrors MAX_MEDIA_BYTES in lib/media-store.js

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
      req.onblocked = () => reject(new Error('idb open blocked by another tab'));
    });
    return _dbPromise;
  }

  function tx(mode) {
    return openDb().then((db) => db.transaction(STORE, mode).objectStore(STORE));
  }

  async function putMedia(id, { blob, mime, name, sizeBytes }) {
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

  async function getMedia(id) {
    const store = await tx('readonly');
    return new Promise((resolve, reject) => {
      const r = store.get(id);
      r.onsuccess = () => resolve(r.result || null);
      r.onerror = () => reject(r.error);
    });
  }

  async function deleteMedia(id) {
    const store = await tx('readwrite');
    return new Promise((resolve, reject) => {
      const r = store.delete(id);
      r.onsuccess = () => resolve();
      r.onerror = () => reject(r.error);
    });
  }

  // Expose the public surface. MAIN world can now call
  //   globalThis.__WA_MEDIA_STORE__.getMedia(...)
  //   globalThis.__WA_MEDIA_STORE__.putMedia(...)
  //   globalThis.__WA_MEDIA_STORE__.deleteMedia(...)
  globalThis.__WA_MEDIA_STORE__ = {
    putMedia,
    getMedia,
    deleteMedia,
    MAX_MEDIA_BYTES,
  };
})();

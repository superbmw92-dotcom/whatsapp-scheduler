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

  // IDB connection caching: openDb() returns a cached connection on
  // success, but the browser closes the IDB connection when the page
  // navigates or unloads (SPA chat switches included). Subsequent
  // operations on a closed connection throw InvalidStateError.
  //
  // Strategy:
  //  - Cache the connection promise (_dbPromise) per normal usage.
  //  - On any operation error with InvalidStateError, evict the cache
  //    and retry once. This makes the cache "best-effort" but fast.
  //  - Also listen to pagehide to proactively evict (so the next call
  //    doesn't even need to recover).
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
      req.onsuccess = () => {
        const db = req.result;
        // Evict the cache when the DB is closed for any reason — a
        // subsequent call will reopen.
        db.onclose = () => {
          if (_dbPromise && _dbPromise._db === db) _dbPromise = null;
        };
        // Wrap in an object so the onclose handler above can detect
        // "this promise is the active one" without a separate variable.
        resolve(db);
      };
      req.onerror = () => {
        _dbPromise = null;
        reject(req.error || new Error('idb open failed'));
      };
      req.onblocked = () => {
        _dbPromise = null;
        reject(new Error('idb open blocked by another tab'));
      };
    });
    return _dbPromise;
  }
  // Evict on pagehide so the next call after a SPA navigation doesn't
  // have to recover from a closed connection.
  globalThis.addEventListener?.('pagehide', () => { _dbPromise = null; });
  globalThis.addEventListener?.('visibilitychange', () => {
    if (document.visibilityState === 'hidden') _dbPromise = null;
  });

  function tx(mode) {
    return openDb().then((db) => db.transaction(STORE, mode).objectStore(STORE));
  }

  // Run an IDB operation with one-shot retry on InvalidStateError
  // (the closed-connection case). The retry reopens the DB and runs
  // the operation again. Most calls succeed on first try.
  async function withRetry(fn) {
    try {
      return await fn();
    } catch (e) {
      const name = e?.name || '';
      if (name !== 'InvalidStateError' && name !== 'TransactionInactiveError') throw e;
      _dbPromise = null; // force reopen on retry
      return await fn();
    }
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
    return withRetry(async () => {
      const store = await tx('readwrite');
      return new Promise((resolve, reject) => {
        const r = store.put({ id, blob, mime: mime || '', name: name || '', sizeBytes });
        r.onsuccess = () => resolve();
        r.onerror = () => reject(r.error);
      });
    });
  }

  async function getMedia(id) {
    return withRetry(async () => {
      const store = await tx('readonly');
      return new Promise((resolve, reject) => {
        const r = store.get(id);
        r.onsuccess = () => resolve(r.result || null);
        r.onerror = () => reject(r.error);
      });
    });
  }

  async function deleteMedia(id) {
    return withRetry(async () => {
      const store = await tx('readwrite');
      return new Promise((resolve, reject) => {
        const r = store.delete(id);
        r.onsuccess = () => resolve();
        r.onerror = () => reject(r.error);
      });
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

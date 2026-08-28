// Probe: can we store image blobs in an extension-owned IndexedDB and read
// them back byte-identical? (Q2 option B feasibility test.)
// Uses fake-indexeddb (same IDB spec semantics as Chrome).
import 'fake-indexeddb/auto';

const DB = 'wa-sched-media';

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains('media')) {
        req.result.createObjectStore('media', { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

const idbPut = (db, store, val) => new Promise((res, rej) => {
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).put(val);
  tx.oncomplete = () => res();
  tx.onerror = () => rej(tx.error);
});
const idbGet = (db, store, key) => new Promise((res, rej) => {
  const tx = db.transaction(store, 'readonly');
  const r = tx.objectStore(store).get(key);
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});

// Build a pseudo-image blob (1.5 MB of pseudo-random bytes).
const size = 1_500_000;
const bytes = new Uint8Array(size);
for (let i = 0; i < size; i++) bytes[i] = (i * 31 + 7) & 0xff;
const blob = new Blob([bytes], { type: 'image/jpeg' });
console.log('original blob:', blob.size, 'bytes');

const db = await openDb();

// Store as blob directly (Chrome/Edge IDB supports Blob values natively).
const t0 = Date.now();
await idbPut(db, 'media', { id: 'img-1', blob, type: 'image/jpeg', name: 'test.jpg', createdAt: Date.now() });
console.log('put took', Date.now() - t0, 'ms');

const t1 = Date.now();
const rec = await idbGet(db, 'media', 'img-1');
console.log('get took', Date.now() - t1, 'ms');
console.log('read back:', rec.blob.size, 'bytes, type', rec.type, 'name', rec.name);

// Byte-identical?
const back = new Uint8Array(await rec.blob.arrayBuffer());
let same = back.length === bytes.length;
if (same) for (let i = 0; i < back.length; i++) { if (back[i] !== bytes[i]) { same = false; break; } }
console.log('byte-identical:', same);

db.close();
console.log(same ? 'PROBE PASS: IndexedDB blob storage works' : 'PROBE FAIL');

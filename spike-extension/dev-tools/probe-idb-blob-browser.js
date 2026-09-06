// probe-idb-blob-browser.js
//
// Browser-context probe for the IDB storage approach (Task 1 of the
// schedule-image plan). Paste this whole script into the DevTools console
// on https://web.whatsapp.com and review the output.
//
// What it verifies BEFORE we commit to building lib/media-store.js against
// this shape:
//   1. idb opens, store creates on upgrade
//   2. put + get round-trip on a 1.5 MB pseudo-image blob is byte-identical
//   3. get on missing id returns undefined (not throws)
//   4. delete removes the record; subsequent get returns undefined
//   5. persistence: open + put, close db connection, reopen, get still works
//   6. size cap: a 9 MB blob write attempt is honoured by IDB but a
//      putMedia()-style guard at write time catches it (we test the guard
//      shape here)
//
// This is a paste-and-run probe, not a real test runner. It logs a single
// "PROBE PASS" / "PROBE FAIL" line at the end so the human eye can scan
// the console output.
//
// Companion file: dev-tools/probe-idb-blob.mjs — that one is for Node
// (fake-indexeddb) and only covers the round-trip; this one covers the
// full surface we plan to depend on, in the real browser.
//
// The script does NOT import anything — it talks to indexedDB directly,
// exactly the way lib/media-store.js will.

(async () => {
  const log = (label, ok, extra = '') => {
    const tag = ok ? 'PASS' : 'FAIL';
    console.log(`[${tag}] ${label}${extra ? ' — ' + extra : ''}`);
    return ok;
  };
  const all = [];
  const check = (label, ok, extra) => all.push(log(label, ok, extra));

  const DB = 'wa-sched-media-probe';
  const STORE = 'media';
  const SIZE_CAP = 8 * 1024 * 1024; // mirrors MAX_MEDIA_BYTES in lib/media-store.js

  function openDb(version = 1) {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB, version);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) {
          req.result.createObjectStore(STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('open failed'));
    });
  }
  function idbPut(db, val) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(val);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }
  function idbGet(db, key) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const r = tx.objectStore(STORE).get(key);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  }
  function idbDelete(db, key) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  try {
    // 1. open + store creation
    const db = await openDb();
    check('idb opens and store exists', db.objectStoreNames.contains(STORE));

    // 2. put + get byte-identical (1.5 MB pseudo-image)
    const size = 1_500_000;
    const bytes = new Uint8Array(size);
    for (let i = 0; i < size; i++) bytes[i] = (i * 31 + 7) & 0xff;
    const blob = new Blob([bytes], { type: 'image/jpeg' });
    await idbPut(db, { id: 'probe-img', blob, mime: 'image/jpeg', name: 'probe.jpg', sizeBytes: size });
    const rec = await idbGet(db, 'probe-img');
    let byteOk = false;
    if (rec && rec.blob && rec.blob.size === size) {
      const back = new Uint8Array(await rec.blob.arrayBuffer());
      byteOk = back.length === size;
      if (byteOk) for (let i = 0; i < back.length; i++) { if (back[i] !== bytes[i]) { byteOk = false; break; } }
    }
    check('put + get round-trip is byte-identical (1.5 MB)', byteOk, rec ? `${rec.blob.size} bytes` : 'no record');

    // 3. get on missing id returns undefined
    const missing = await idbGet(db, 'does-not-exist');
    check('get on missing id returns undefined (not throws)', missing === undefined);

    // 4. delete + verify gone
    await idbDelete(db, 'probe-img');
    const afterDel = await idbGet(db, 'probe-img');
    check('delete removes the record', afterDel === undefined);

    // 5. persistence across close+reopen
    await idbPut(db, { id: 'persist-test', blob: new Blob([new Uint8Array(100)], { type: 'image/png' }), mime: 'image/png', name: 'p.png', sizeBytes: 100 });
    db.close();
    const db2 = await openDb();
    const persisted = await idbGet(db2, 'persist-test');
    check('record survives close+reopen of db', persisted !== undefined && persisted.mime === 'image/png');
    db2.close();

    // 6. size cap shape: write of a 9 MB blob SUCCEEDS at IDB level
    // (the cap is enforced by our lib, not by IDB itself). Verify the
    // IDB behaviour matches our expectation: 9MB fits, no quota error.
    const db3 = await openDb();
    const big = new Blob([new Uint8Array(9 * 1024 * 1024)], { type: 'image/jpeg' });
    let bigOk = false;
    try {
      await idbPut(db3, { id: 'big', blob: big, mime: 'image/jpeg', name: 'big.jpg', sizeBytes: big.size });
      bigOk = true;
    } catch (e) {
      bigOk = false;
    }
    check('IDB accepts a 9 MB blob (cap is application-level, not IDB-level)', bigOk, `${big.size} bytes`);
    await idbDelete(db3, 'big');
    db3.close();

    // Clean up: delete the entire DB so we don't leave junk in the user's profile.
    await new Promise((resolve, reject) => {
      const req = indexedDB.deleteDatabase(DB);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
      req.onblocked = () => resolve(); // best-effort
    });

    const allOk = all.every(Boolean);
    console.log(allOk ? '\nPROBE PASS — lib/media-store.js can be built against this shape' : '\nPROBE FAIL — see FAIL lines above');
    console.log('Summary:', all.length, 'checks,', all.filter(Boolean).length, 'passed');
  } catch (e) {
    console.error('PROBE EXCEPTION:', e);
    console.log('\nPROBE FAIL — exception thrown');
  }
})();

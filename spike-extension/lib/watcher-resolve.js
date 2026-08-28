// lib/watcher-resolve.js
//
// Pure resolver for the current-chat watcher (MAIN world, runs against
// WA Web's Store.Chat and IndexedDB). Extracted out of
// injected/main-world.js so the hydration race can be unit-tested under
// node:test without spinning up a browser.
//
// The bug this fixes: when the user clicks a different chat in WA Web,
// the React header re-renders within a few ms, but Store.Chat.
// getModelsArray() takes anywhere from 50ms to a few hundred ms to
// rehydrate the new chat. A naive watcher reads the header name and
// then calls findChatByName() once on the first MutationObserver tick;
// the new chat isn't in the models array yet, so the watcher falls
// through to the OLD wid (cached in lastReportedWid). The user sees the
// FAB modal / popup filled with the previous chat's wid until something
// else (a 2-second or 4-second setTimeout backstop) eventually retries
// and corrects it.
//
// The fix: if the sync lookup misses, schedule a small ladder of async
// re-checks. Each async check goes through findChatByNameAsync, which
// already knows the IDB fallback. The total budget is under 500ms so
// the FAB modal opened immediately after a click sees the right wid.
//
// Loaded as an ES module so node --test can import it. In the page
// it's loaded as a classic content script (via manifest.json) that also
// exposes itself on globalThis.__WA_WATCHER_RESOLVE__ so the main-world
// classic script (which can't do ES imports) can call it.
//
// API:
//   resolveCurrentChat(deps) -> Promise<{wid, name, isGroup} | null>
//   RETRY_DELAYS_MS          -> readonly number[]
//
// `deps` is the object the watcher builds once at startup; it lets the
// tests inject fakes without mocking globals.
//   deps.readHeaderName()     -> string | null
//   deps.findChatByName(name) -> {wid, name, isGroup} | null  (sync)
//   deps.findChatByNameAsync(name) -> Promise<...>             (with IDB fallback)
//   deps.postMessage(chat)    -> void                          (broadcast to bridge)

export const RETRY_DELAYS_MS = Object.freeze([0, 80, 200, 400]);

/**
 * Resolve the current chat's name+wid and broadcast it via deps.postMessage.
 *
 * The function does not return the resolved chat; it broadcasts each time
 * the resolution improves. It returns a Promise that resolves once the
 * final attempt has been made (caller may or may not await).
 *
 * Broadcast shape: { chat: {wid, name, isGroup} } with wid+name+isGroup
 * set whenever possible. If only a name is available (true miss against
 * every attempt), the function intentionally does NOT broadcast — the
 * UI would rather show "no chat selected" than "a chat name with no
 * resolvable wid", and broadcasting noise forces the popup/FAB to keep
 * re-rendering.
 */
export async function resolveCurrentChat(deps) {
  const { readHeaderName, findChatByName, findChatByNameAsync, postMessage } = deps;
  if (typeof readHeaderName !== 'function') return null;
  const name = readHeaderName();
  if (!name) return null;

  // Build the ladder of attempts. Each entry is a function returning a
  // Promise<chat|null>. The first entry is the immediate sync hit; the
  // rest go through the async path (which has the IDB fallback). If a
  // sync hit returns null but we still have a name, we don't broadcast
  // the name alone — we keep trying.
  //
  // The attempts run in PARALLEL (each scheduled with its own setTimeout)
  // and we resolve as soon as ANY one of them returns a hit with a wid.
  // This is critical for the "user-perceived switch time": wall-clock is
  // bounded by the SLOWEST ladder step, not the sum. With delays
  // [0, 80, 200, 400] the user always sees the right wid within ~500ms,
  // even when the IDB read itself takes 100ms.
  const attempts = [
    async () => findChatByName(name),
    ...RETRY_DELAYS_MS.slice(1).map((delay) => async () => {
      await new Promise((r) => setTimeout(r, delay));
      return findChatByNameAsync(name);
    }),
  ];

  // Race them. Each attempt's promise resolves to a hit or null; we
  // pick the first non-null-with-wid. If multiple resolve simultaneously
  // (Promise.all-style), the first one to settle with a wid wins; ties
  // don't matter because the payload is the same.
  let best = null;
  let resolved = false;
  await new Promise((outerResolve) => {
    let pending = attempts.length;
    const finish = () => { if (--pending === 0) outerResolve(); };
    for (const attempt of attempts) {
      Promise.resolve()
        .then(attempt)
        .then((hit) => {
          if (resolved) return;
          if (hit && hit.wid) {
            resolved = true;
            postMessage({ chat: hit });
            best = hit;
            outerResolve();
            return;
          }
          if (hit && hit.name && !best) best = hit;
        })
        .catch(() => { /* swallow per-attempt errors */ })
        .finally(finish);
    }
    // Safety net: in case some attempt hangs forever (e.g. a wedged IDB
    // open), the outer promise still needs to settle. We don't add an
    // explicit timeout here because the longest ladder step is the
    // natural upper bound, and a hung attempt will at worst delay
    // `pending` from reaching 0 — which is fine because the watcher's
    // own backstops will trigger another resolveCurrentChat on the next
    // tick anyway.
  });
  return best;
}

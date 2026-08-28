// lib/popup-autofill.js
//
// Pure decision function for the popup's "auto-fill the Chat ID input
// from the current chat" behaviour. See tests/popup.autofill.test.js
// for the rule spec.
//
// Why a pure function: the popup has many entry points that can change
// `currentChat` (initial open, SW broadcast, fresh probe, edit-mode).
// Centralising the decision means we never accidentally clobber a
// user's intentional input - the "userTouched" guard is checked
// here, in one place, where every caller goes through it.
//
// Return shape:
//   { action: 'fill', wid: string }  → caller should set input.value
//   { action: 'leave' }              → caller should not touch input
//   { action: 'leave', wid: undefined } → ditto (no wid in the return)

export function decideChatIdAutoFill({ currentChat, inputValue, userTouched }) {
  // No resolved chat → nothing to fill. Don't touch the input.
  if (!currentChat || !currentChat.wid) {
    return { action: 'leave' };
  }
  // Safety: if the user has typed into the Chat ID field, or it
  // already has a value (e.g. edit-mode pre-populated it), never
  // overwrite. This is the only thing standing between the user and
  // "my carefully-chosen chat was clobbered when I clicked a recent
  // chat in the picker".
  if (userTouched || (inputValue && inputValue.length > 0)) {
    return { action: 'leave' };
  }
  // No-op: input already shows the same wid. Skip the assignment to
  // avoid moving the caret / firing spurious input events.
  if (inputValue === currentChat.wid) {
    return { action: 'leave' };
  }
  return { action: 'fill', wid: currentChat.wid };
}

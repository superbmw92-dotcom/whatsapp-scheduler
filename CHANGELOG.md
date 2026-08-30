# Changelog

All notable changes to WA Scheduler are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.6.4] - 2026-08-30

> **Note**: this release bundles two bug fixes. v0.6.3 was prepared
> but never published; its pending-jobs-list freeze fix is folded in
> here so the published history reflects actual code state.

### Fixed

- **In-page modal + popup: current chat no longer drifts to sidebar
  rows** *(new in v0.6.4)*. When the user switched chats inside
  WhatsApp Web, the "Now scheduling for" header and Chat ID input
  sometimes lagged on a chat name from the **side panel** (e.g.
  showing `KSL B22-06 29-30 AUG 2026` while the user had
  `RYS 11A-11-01 30-31 AUG 2026` open), and drifted every time the
  sidebar re-rendered. Root cause: the watcher's `readHeaderName()`
  fell through to `document.querySelectorAll('[title]')` after the
  `data-testid`/`data-tab` selectors missed in the latest WA Web
  build; that wide scan latched onto the longest `[title]` in the
  sidebar. The header reader is now anchored on `#main` (the main
  conversation pane), and returns `null` instead of falling through
  to a wider scan when the active header can't be read — so we
  broadcast "no chat selected" rather than the wrong chat.

- **Modal pending-jobs list no longer freezes on chat switch**
  *(carried from v0.6.3)*. When the user clicked a different chat
  inside WhatsApp Web while the modal was open, the "Now scheduling
  for" header and the Chat ID input updated correctly, but the
  pending jobs list at the bottom kept showing the old chat's jobs.
  Root cause: `currentChat` was assigned once in `openModal()` and
  never refreshed, so the per-chat filter (`jobsForView`) ran
  against a stale `wid` forever. The modal now subscribes to the
  SW's `currentChat` broadcasts for the lifetime of the modal and
  re-filters the jobs list on each switch.

### Changed

- **Extracted `readHeaderName()` to `lib/read-header.js`** (ESM, unit
  tested) and `lib/read-header.classic.js` (classic-script mirror
  loaded before `injected/main-world.js`). 6 new tests in
  `tests/header-read.test.js` cover the regression: the function
  never reads outside `#main`, never returns sidebar titles, and
  returns `null` instead of a guess when the active header is
  unreadable. Verified end-to-end with `dev-tools/verify-header-
  real-data.js`, which reconstructs the DOM visible in the user's
  bug screenshot and confirms the old chain returns a sidebar name
  while the new one returns the correct chat.

- **Manifest version bumped to 0.6.4** in `manifest.json`,
  `injected/main-world.js`, and `README.md` (AGENTS.md hard rule:
  reload silently breaks if the two source-of-truth versions drift).

## [0.6.3] - 2026-08-29

### Fixed

- **In-page modal: pending-jobs list no longer freezes on the chat the modal
  opened with.** When the user clicked a different chat inside WhatsApp Web
  while the modal was open, the "Now scheduling for" header and the Chat ID
  input updated correctly, but the pending jobs list at the bottom kept
  showing the old chat's jobs. Root cause: `currentChat` was assigned once
  in `openModal()` and never refreshed, so the per-chat filter
  (`jobsForView`) ran against a stale `wid` forever. The modal now
  subscribes to the SW's `currentChat` broadcasts for the lifetime of the
  modal and re-filters the jobs list on each switch.

- **Same broadcast also refreshes the top header and Chat ID input**, so
  the modal behaves consistently with the toolbar popup (which already
  re-rendered on every `currentChat` broadcast).

### Changed

- **Refactored `currentChat` writes through a single setter
  (`applyCurrentChat`)** in `floating-button.js`. All three fallback-chain
  steps in `openModal()` and the new broadcast listener now funnel
  through this setter, which is the one place that calls `refreshJobs()`
  after a state change. This eliminates the original failure mode ("write
  the variable, forget to re-render") at the source rather than relying on
  each caller to remember.

- **`renderCurrent()` added** to the modal, mirroring `popup.js`'s
  renderCurrent with the same autofill guard (no-op if user has touched
  the Chat ID input, no-op if no wid, no-op if value unchanged).

### Security / hardening

- **Modal listener lifecycle balanced**: `openModal()` registers the
  `chrome.runtime.onMessage` listener and `closeModal()` removes it
  symmetrically. Without this pairing, opening and closing the modal
  repeatedly leaked listeners and a stray broadcast after close could
  fire against a stale handler.

### Tests

- **+12 tests**, total now **65 / 65 passing**:
  - `tests/pending-filter.test.js` (new, 6 tests): wid-presence filter,
    empty jobs, missing/empty wid, no-match wid, no-mutation property.
  - `tests/wiring.test.js` (new, 6 tests): ESM/classic mirror sync for
    `applyPendingChatFilter`, `openModal` registers a `currentChat`
    listener, `closeModal` removes it, every `currentChat` write funnels
    through `applyCurrentChat` (direct writes outside the setter are
    rejected), manifest content_scripts loads the classic mirror before
    `floating-button.js`.
- All four wiring invariants were dual-verified RED→GREEN by injecting
  the corresponding bug (delete `addListener`, delete `removeListener`,
  bypass the funnel, swap `===` to `!==` in the classic mirror) and
  confirming the test fails — see commit message for the verification log.

## [0.6.2] - 2026-08-28

Initial published version on
[GitHub](https://github.com/superbmw92-dotcom/whatsapp-scheduler).
Earlier versions (0.1.0 → 0.6.1) were pre-release development and are not
listed here.

[Unreleased]: https://github.com/superbmw92-dotcom/whatsapp-scheduler/compare/v0.6.3...HEAD
[0.6.3]: https://github.com/superbmw92-dotcom/whatsapp-scheduler/compare/v0.6.2...v0.6.3
[0.6.2]: https://github.com/superbmw92-dotcom/whatsapp-scheduler/releases/tag/v0.6.2

# WA Scheduler

A single-user Microsoft Edge (MV3) extension that schedules WhatsApp messages
to be sent later — directly inside your real, logged-in WhatsApp Web session.
Built as a personal automation tool in the style of Blueticks: no servers,
no bulk sending, no second phone number.

**Current version: 0.6.4**

See [CHANGELOG.md](CHANGELOG.md) for what changed in this release.

---

## Features

- ⏰ **Schedule messages** — pick any future date + time; the message sends
  automatically while a WhatsApp Web tab is open.
- 📅 **Datetime picker** — click the Send-at field to open a calendar +
  Android-style two-step clock dial (hours → 5-minute slots). Scroll-wheel
  fine-tuning: hover the HH/MM readout or any dial slot and scroll for
  ±1 min precision. Past dates/times are greyed out (a not-yet-finished
  hour stays selectable, with minutes clamped to the next valid slot).
- 🖱️ **Two UI surfaces** — the toolbar popup, and a floating calendar
  button inside WhatsApp Web (above the mic icon) that opens the same
  scheduler as an in-page modal.
- 💬 **Auto-fill chat ID** — both the popup and the in-page modal detect
  the currently open chat and fill its JID (`…@g.us` for groups,
  `…@c.us` for contacts) directly into the Chat ID input. Detection
  falls back to WhatsApp Web's local IndexedDB when the in-memory store
  hasn't hydrated, so it works even right after a fresh page load.
  A safety guard prevents auto-fill from overwriting a value the user
  has manually typed.
- 🩺 **Health indicator** — the floating button is green (all WhatsApp
  modules OK), yellow (degraded, still sendable), or red (cannot send —
  usually fixed by refreshing the WhatsApp Web tab).
- ✏️ **Edit pending jobs** — every pending job has an Edit button: the
  form fills with the job's message and time (chat ID locked), change
  what you need, hit Update. The jitter offset is re-rolled for the new
  time. Sent/missed/failed jobs are history and cannot be edited.
- 🗂️ **Per-chat job filtering** — the in-page modal only shows jobs for
  the chat you're in (with a "+N for other chats" hint); the popup shows
  everything with a filter dropdown (All chats / per-chat counts).
- 🔔 **Failure notifications** — Windows toast when a message is missed
  or fails.
- 🔁 **One retry** — if WhatsApp Web isn't open at send time, the job is
  retried once, 5 minutes later, before being marked `missed`.
- 🎲 **Anti-fingerprint jitter** — each message fires at a random 0–20 s
  offset past its scheduled time, so send patterns look human.

## Install (developer mode)

1. Open Edge → `edge://extensions`
2. Enable **Developer mode** (left sidebar)
3. Click **Load unpacked** → select this folder (`spike-extension/`)
4. Open <https://web.whatsapp.com> in a **regular tab** (not the installed
   PWA app window — extensions cannot inject into PWA windows) and log in

## Usage

### Toolbar popup

1. Click the WA Scheduler icon in the Edge toolbar
2. Fill **Chat ID** (auto-detected from your current WhatsApp chat, picked
   from the recent-chats list, or pasted manually)
3. Type the message
4. Set the time — click the field for the picker, or type
   `MM/DD/YYYY hh:mm AM/PM`
5. **Schedule** (timed) or **Send now** (immediate)

### Floating button (inside WhatsApp Web)

1. Open any chat — a green calendar button appears above the mic icon
2. Click it → the full scheduler opens as an in-page modal
3. The current chat's name + ID are auto-filled
4. Schedule exactly like the popup

### Managing jobs

Both surfaces list jobs with status badges:
`pending → sent | missed | failed | cancelled`. Pending jobs can be
**edited** (message + time; the chat ID is fixed), cancelled, or deleted;
completed jobs can be deleted.

**Filtering**: the in-page modal shows only the current chat's jobs (other
chats' jobs are counted in a footer line); the popup has a "Show:" dropdown
to filter by chat or see all.

## Persistence & reliability

| Scenario | Outcome |
|---|---|
| Edge restarts | Jobs persist (`chrome.storage.local`); the alarm re-registers on startup |
| WhatsApp Web tab closed at send time | Toast + one retry 5 min later; then `missed` |
| WhatsApp Web tab open but script missing | Automatic re-injection, then resend |
| Extension reloaded (Reload button on `edge://extensions`) | Jobs persist; F5 the WhatsApp Web tab to re-inject content scripts |
| Extension uninstalled (Remove + Load unpacked) | **Jobs are lost** — the browser reallocates a fresh extension id and wipes the storage namespace. There is no recovery. Only do this when you change `permissions`, `host_permissions`, or add a new `content_scripts` entry (changes that only fire on `chrome.runtime.onInstalled`). |

## When WhatsApp Web updates (breakage playbook)

WhatsApp Web ships new webpack builds every few weeks; internal module
names can change. The extension degrades gracefully:

1. **Floating button turns red/yellow** — hover it for the reason
2. Refresh the WhatsApp Web tab (fixes most issues)
3. Still broken? Open DevTools console on WhatsApp Web and run
   `window.__WA__.health()` — it reports which internal API broke
   (IndexedDB stores, Store.Chat, header selectors). Module-name
   candidates live in `injected/main-world.js` (`safeRequireFirst`
   lists) — add the new name there

## Project layout

```
.
├── README.md                  This file
├── docs/
│   └── INSTALL.md             Friend-facing install guide (non-dev)
├── dev-tools/                 Dev scripts (icon generator, IDB probes)
└── spike-extension/
├── manifest.json              MV3 manifest (v0.6.4)
├── background.js              Service worker: alarms, job state machine,
│                              notifications, re-injection, health relay
├── content-bridge.js          Isolated-world bridge (chrome.runtime ↔ page)
├── floating-button.js         In-page FAB + modal UI (WhatsApp Web)
├── picker.js                  Shared datetime picker (calendar + clock dial)
├── popup.html / popup.js      Toolbar popup UI
├── injected/main-world.js     MAIN-world: WhatsApp module digging, send,
│                              current-chat watcher, IndexedDB fallback
├── lib/
│   ├── datetime.js            Pure date math (classic script, global WADate)
│   ├── schedule.js            Jitter math (ESM, used by the SW + tests)
│   ├── watcher-resolve.js     Current-chat resolver (ESM, parallel retry
│   │                          ladder with IDB fallback; tested)
│   ├── watcher-resolve.classic.js  Classic-script mirror of the above
│   │                              (MAIN-world content scripts can't import)
│   ├── popup-refresh.js       Pure merger for popup's cache-vs-fresh chat
│   │                          reports (tested)
│   └── popup-autofill.js      Pure decision function for auto-filling
│                              the popup's Chat ID input (tested)
├── tests/
│   ├── datetime.test.js       23 tests: calendar grid, 12/24h, parse/format
│   ├── schedule.test.js       5 tests: jitter window properties
│   ├── background.wiring.test.js  6 tests: SW job lifecycle w/ mocked chrome
│   ├── watcher.resolve.test.js    6 tests: hydration race, parallel retry
│   ├── popup.refresh.test.js  6 tests: cache vs fresh merge rules
│   ├── popup.autofill.test.js 7 tests: userTouched guard, edit-mode lock-out
│   ├── pending-filter.test.js  6 tests: per-chat wid filter for modal jobs list
│   ├── wiring.test.js         6 tests: addListener/removeListener pairing,
│                              currentChat funnel invariant, classic-mirror sync
│   └── header-read.test.js    6 tests: anchored on #main, sidebar isolation
└── icon{16,48,128}.png
```

## Running tests

```bash
cd spike-extension
node --test tests/datetime.test.js tests/schedule.test.js tests/background.wiring.test.js tests/watcher.resolve.test.js tests/popup.refresh.test.js tests/popup.autofill.test.js tests/pending-filter.test.js tests/wiring.test.js tests/header-read.test.js
```

71 tests, zero npm dependencies. Run after touching scheduling logic, the service worker, the
picker's date math, the current-chat watcher, or the popup's auto-fill
behavior.

## Architecture notes

- **Three-layer injection**: service worker (scheduling/persistence) ↔
  content-bridge (isolated world, postMessage relay) ↔ main-world script
  (`world: "MAIN"`, touches WhatsApp's internal modules). MV3 content
  scripts are isolated by default and cannot see `window.require`.
- **Send path**: `window.require('WAWebSendMsgChatAction')` →
  `Store.SendMessage.addAndSendMsgToChat(chat, message)` — the same
  function WhatsApp Web's own UI calls, so messages are indistinguishable
  from hand-sent ones. No DOM typing simulation.
- **Chat-ID detection chain**: header DOM text → in-memory `Store.Chat`
  lookup → IndexedDB `model-storage` (`group-metadata` + `contact`
  stores). The IDB layer is what makes detection reliable before WhatsApp
  hydrates its stores.
- **Hydration race**: when the user switches chats in WhatsApp Web, the
  React header re-renders within a few ms but `Store.Chat` may take
  50-200 ms to populate the new chat. A naive watcher reads the new
  name and returns the previous chat's cached wid. The fix lives in
  `lib/watcher-resolve.js`: a parallel retry ladder
  `[0, 80, 200, 400] ms` racing `findChatByName` (sync) and
  `findChatByNameAsync` (with IDB fallback). The first attempt that
  returns a wid wins. User-perceived switch time stays under 500 ms.
- **Module renames**: every `window.require` goes through
  `safeRequireFirst([candidates])`, so a WhatsApp rename degrades to the
  next known name instead of breaking the extension outright.

## Risk statement

This is an unofficial automation and technically violates WhatsApp's Terms
of Service. Risk is minimised — but never zero — by design choices:
single user, low volume, real browser session, WhatsApp's own send API,
randomised send timing, no bulk features, no cold-contacting. Do not use
this for spam; that is what gets accounts banned.

## Not in scope (by design)

Multi-user/tenancy, recurring schedules, templates, bulk sending,
timezone-aware recipients, offline (server-side) sending.

## Sharing with friends

Grab the release ZIP from the Releases page and follow
**[docs/INSTALL.md](docs/INSTALL.md)**. The guide assumes zero developer
background — it walks through Load unpacked step by step. The friend ends
up with their own isolated extension instance; jobs are per-browser-profile
via `chrome.storage.local`, so your data is not visible to them and theirs
is not visible to you.

Latest release: **[v0.6.4](../../releases)** — download
`whatsapp-scheduler-v0.6.4.zip`, unzip, then open `edge://extensions`,
enable Developer mode, "Load unpacked", and pick the inner
`spike-extension/` folder.

> The ZIP is a **source** bundle, not a packaged extension — there is no
> `.crx`/signed build. Cloning the repo works equally well if you'd rather
> read the source first.

Developers regenerating a ZIP locally can still run
`python scripts/build-friend-zip.py` (it strips `.git/`, `.hermes/`,
`_mps_tmp/`, `node_modules/`, and `IDEA.md`), but for a released version
prefer the asset attached to that version's release — it is built from the
tag, so its contents match the tagged commit exactly.

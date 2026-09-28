## Hard invariants

### main is protected by convention, not by GitHub (critical)
The repo is **private on a free plan**, so GitHub branch protection and
rulesets are unavailable — both endpoints return 403/404 requiring Pro. This
means `main` can be force-pushed or deleted, and nothing stops it.

**Therefore: never `git push --force` (or `--force-with-lease`) to `main`,
and never delete `main`.** If a force push to `main` ever looks necessary,
stop and ask the user first — that is the only guard that exists.

Release workflow is: work in a feature branch, open a PR, and only merge
into `main` when the work is verified working. `main` is the known-good
v0.6.4 text-only baseline; the send-image work lives on
`new-feature-schedule-send-image` (draft PR #1).

If the repo is ever made public, or the account upgraded to Pro, turn on real
branch protection and this section can be replaced by it.

### VERSION RULE (critical)
On **any** change to the extension, bump `VERSION` in **BOTH** files in lockstep:
- `spike-extension/injected/main-world.js` (`const VERSION = '...'`)
- `spike-extension/manifest.json` (`"version"`)

User contract: "有任何的改进都要更新版本号". **Bumping only one = silent Reload failure** — Edge reloads only one layer and the extension breaks invisibly. Verify both before every commit.

## Install / load quirks

- Load unpacked: pick `spike-extension/` (the dir containing `manifest.json`), not the repo root.
- Edge validation will **fail** if the parent dir contains `_`-prefixed subfolders (e.g. `_mps_tmp/`). Rename, move, or load from inside a clean subdir.

## Working style in this repo

- Verification-first: prove a mechanism works with a minimal test before adding UI.
- If proposing a feature, check the v0.7.0 post-mortem first — repeating that mistake is the documented failure mode.
  > Note (2026-09-06): this post-mortem does not exist as a standalone file.
  > The failure mode (photo-send attempt via the WA Web media pipeline,
  > 4 hours of debugging across 14 incremental fixes, rolled back to v0.6.4)
  > is captured in the `chrome-extension-whatsapp-web-internals` skill
  > under "Don't ship media sending through WhatsApp Web's internal
  > pipeline — the value/risk ratio is wrong for a personal-use extension".
  > Read that section before proposing any feature that touches the WA Web
  > media modules (`WAWebMediaOpaqueData`, `WAWebPrepRawMedia`,
  > `WAWebMediaStorage`, `WAWebMmsMediaTypes`, `WAWebMediaMmsV4Upload`,
  > `WAWebMediaDataUtils`, `WAWebMediaInMemoryBlobCache`).
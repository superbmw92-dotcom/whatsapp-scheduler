## Hard invariants

### VERSION RULE (critical)
On **any** change to the extension, bump `VERSION` in **BOTH** files in lockstep:
- `spike-extension/main-world.js`
- `spike-extension/manifest.json`

User contract: "有任何的改进都要更新版本号". **Bumping only one = silent Reload failure** — Edge reloads only one layer and the extension breaks invisibly. Verify both before every commit.

## Install / load quirks

- Load unpacked: pick `spike-extension/` (the dir containing `manifest.json`), not the repo root.
- Edge validation will **fail** if the parent dir contains `_`-prefixed subfolders (e.g. `_mps_tmp/`). Rename, move, or load from inside a clean subdir.

## Working style in this repo

- Verification-first: prove a mechanism works with a minimal test before adding UI.
- If proposing a feature, check the v0.7.0 post-mortem first — repeating that mistake is the documented failure mode.
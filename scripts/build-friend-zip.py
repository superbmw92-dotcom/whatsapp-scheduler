"""
build-friend-zip.py — build a sharable ZIP of the WA Scheduler extension
for sending to friends. Strips everything that shouldn't leave the
machine: .git/, .hermes/, _mps_tmp/, node_modules/, IDEA.md.

Usage (from repo root):
    python scripts/build-friend-zip.py [output-zip-path]

Default output: ../whatsapp-scheduler-<version>.zip (sibling of repo).

The friend unzips, opens edge://extensions, enables Developer mode,
clicks "Load unpacked", and selects the inner spike-extension/ folder.
Full walkthrough: docs/INSTALL.md.
"""

import os
import re
import sys
import zipfile

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), os.pardir))

INCLUDE_TOP = [
    "README.md",
    ".gitignore",
    "docs",
    "dev-tools",
    "scripts",
    "spike-extension",
]

EXCLUDE_DIR_NAMES = {
    ".git",
    ".hermes",
    "_mps_tmp",
    "node_modules",
    ".npm",
    "__pycache__",
}

EXCLUDE_FILE_NAMES = {
    "IDEA.md",
    ".DS_Store",
    "Thumbs.db",
    "desktop.ini",
    # dev-only: linkedom (tests/) and the npm manifest that introduced it.
    # Friends don't need either; tests stay runnable via `npm test` only
    # in the dev repo. See tests/header-read.test.js header for context.
    "package.json",
    "package-lock.json",
    # scratch / session leftovers; never part of the project.
    ".commit-msg-draft.txt",
}


def read_manifest_version():
    """Read version from spike-extension/manifest.json."""
    path = os.path.join(REPO_ROOT, "spike-extension", "manifest.json")
    with open(path, "r", encoding="utf-8") as f:
        text = f.read()
    m = re.search(r'"version"\s*:\s*"([^"]+)"', text)
    if not m:
        raise RuntimeError(f"could not find version in {path}")
    return m.group(1)


def collect_files():
    """Walk the repo, returning (absolute_path, archive_name) pairs."""
    out = []
    for top in INCLUDE_TOP:
        full = os.path.join(REPO_ROOT, top)
        if not os.path.exists(full):
            print(f"  warn: {top} not found, skipping", file=sys.stderr)
            continue
        if os.path.isfile(full):
            out.append((full, top))
            continue
        for dirpath, dirnames, filenames in os.walk(full):
            dirnames[:] = [d for d in dirnames if d not in EXCLUDE_DIR_NAMES]
            for fn in filenames:
                if fn in EXCLUDE_FILE_NAMES:
                    continue
                abs_path = os.path.join(dirpath, fn)
                rel = os.path.relpath(abs_path, REPO_ROOT).replace(os.sep, "/")
                out.append((abs_path, rel))
    return sorted(out, key=lambda x: x[1])


def build(output_path):
    version = read_manifest_version()
    files = collect_files()
    print(f"Version: {version}")
    print(f"Output:  {output_path}")
    print(f"Files:   {len(files)}")
    print("Building...")
    with zipfile.ZipFile(output_path, "w", zipfile.ZIP_DEFLATED) as z:
        for abs_path, rel in files:
            z.write(abs_path, rel)
    size_kb = os.path.getsize(output_path) / 1024
    print(f"Done. {size_kb:.1f} KB, {len(files)} entries.")
    print()
    print("Friend instructions: docs/INSTALL.md")


def main():
    if len(sys.argv) > 1:
        output = os.path.abspath(sys.argv[1])
    else:
        version = read_manifest_version()
        output = os.path.abspath(
            os.path.join(REPO_ROOT, os.pardir, f"whatsapp-scheduler-v{version}.zip")
        )
    build(output)


if __name__ == "__main__":
    main()

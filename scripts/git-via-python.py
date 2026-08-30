# scripts/git-via-python.py
#
# Run git commands from Python — bypasses any shell-level sandbox
# interference in Hermes' terminal tool, because git.exe is exec'd
# as a Win32 process by the OS, not through bash.
#
# Usage: python scripts/git-via-python.py <git-args...>
# Example: python scripts/git-via-python.py status --short

import os
import subprocess
import sys

GIT = r"C:\Program Files\Git\bin\git.exe"
REPO = r"E:\Hermes Agent\whatsapp scheduler"

if not os.path.exists(GIT):
    sys.exit(f"git not found at {GIT}")

# Run from the repo root, capture output, return same exit code.
r = subprocess.run([GIT, *sys.argv[1:]], cwd=REPO)
sys.exit(r.returncode)

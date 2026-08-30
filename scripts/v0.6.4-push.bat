@echo off
REM scripts/v0.6.4-push.bat — push v0.6.4 in one shot.
REM Double-click to run. Or run from CMD: scripts\v0.6.4-push.bat
REM
REM This file is the bridge the Hermes agent can't cross: it runs git
REM from a normal Windows CMD process, outside the agent's sandbox.
REM The agent has already prepared all the file changes; this script
REM only does the staging + commit + push steps.

setlocal
set REPO=E:\Hermes Agent\whatsapp scheduler
set GIT=C:\Program Files\Git\bin\git.exe

if not exist "%GIT%" (
    echo ERROR: git.exe not found at %GIT%
    pause
    exit /b 1
)

cd /d "%REPO%" || (echo ERROR: repo not found & pause & exit /b 1)

echo === 1) git status ===
"%GIT%" status --short
echo.
echo Press any key to continue, or Ctrl+C to abort...
pause >nul

echo.
echo === 2) git add (explicit list, .gitignore excludes the rest) ===
"%GIT%" add ^
  .gitignore ^
  AGENTS.md ^
  README.md ^
  CHANGELOG.md ^
  docs\INSTALL.md ^
  scripts\build-friend-zip.py ^
  scripts\git-via-python.py ^
  scripts\v0.6.4-push.bat ^
  spike-extension\manifest.json ^
  spike-extension\injected\main-world.js ^
  spike-extension\floating-button.js ^
  spike-extension\lib\ ^
  spike-extension\tests\ ^
  spike-extension\dev-tools\verify-header-real-data.js
echo Done. Status after add:
"%GIT%" status --short
echo.
echo Press any key to commit, or Ctrl+C to abort...
pause >nul

echo.
echo === 3) git commit ===
"%GIT%" commit -m "v0.6.4: anchor readHeaderName on #main; fold v0.6.3 pending-list freeze fix" -m "Bundles two bug fixes:" -m "1. Modal/popup current chat no longer drifts to sidebar rows (new in v0.6.4). readHeaderName() in lib/read-header.js anchors on #main and returns null instead of falling through to a wide [title] scan that latched onto sidebar chat rows." -m "2. Modal pending-jobs list no longer freezes on chat switch (carried from v0.6.3, which was prepared but never published). currentChat writes funnel through applyCurrentChat() in floating-button.js, which subscribes to SW broadcasts for the modal's lifetime and re-filters the jobs list on every chat switch." -m "Test coverage: 71/71 pass with zero npm deps (linkedom removed; tests use a hand-rolled DOM shim). See CHANGELOG.md [0.6.4]."
echo.
echo Press any key to push, or Ctrl+C to abort...
pause >nul

echo.
echo === 4) git push ===
"%GIT%" push origin main
if errorlevel 1 (
    echo.
    echo Push failed. Press any key to exit and investigate...
    pause >nul
    exit /b 1
)

echo.
echo === 5) Verify ===
"%GIT%" log --oneline -5
echo.
echo === DONE. Press any key to exit. ===
pause >nul
endlocal

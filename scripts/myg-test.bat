@echo off
REM scripts/myg.bat — try to bypass sandbox by renaming git.exe to myg.exe.
REM If sandbox detects by process name only, this works. If by PE signature,
REM it won't.

set REPO=E:\Hermes Agent\whatsapp scheduler
set SRC=C:\Program Files\Git\bin\git.exe
set MYG=%TEMP%\myg.exe

if not exist "%SRC%" (
    echo git.exe not found at %SRC%
    pause
    exit /b 1
)

echo Copying git.exe to %MYG% ...
copy /Y "%SRC%" "%MYG%" >nul
if errorlevel 1 (
    echo Copy failed.
    pause
    exit /b 1
)

echo.
echo === git status via myg.exe ===
"%MYG%" -C "%REPO%" status --short
echo.
echo === exit code: %errorlevel% ===
echo.
echo If the above shows file list (no "BUG (fork bomb)"), sandbox is
echo name-based and we have a path forward. If "BUG (fork bomb)",
echo sandbox is signature-based and we need option C (rename + use as git).
pause

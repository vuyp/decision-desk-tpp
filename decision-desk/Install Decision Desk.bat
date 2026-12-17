@echo off
setlocal DisableDelayedExpansion
title Install Decision Desk
if not exist "%~dp0install.ps1" (
    echo Unzip the whole download first. Open the extracted decision-desk folder and try again.
    pause
    exit /b 1
)
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" %*
set "INSTALL_RESULT=%ERRORLEVEL%"
if "%~1"=="" pause
exit /b %INSTALL_RESULT%

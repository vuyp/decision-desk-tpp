@echo off
setlocal DisableDelayedExpansion
title Install Decision Desk
if not exist "%~dp0install.ps1" (
    echo Unzip the whole download first. Open the extracted decision-desk folder and try again.
    if "%~1"=="" set /p "DISMISS=Press Enter to close..."
    exit /b 1
)
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" %*
set "INSTALL_RESULT=%ERRORLEVEL%"
if "%~1"=="" (
    echo.
    if "%INSTALL_RESULT%"=="0" (
        echo Done. You can start the game.
    ) else (
        echo The installer stopped. Check the message above.
    )
    set /p "DISMISS=Press Enter to close..."
)
exit /b %INSTALL_RESULT%

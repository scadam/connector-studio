@echo off
rem Opens the setup page of Connector Studio in your browser.
rem Nothing is installed or changed until you press a button there.
setlocal
title Connector Studio
cd /d "%~dp0studio" || exit /b 1

where node >nul 2>nul || goto :nonode
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>24||(a===24&&b>=15)?0:1)" || goto :nonode

node apps\setup\src\main.ts %*
if errorlevel 1 pause
exit /b

:nonode
echo.
echo   Connector Studio needs Node.js 24.15 or later.
echo.
where winget >nul 2>nul || goto :manual
choice /c YN /n /m "  Install it now? [Y/N] "
if errorlevel 2 exit /b 1
winget install --exact --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
echo.
echo   When that has finished, close this window and open Start-Studio again.
pause
exit /b

:manual
echo   Get it from https://nodejs.org, then open Start-Studio again.
pause
exit /b 1

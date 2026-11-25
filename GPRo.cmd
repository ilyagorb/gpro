@echo off
rem Build and start GPRo. The address is copied to the clipboard: paste it in your browser.
rem Keep this window open while you work; close it to stop GPRo.
title GPRo
cd /d "%~dp0web"

if not exist node_modules call npm install
call npx vite build --logLevel warn

echo http://localhost:4173/| clip
echo.
echo GPRo is running at http://localhost:4173/  (copied to the clipboard)
echo Close this window to stop it.
echo.
call npx vite preview --port 4173

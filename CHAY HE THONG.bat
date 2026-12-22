@echo off
chcp 65001 >nul
title Diem danh QR
cd /d "%~dp0"
if not exist "node_modules" call npm ci --omit=dev
if exist "node.exe" (node.exe server.js) else (node server.js)
pause

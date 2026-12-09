@echo off
chcp 65001 >nul
title OticaFlow (demo)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\run.ps1" -Demo -Lan %*
echo.
pause

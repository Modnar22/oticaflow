@echo off
chcp 65001 >nul
title OticaFlow
echo Iniciando o OticaFlow...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\run.ps1" -Lan %*
echo.
pause

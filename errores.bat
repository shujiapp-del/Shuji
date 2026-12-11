@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Errores de la app social
where bun >nul 2>nul
if errorlevel 1 set "PATH=%USERPROFILE%\.bun\bin;%PATH%"
bun server/errores.ts
pause

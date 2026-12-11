@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Pruebas de la app social
where bun >nul 2>nul
if errorlevel 1 set "PATH=%USERPROFILE%\.bun\bin;%PATH%"
bun test
pause

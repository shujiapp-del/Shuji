@echo off
chcp 65001 >nul
cd /d "%~dp0"
title App social

rem Antes de arrancar se baja lo ultimo. Va en una sola linea porque git puede cambiar este mismo archivo mientras se ejecuta.
if not "%~1"=="listo" (echo Buscando mejoras... & (git pull --ff-only || echo No se pudo actualizar: se abre la version que ya tienes.) & "%~f0" listo)

where bun >nul 2>nul
if errorlevel 1 (
  echo Bun no esta instalado. Se instala ahora con su instalador oficial...
  powershell -NoProfile -ExecutionPolicy Bypass -Command "irm bun.sh/install.ps1 | iex"
  set "PATH=%USERPROFILE%\.bun\bin;%PATH%"
)
where bun >nul 2>nul
if errorlevel 1 (
  echo No se pudo instalar Bun. Instalalo desde https://bun.sh y vuelve a abrir este archivo.
  pause
  exit /b 1
)

if not exist data\app.db (
  echo Creando personas de ejemplo para probar...
  bun run seed
)

echo.
echo Abre en el navegador la direccion que aparece abajo. Para parar la app, cierra esta ventana.
bun run start
pause

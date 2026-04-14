@echo off
setlocal
cd /d "%~dp0"

if not exist node_modules (
  echo Bagimliliklar yukleniyor...
  call npm install
  if errorlevel 1 (
    echo Kurulum basarisiz oldu.
    pause
    exit /b 1
  )
)

call npm start

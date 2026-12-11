@echo off
title Sub
if not exist "%~dp0install.ps1" (
  echo Please extract the ZIP first: right-click it and choose Extract All. Then open Setup again.
  pause
  exit /b 1
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1"
if errorlevel 1 pause

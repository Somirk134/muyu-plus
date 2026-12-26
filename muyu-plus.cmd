@echo off
chcp 65001 >nul
cd /d "%~dp0"
if exist "helper\island\release\muyu-island.exe" (
  start "" "helper\island\release\muyu-island.exe"
) else (
  node "helper\windows\server.mjs" --open
)

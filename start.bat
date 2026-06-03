@echo off
cd /d "%~dp0"

REM First-time setup: install root + server deps if node_modules are missing.
if not exist "node_modules" (
  echo Installing root dependencies...
  call npm install
)
if not exist "server\node_modules" (
  echo Installing server dependencies...
  call npm --prefix server install
)

REM Open the UI in the default browser once the Vite server comes up.
start "" http://localhost:5173

REM Runs both the planner server (port 4317) and the Vite web UI (port 5173).
npm run dev

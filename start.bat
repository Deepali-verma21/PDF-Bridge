@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Install Node.js first from https://nodejs.org & pause & exit /b 1)
if not exist node_modules\express call npm install
start "" /min cmd /c "timeout /t 2 >nul & start http://localhost:3000"
node server.js
pause

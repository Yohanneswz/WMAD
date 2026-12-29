@echo off
title Sidama Education Bureau - Biometric Attendance & Payroll
cd /d "%~dp0"
echo Starting local server on http://localhost:3080 ...
start "" "http://localhost:3080"
node server.js
pause

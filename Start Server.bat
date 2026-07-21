@echo off
cd /d "%~dp0"
title LS9 Headphone Mix Server
echo Starting server...
echo (leave this window open while in use)
echo.
node server.js
echo.
echo The server has stopped.
pause

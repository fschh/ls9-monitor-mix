@echo off
cd /d "%~dp0"
title Serveur Mix Casque LS9
echo Demarrage du serveur...
echo (laisse cette fenetre ouverte pendant l'utilisation)
echo.
node server.js
echo.
echo Le serveur s'est arrete.
pause

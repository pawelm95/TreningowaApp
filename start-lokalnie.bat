@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo Uruchamiam aplikacje treningowa w sieci lokalnej...
echo Adres dla telefonu (ten sam Wi-Fi) zobaczysz ponizej jako http://192.168.x.x:3000
echo Zamkniecie tego okna zatrzymuje aplikacje.
echo.
node server.js
pause

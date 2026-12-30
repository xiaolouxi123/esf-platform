@echo off
chcp 65001 >nul
setlocal
set SRC=%~dp0
if not exist "C:\esf-local" mkdir "C:\esf-local"
copy /Y "%SRC%验收-进服链路.ps1" "C:\esf-local\accept-launch-chain.ps1" >nul
copy /Y "%SRC%verify-launch-chain.cjs" "C:\esf-local\verify-launch-chain.cjs" >nul
echo.
echo === ESF 进服链路验收 ===
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "C:\esf-local\accept-launch-chain.ps1"
pause >nul

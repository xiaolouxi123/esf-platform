@echo off
rem Start three launcher instances for local acceptance testing.
rem Log in with three DIFFERENT accounts.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0dev-3client.ps1" %*

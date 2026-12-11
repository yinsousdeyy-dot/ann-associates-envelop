@echo off
chcp 65001 >nul
title Ann & Associates - Configure Organization Domain
echo ========================================================================
echo   Ann ^& Associates - Organization Domain Configurator
echo ========================================================================
echo.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\configure_org_domain.ps1"
echo.
pause

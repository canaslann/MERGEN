@echo off
rem Double-click to compare Qwen3.5 4B with the installed models.
chcp 65001 >nul
title MERGEN model denemesi
cd /d "%~dp0.."
python -X utf8 -u python\bench_models.py %*
echo.
pause

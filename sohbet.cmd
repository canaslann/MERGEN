@echo off
setlocal
set "MERGEN_HOME=%~dp0data\engine-test"
set "MERGEN_ENGINE_HOME=%~dp0.tools\ollama"
if not defined MERGEN_CHAT_HOME set "MERGEN_CHAT_HOME=%~dp0data\sohbetler"
if "%~1"=="" (
    call "%~dp0mergen.cmd" oturum qwen-fast
) else if /I "%~1"=="--gizli" (
    call "%~dp0mergen.cmd" oturum --gizli qwen-fast
) else (
    echo Kullanim: sohbet.cmd [--gizli]
    exit /b 2
)
if errorlevel 1 (
    if not exist "%MERGEN_HOME%\models.registry" echo Once gpu-test.cmd ile qwen-fast modelini kaydet.
    pause
    exit /b 1
)

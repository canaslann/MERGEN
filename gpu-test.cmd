@echo off
setlocal
if not defined MERGEN_GPU_BACKEND set "MERGEN_GPU_BACKEND=vulkan"
if /I "%MERGEN_GPU_BACKEND%"=="vulkan" (
    set "OLLAMA_VULKAN=true"
    set "CUDA_VISIBLE_DEVICES=-1"
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\Test-Engine.ps1" -GpuChat
set "result=%errorlevel%"
if /I not "%~1"=="--no-pause" pause
exit /b %result%

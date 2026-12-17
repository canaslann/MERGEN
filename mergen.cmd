@echo off
setlocal
if not defined MERGEN_GPU_BACKEND set "MERGEN_GPU_BACKEND=vulkan"
if /I "%MERGEN_GPU_BACKEND%"=="vulkan" (
    set "OLLAMA_VULKAN=true"
    set "CUDA_VISIBLE_DEVICES=-1"
)
if not defined MERGEN_ENGINE_HOME set "MERGEN_ENGINE_HOME=%~dp0.tools\ollama"
if not exist "%~dp0target\release\mergen.exe" (
    echo MERGEN has not been built. Run powershell -ExecutionPolicy Bypass -File "%~dp0setup.ps1" first. 1>&2
    exit /b 1
)
"%~dp0target\release\mergen.exe" %*
exit /b %errorlevel%

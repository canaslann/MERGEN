# Runs only the installed MERGEN engine, with a project-local test registry.
param([switch]$ChatModel, [switch]$GpuChat)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$engineRoot = Join-Path $projectRoot '.tools\ollama'
$binary = Join-Path $projectRoot 'target\release\mergen.exe'
if (-not (Test-Path -LiteralPath $binary -PathType Leaf)) {
    throw 'Build MERGEN first with setup.ps1.'
}
if ($ChatModel -and $GpuChat) { throw 'Choose one test model.' }
$modelId = if ($GpuChat) { 'qwen-fast' } elseif ($ChatModel) { 'qwen-chat' } else { 'qwen-test' }
$configFile = if ($GpuChat) { 'instruct-model.json' } elseif ($ChatModel) { 'chat-model.json' } else { 'test-model.json' }
$modelConfig = Join-Path $engineRoot $configFile
if (-not (Test-Path -LiteralPath $modelConfig -PathType Leaf)) {
    $option = if ($GpuChat) { '--with-instruct' } elseif ($ChatModel) { '--with-chat' } else { '--with-model' }
    throw "Model is not installed. Run: python scripts/setup_engine.py $option"
}
$model = Get-Content -LiteralPath $modelConfig -Raw -Encoding UTF8 | ConvertFrom-Json
$savedRegistry = $env:MERGEN_HOME
$savedEngine = $env:MERGEN_ENGINE_HOME
try {
    $env:MERGEN_HOME = Join-Path $projectRoot 'data\engine-test'
    $env:MERGEN_ENGINE_HOME = $engineRoot
    $listing = & $binary model list
    if ($LASTEXITCODE -ne 0) { throw 'Could not read the test registry.' }
    if (($listing -join "`n") -notmatch "(?m)^[*-]\t$modelId\t") {
        & $binary model add $modelId $model.path
        if ($LASTEXITCODE -ne 0) { throw 'Could not register the test model.' }
    }
    $action = if ($GpuChat) { 'gpu-test' } else { 'test' }
    & $binary model $action $modelId
    if ($LASTEXITCODE -ne 0) { throw 'MERGEN engine test failed.' }
}
finally {
    $env:MERGEN_HOME = $savedRegistry
    $env:MERGEN_ENGINE_HOME = $savedEngine
}

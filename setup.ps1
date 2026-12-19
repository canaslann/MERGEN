$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\scripts\Activate.ps1"

function Invoke-SetupCheck {
    param([string]$Program, [string[]]$Arguments)
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "$Program $($Arguments -join ' ') failed (exit code $LASTEXITCODE)."
    }
}

Push-Location $PSScriptRoot
try {
    Invoke-SetupCheck python @('-c', 'import sys; print(sys.version); sys.exit(0 if sys.version_info >= (3, 11) else 1)')
    Invoke-SetupCheck rustc @('--version')
    Invoke-SetupCheck cargo @('--version')
    Invoke-SetupCheck cargo @('fmt', '--all', '--', '--check')
    Invoke-SetupCheck cargo @('build', '--workspace', '--offline', '--locked')
    Invoke-SetupCheck cargo @('test', '--workspace', '--offline', '--locked')
    Invoke-SetupCheck cargo @('clippy', '--workspace', '--all-targets', '--offline', '--locked', '--', '-D', 'warnings')
    Invoke-SetupCheck python @('-B', '-m', 'unittest', 'discover', '-s', 'python/tests', '-v')
    Invoke-SetupCheck cargo @('build', '--workspace', '--release', '--offline', '--locked')
    Invoke-SetupCheck "$PSScriptRoot\target\release\mergen.exe" @('durum')
    Write-Host 'MERGEN setup verified. Run .\target\release\mergen.exe help for CLI commands.'
}
finally {
    Pop-Location
}

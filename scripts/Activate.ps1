$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$toolsRoot = Join-Path $projectRoot '.tools'
$rustBin = Join-Path $toolsRoot 'rust-msvc\bin'
$vcRoot = Join-Path $toolsRoot 'msvc\VC\Tools\MSVC'
$sdkRoot = Join-Path $toolsRoot 'msvc\Windows Kits\10'

$vc = Get-ChildItem -LiteralPath $vcRoot -Directory |
    Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1
$sdk = Get-ChildItem -LiteralPath (Join-Path $sdkRoot 'Lib') -Directory |
    Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1
if (-not $vc -or -not $sdk) {
    throw 'The project-local MSVC compiler and Windows SDK are missing.'
}
$vcBin = Join-Path $vc.FullName 'bin\Hostx64\x64'
$sdkBin = Join-Path $sdkRoot "bin\$($sdk.Name)\x64"
$required = @(
    "$rustBin\cargo.exe", "$rustBin\rustc.exe", "$rustBin\rustdoc.exe",
    "$rustBin\rustfmt.exe", "$rustBin\cargo-clippy.exe",
    "$vcBin\cl.exe", "$vcBin\link.exe", "$sdkBin\rc.exe", "$sdkBin\mt.exe",
    "$($vc.FullName)\include\vector", "$($vc.FullName)\lib\x64\libcmt.lib",
    "$($vc.FullName)\lib\x64\oldnames.lib", "$($vc.FullName)\lib\x64\msvcrt.lib",
    "$sdkRoot\Lib\$($sdk.Name)\ucrt\x64\ucrt.lib",
    "$sdkRoot\Lib\$($sdk.Name)\um\x64\kernel32.lib",
    "$sdkRoot\Include\$($sdk.Name)\um\Windows.h"
)
foreach ($file in $required) {
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) {
        throw "The local toolchain is incomplete: $file"
    }
}

$env:VCToolsInstallDir = "$($vc.FullName)\"
$env:WindowsSdkDir = "$sdkRoot\"
$env:WindowsSDKVersion = "$($sdk.Name)\"
$env:UniversalCRTSdkDir = $env:WindowsSdkDir
$env:UCRTVersion = $sdk.Name
$env:VSCMD_ARG_HOST_ARCH = 'x64'
$env:VSCMD_ARG_TGT_ARCH = 'x64'
$env:PATH = (@($rustBin, $vcBin, $sdkBin) + ($env:PATH -split ';') |
    Select-Object -Unique) -join ';'
$env:LIB = @(
    "$($vc.FullName)\lib\x64",
    "$sdkRoot\Lib\$($sdk.Name)\ucrt\x64",
    "$sdkRoot\Lib\$($sdk.Name)\um\x64"
) -join ';'
$env:INCLUDE = (@("$($vc.FullName)\include") + @(
    'ucrt', 'shared', 'um', 'winrt', 'cppwinrt' | ForEach-Object {
        "$sdkRoot\Include\$($sdk.Name)\$_"
    }
)) -join ';'
$env:CARGO_HOME = Join-Path $toolsRoot 'cargo-home'
$env:CARGO_TARGET_DIR = Join-Path $projectRoot 'target'
# A native build keeps the binary at target/debug, where the Python tests look.
$env:CARGO_BUILD_TARGET = $null
$env:CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER = Join-Path $vcBin 'link.exe'
$env:RUSTC = Join-Path $rustBin 'rustc.exe'
$env:RUSTDOC = Join-Path $rustBin 'rustdoc.exe'
Write-Host 'MERGEN tools activated for this PowerShell session.'

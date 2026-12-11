<#
.SYNOPSIS
    Builds standalone Windows installers (.exe NSIS Setup & .msi WiX Installer)
    for NovaS3 v3 and stages them alongside SHA256SUMS.txt in release\.
#>
$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$TauriDir = Join-Path $Root "src-tauri"
$WindowsDir = Join-Path $TauriDir "windows"
$RuntimeDir = Join-Path $WindowsDir "runtime"
$GnullvmConfig = Join-Path $WindowsDir "wix-gnullvm.json"
$OutReleaseDir = Join-Path $Root "release"

# Clear stale runtime staging directory
if (Test-Path $RuntimeDir) {
    Remove-Item -Path $RuntimeDir -Recurse -Force
}

# Detect gnullvm toolchain and stage libunwind.dll only when needed
$Toolchain = (& rustup show active-toolchain 2>$null | Out-String).Trim()
$UseGnullvmWix = $false
if ($Toolchain -match "gnullvm") {
    $UnwindSrc = (& where.exe libunwind.dll 2>$null | Select-Object -First 1)
    if (-not $UnwindSrc -or -not (Test-Path $UnwindSrc)) {
        throw "Active Rust toolchain is gnullvm ($Toolchain), but libunwind.dll was not found in PATH."
    }
    New-Item -ItemType Directory -Path $RuntimeDir -Force | Out-Null
    Copy-Item -Path $UnwindSrc -Destination (Join-Path $RuntimeDir "libunwind.dll") -Force
    $UseGnullvmWix = $true
    Write-Host "Detected gnullvm toolchain; staged libunwind.dll for NSIS/WiX bundling." -ForegroundColor DarkCyan
}

# Remove stale target/release/libunwind.dll so build-script-build.exe never self-locks
$ReleaseUnwindStale = Join-Path $TauriDir "target\release\libunwind.dll"
if (Test-Path $ReleaseUnwindStale) {
    Remove-Item -Path $ReleaseUnwindStale -Force
}

# Remove stale installer bundles before building
Get-ChildItem (Join-Path $TauriDir "target\release\bundle\nsis") -Filter "*.exe" -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
Get-ChildItem (Join-Path $TauriDir "target\release\bundle\msi") -Filter "*.msi" -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue

Push-Location $Root
try {
    Write-Host "Building NovaS3 v3 NSIS (.exe) & WiX (.msi) installers..." -ForegroundColor Cyan
    if ($UseGnullvmWix -and (Test-Path $GnullvmConfig)) {
        & npx tauri build --bundles msi,nsis --config $GnullvmConfig
    }
    else {
        & npx tauri build --bundles msi,nsis
    }
    if ($LASTEXITCODE -ne 0) {
        throw "npx tauri build --bundles msi,nsis failed with exit code $LASTEXITCODE"
    }
}
finally {
    Pop-Location
}

New-Item -ItemType Directory -Path $OutReleaseDir -Force | Out-Null
Get-ChildItem $OutReleaseDir -File -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue

$BundledInstallers = @()
$BundledInstallers += Get-ChildItem (Join-Path $TauriDir "target\release\bundle\nsis") -Filter "*.exe" -ErrorAction SilentlyContinue
$BundledInstallers += Get-ChildItem (Join-Path $TauriDir "target\release\bundle\msi") -Filter "*.msi" -ErrorAction SilentlyContinue

if ($BundledInstallers.Count -eq 0) {
    throw "No .exe or .msi installer artifacts found after build."
}

$ChecksumLines = New-Object System.Collections.Generic.List[string]
Write-Host ""
Write-Host "Staged Release Artifacts:" -ForegroundColor Green
foreach ($item in ($BundledInstallers | Sort-Object Name)) {
    $dest = Join-Path $OutReleaseDir $item.Name
    Copy-Item -Path $item.FullName -Destination $dest -Force
    $hash = (Get-FileHash -Path $dest -Algorithm SHA256).Hash.ToLowerInvariant()
    $ChecksumLines.Add("$hash  $($item.Name)")
    $mb = [Math]::Round($item.Length / 1MB, 2)
    Write-Host (" -> {0} ({1} MB / {2} bytes)" -f $dest, $mb, $item.Length) -ForegroundColor White
    Write-Host ("    SHA-256: {0}" -f $hash) -ForegroundColor DarkGray
}

$SumsPath = Join-Path $OutReleaseDir "SHA256SUMS.txt"
Set-Content -Path $SumsPath -Value $ChecksumLines -Encoding UTF8
Write-Host (" -> {0}" -f $SumsPath) -ForegroundColor White

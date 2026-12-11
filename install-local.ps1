param(
    [switch]$SkipBuild,
    [string]$InstallDir = "$env:LOCALAPPDATA\Programs\NovaS3"
)

$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$ReleaseExe = Join-Path $RepoRoot "src-tauri\target\release\novas3.exe"
$ResourcesDir = Join-Path $RepoRoot "src-tauri\resources"
$TargetExe = Join-Path $InstallDir "NovaS3.exe"
$SourceIcon = Join-Path $RepoRoot "src-tauri\icons\icon.ico"
$TargetIcon = Join-Path $InstallDir "NovaS3.ico"
$UninstallScript = Join-Path $InstallDir "uninstall-local.ps1"

Write-Host "=== NovaS3 v3 Local Windows Installer ===" -ForegroundColor Cyan

if (-not $SkipBuild) {
    Write-Host "[1/5] Building NovaS3 release binary (npx tauri build --no-bundle)..." -ForegroundColor Yellow
    Push-Location $RepoRoot
    try {
        & npx tauri build --no-bundle
        if ($LASTEXITCODE -ne 0) {
            throw "Tauri build failed with exit code $LASTEXITCODE"
        }
    }
    finally {
        Pop-Location
    }
}
else {
    Write-Host "[1/5] Skipping build (-SkipBuild specified)." -ForegroundColor DarkGray
}

if (-not (Test-Path $ReleaseExe)) {
    throw "Release binary not found at: $ReleaseExe"
}

Write-Host "[2/5] Installing binary to $InstallDir..." -ForegroundColor Yellow
if (-not (Test-Path $InstallDir)) {
    New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
}

Get-Process -Name "NovaS3", "novas3" -ErrorAction SilentlyContinue | ForEach-Object {
    Write-Host "Stopping running process $($_.ProcessName) ($($_.Id))..." -ForegroundColor DarkYellow
    Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue
}

Copy-Item -Path $ReleaseExe -Destination $TargetExe -Force

$WebView2Loader = Join-Path (Split-Path -Parent $ReleaseExe) "WebView2Loader.dll"
if (Test-Path $WebView2Loader) {
    Copy-Item -Path $WebView2Loader -Destination (Join-Path $InstallDir "WebView2Loader.dll") -Force
}

if (Test-Path $SourceIcon) {
    Copy-Item -Path $SourceIcon -Destination $TargetIcon -Force
}

$DuckDbResource = Join-Path $ResourcesDir "duckdb.exe"
if (Test-Path $DuckDbResource) {
    $TargetResources = Join-Path $InstallDir "resources"
    New-Item -ItemType Directory -Path $TargetResources -Force | Out-Null
    Copy-Item -Path $DuckDbResource -Destination (Join-Path $TargetResources "duckdb.exe") -Force
}

Write-Host "[3/5] Creating Start Menu and Desktop shortcuts..." -ForegroundColor Yellow
$WshShell = New-Object -ComObject WScript.Shell

$StartMenuDir = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs"
$StartMenuShortcut = Join-Path $StartMenuDir "NovaS3.lnk"
$DesktopDir = [Environment]::GetFolderPath("Desktop")
$DesktopShortcut = Join-Path $DesktopDir "NovaS3.lnk"

$ShortcutIcon = if (Test-Path $TargetIcon) { "$TargetIcon,0" } else { "$TargetExe,0" }

foreach ($ShortcutPath in @($StartMenuShortcut, $DesktopShortcut)) {
    $Shortcut = $WshShell.CreateShortcut($ShortcutPath)
    $Shortcut.TargetPath = $TargetExe
    $Shortcut.WorkingDirectory = $InstallDir
    $Shortcut.IconLocation = $ShortcutIcon
    $Shortcut.Description = "NovaS3 v3 - Rust + Tauri v2 + DuckDB S3 Workstation"
    $Shortcut.Save()
}

Write-Host "[4/5] Writing uninstaller script..." -ForegroundColor Yellow
$UninstallContent = @"
`$ErrorActionPreference = 'SilentlyContinue'
Get-Process -Name 'NovaS3', 'novas3' | Stop-Process -Force
Remove-Item -Path '$StartMenuShortcut' -Force
Remove-Item -Path '$DesktopShortcut' -Force
Remove-Item -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\NovaS3_v3' -Recurse -Force
Remove-Item -Path '$InstallDir' -Recurse -Force
Write-Host 'NovaS3 v3 has been uninstalled.'
"@
Set-Content -Path $UninstallScript -Value $UninstallContent -Encoding UTF8

Write-Host "[5/5] Registering Windows Uninstall metadata..." -ForegroundColor Yellow
$RegPath = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\NovaS3_v3"
New-Item -Path $RegPath -Force | Out-Null
$FileSizeKb = [int][Math]::Ceiling((Get-Item $TargetExe).Length / 1024)

Set-ItemProperty -Path $RegPath -Name "DisplayName" -Value "NovaS3 v3"
Set-ItemProperty -Path $RegPath -Name "DisplayVersion" -Value "3.0.0"
Set-ItemProperty -Path $RegPath -Name "Publisher" -Value "NovaCloud Labs"
Set-ItemProperty -Path $RegPath -Name "InstallLocation" -Value $InstallDir
Set-ItemProperty -Path $RegPath -Name "DisplayIcon" -Value $ShortcutIcon
Set-ItemProperty -Path $RegPath -Name "UninstallString" -Value "powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$UninstallScript`""
Set-ItemProperty -Path $RegPath -Name "EstimatedSize" -Value $FileSizeKb -Type DWord
Set-ItemProperty -Path $RegPath -Name "NoModify" -Value 1 -Type DWord
Set-ItemProperty -Path $RegPath -Name "NoRepair" -Value 1 -Type DWord

# Refresh Windows Shell icon associations without restarting Explorer
try {
    Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class NovaShellNotify {
    [DllImport("shell32.dll")]
    public static extern void SHChangeNotify(uint wEventId, uint uFlags, IntPtr dwItem1, IntPtr dwItem2);
}
"@ -ErrorAction SilentlyContinue
    [NovaShellNotify]::SHChangeNotify(0x08000000, 0x0000, [IntPtr]::Zero, [IntPtr]::Zero)
}
catch {
    Write-Host "Note: SHChangeNotify skipped ($($_.Exception.Message))" -ForegroundColor DarkGray
}

Write-Host ""
Write-Host "Installation complete!" -ForegroundColor Green
Write-Host "  Executable : $TargetExe"
Write-Host "  Start Menu : $StartMenuShortcut"
Write-Host "  Desktop    : $DesktopShortcut"
Write-Host "  Registry   : $RegPath"

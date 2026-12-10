$ErrorActionPreference = "Stop"

# PGlite backup: copy the local data directory while the app is STOPPED.

$dataDir = Join-Path $PSScriptRoot "localgrowth_pgdata"
if (-not (Test-Path $dataDir)) {
    Write-Error "No data directory found at $dataDir. Start the app once so PGlite can create it."
}

$backupRoot = Join-Path $PSScriptRoot "backups"
if (-not (Test-Path $backupRoot)) {
    New-Item -ItemType Directory -Path $backupRoot | Out-Null
}

$timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
$dest = Join-Path $backupRoot "localgrowth-pgdata-$timestamp"

Write-Host "IMPORTANT: Stop the app (Ctrl+C) before backing up to avoid a partial copy." -ForegroundColor Yellow
Write-Host "Backing up PGlite data directory to $dest ..." -ForegroundColor Cyan

Copy-Item -Recurse -Force $dataDir $dest

Write-Host "Backup created: $dest" -ForegroundColor Green
Write-Host "Restore with: .\restore.ps1 -BackupDir `"$dest`"" -ForegroundColor DarkGray

param(
    [Parameter(Mandatory = $true)]
    [string]$BackupDir
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path $BackupDir)) {
    Write-Error "Backup directory not found: $BackupDir"
}

$confirm = Read-Host "This will REPLACE ./localgrowth_pgdata with '$BackupDir'. Type YES to continue"
if ($confirm -ne "YES") {
    Write-Host "Restore cancelled." -ForegroundColor Yellow
    exit 0
}

Write-Host "IMPORTANT: Stop the app (Ctrl+C) before restoring." -ForegroundColor Yellow

$dataDir = Join-Path $PSScriptRoot "localgrowth_pgdata"
if (Test-Path $dataDir) {
    $stamp = Get-Date -Format "yyyyMMdd-HHmmss"
    $safety = Join-Path $PSScriptRoot "backups\pre-restore-$stamp"
    if (-not (Test-Path (Join-Path $PSScriptRoot "backups"))) {
        New-Item -ItemType Directory -Path (Join-Path $PSScriptRoot "backups") | Out-Null
    }
    Write-Host "Moving current data dir aside to $safety ..." -ForegroundColor DarkGray
    Move-Item $dataDir $safety
}

Write-Host "Restoring from $BackupDir ..." -ForegroundColor Cyan
Copy-Item -Recurse -Force $BackupDir $dataDir

Write-Host "Restore complete. Start the app with .\start.ps1" -ForegroundColor Green

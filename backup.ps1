$ErrorActionPreference = "Stop"

$envPath = Join-Path $PSScriptRoot ".env"
if (Test-Path $envPath) {
    Get-Content $envPath | ForEach-Object {
        $line = $_.Trim()
        if ($line -and -not $line.StartsWith("#") -and $line.Contains("=")) {
            $parts = $line.Split("=", 2)
            $key = $parts[0].Trim()
            $val = $parts[1].Trim().Trim('"').Trim("'")
            if ($key) { Set-Item -Path "env:$key" -Value $val }
        }
    }
}

$backupDir = Join-Path $PSScriptRoot "backups"
if (-not (Test-Path $backupDir)) {
    New-Item -ItemType Directory -Path $backupDir | Out-Null
}

$timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
$backupFile = Join-Path $backupDir "localgrowth-backup-$timestamp.sql"

$dbUser = if ($env:SQL_USER) { $env:SQL_USER } else { "localgrowth" }
$dbName = if ($env:SQL_DB_NAME) { $env:SQL_DB_NAME } else { "localgrowth_os" }

Write-Host "Backing up PostgreSQL database '$dbName' to $backupFile ..." -ForegroundColor Cyan
$containerTmp = "/tmp/localgrowth_backup_$timestamp.sql"
try {
    docker exec localgrowth_postgres pg_dump -U $dbUser -d $dbName -f $containerTmp
    if ($LASTEXITCODE -ne 0) {
        Write-Error "pg_dump failed. Ensure localgrowth_postgres is running via .\start.ps1."
    }
    docker cp "localgrowth_postgres:$containerTmp" $backupFile
    if ($LASTEXITCODE -ne 0) {
        Write-Error "Failed to copy backup out of PostgreSQL container."
    }
} finally {
    docker exec localgrowth_postgres rm -f $containerTmp 2>$null | Out-Null
}

Write-Host "Backup created successfully: $backupFile" -ForegroundColor Green

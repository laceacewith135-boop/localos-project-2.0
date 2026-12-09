param(
    [Parameter(Mandatory = $true)]
    [string]$BackupFile
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path $BackupFile)) {
    Write-Error "Backup file not found: $BackupFile"
}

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

$confirm = Read-Host "This will restore '$BackupFile' into the database. Type YES to continue"
if ($confirm -ne "YES") {
    Write-Host "Restore cancelled." -ForegroundColor Yellow
    exit 0
}

$dbUser = if ($env:SQL_USER) { $env:SQL_USER } else { "localgrowth" }
$dbName = if ($env:SQL_DB_NAME) { $env:SQL_DB_NAME } else { "localgrowth_os" }

Write-Host "Restoring database '$dbName' from $BackupFile ..." -ForegroundColor Cyan
$containerTmp = "/tmp/localgrowth_restore.sql"
try {
    docker cp $BackupFile "localgrowth_postgres:$containerTmp"
    if ($LASTEXITCODE -ne 0) {
        Write-Error "Failed to copy backup into PostgreSQL container."
    }
    docker exec localgrowth_postgres psql -v ON_ERROR_STOP=1 -U $dbUser -d $dbName -f $containerTmp
    if ($LASTEXITCODE -ne 0) {
        Write-Error "psql restore failed."
    }
} finally {
    docker exec localgrowth_postgres rm -f $containerTmp 2>$null | Out-Null
}
Write-Host "Restore complete." -ForegroundColor Green

$ErrorActionPreference = "Stop"

Write-Host "=== LocalGrowth OS stop ===" -ForegroundColor Cyan
Write-Host "Stop the app process with Ctrl+C in the terminal running start.ps1." -ForegroundColor DarkGray

if (Get-Command docker -ErrorAction SilentlyContinue) {
    docker info 2>$null | Out-Null
    if ($LASTEXITCODE -eq 0) {
        Write-Host "Stopping optional Docker services (Mailpit)..." -ForegroundColor Cyan
        docker compose stop 2>$null
        Write-Host "Docker services stopped." -ForegroundColor Green
    } else {
        Write-Host "Docker is not running — nothing to stop." -ForegroundColor DarkGray
    }
} else {
    Write-Host "Docker not installed — nothing to stop." -ForegroundColor DarkGray
}

Write-Host "Your PGlite data in ./localgrowth_pgdata is preserved." -ForegroundColor Green

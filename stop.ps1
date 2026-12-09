$ErrorActionPreference = "Stop"

Write-Host "Stopping LocalGrowth OS Docker containers..." -ForegroundColor Cyan
docker compose stop
Write-Host "Containers stopped. Your PostgreSQL data volume is preserved." -ForegroundColor Green

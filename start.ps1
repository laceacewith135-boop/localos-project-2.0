$ErrorActionPreference = "Stop"

Write-Host "=== Starting LocalGrowth OS ===" -ForegroundColor Cyan

$envPath = Join-Path $PSScriptRoot ".env"
if (-not (Test-Path $envPath)) {
    Write-Error ".env file not found. Run .\setup.ps1 first."
}

Get-Content $envPath | ForEach-Object {
    $line = $_.Trim()
    if ($line -and -not $line.StartsWith("#") -and $line.Contains("=")) {
        $parts = $line.Split("=", 2)
        $key = $parts[0].Trim()
        $val = $parts[1].Trim().Trim('"').Trim("'")
        if ($key) { Set-Item -Path "env:$key" -Value $val }
    }
}

if (-not $env:SQL_PASSWORD) {
    Write-Error "SQL_PASSWORD is empty in .env. Set a local database password in .env (or re-run .\setup.ps1 after deleting .env)."
}

docker info | Out-Null
if ($LASTEXITCODE -ne 0) {
    Write-Error "Docker Desktop is not running. Start Docker Desktop and re-run .\start.ps1."
}

Write-Host "Starting PostgreSQL and Mailpit containers..." -ForegroundColor Cyan
docker compose up -d

Write-Host "Waiting for PostgreSQL readiness..." -ForegroundColor Cyan
$retries = 20
while ($retries -gt 0) {
    $status = docker inspect --format="{{.State.Health.Status}}" localgrowth_postgres 2>$null
    if ($status -eq "healthy") {
        break
    }
    Start-Sleep -Seconds 2
    $retries--
}

if ($retries -eq 0) {
    Write-Error "PostgreSQL did not become healthy in time. Check 'docker compose logs postgres'."
}

Write-Host "Applying database schema..." -ForegroundColor Cyan
npx drizzle-kit push --config=src/db/drizzle.config.ts

Write-Host "LocalGrowth OS is starting at http://localhost:3000" -ForegroundColor Green
Write-Host "Mailpit local email inbox available at http://localhost:8025" -ForegroundColor DarkGray
npm run dev

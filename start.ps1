$ErrorActionPreference = "Stop"

Write-Host "=== Starting LocalGrowth OS ===" -ForegroundColor Cyan

$envPath = Join-Path $PSScriptRoot ".env"
if (-not (Test-Path $envPath)) {
    Write-Error ".env file not found. Run .\setup.ps1 first."
}

# Load .env into process environment
Get-Content $envPath | ForEach-Object {
    $line = $_.Trim()
    if ($line -and -not $line.StartsWith("#") -and $line.Contains("=")) {
        $parts = $line.Split("=", 2)
        $key = $parts[0].Trim()
        $val = $parts[1].Trim().Trim('"').Trim("'")
        if ($key) { Set-Item -Path "env:$key" -Value $val }
    }
}

# Optional: start Mailpit if Docker is available
if (Get-Command docker -ErrorAction SilentlyContinue) {
    docker info 2>$null | Out-Null
    if ($LASTEXITCODE -eq 0) {
        Write-Host "Docker available — starting optional Mailpit (email catcher)..." -ForegroundColor DarkGray
        docker compose up -d mailpit 2>$null
        if ($LASTEXITCODE -eq 0) {
            Write-Host "Mailpit: http://localhost:8025" -ForegroundColor DarkGray
        }
    }
}

Write-Host "Database: PGlite (./localgrowth_pgdata) — schema & seed run automatically on first start." -ForegroundColor DarkGray
Write-Host "LocalGrowth OS starting at http://localhost:3000" -ForegroundColor Green

if (Test-Path (Join-Path $PSScriptRoot ".admin-credentials")) {
    Write-Host "Admin credentials file present: .admin-credentials" -ForegroundColor Yellow
} else {
    Write-Host "First run will print a one-time random admin password to this console." -ForegroundColor Yellow
}

Write-Host "Press Ctrl+C to stop the server." -ForegroundColor DarkGray

npm run dev

$ErrorActionPreference = "Stop"

Write-Host "=== LocalGrowth OS - Windows Setup ===" -ForegroundColor Cyan

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Error "Node.js is not installed. Please install Node.js 20+ from https://nodejs.org/"
}
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    Write-Error "Docker is not installed. Please install Docker Desktop for Windows."
}

if (-not (Test-Path ".env")) {
    $rawEnv = Get-Content ".env.example" -Raw
    $bytes = New-Object byte[] 18
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    $generatedPass = [Convert]::ToBase64String($bytes) -replace '[+/=]', 'x'
    $rawEnv = $rawEnv -replace 'SQL_PASSWORD=""', "SQL_PASSWORD=""$generatedPass"""
    $rawEnv = $rawEnv -replace 'SQL_ADMIN_PASSWORD=""', "SQL_ADMIN_PASSWORD=""$generatedPass"""
    Set-Content -Path ".env" -Value $rawEnv -Encoding UTF8
    Write-Host "Created .env with a generated local PostgreSQL password." -ForegroundColor Green
} else {
    Write-Host ".env already exists. Keeping existing configuration." -ForegroundColor Green
}

Write-Host "Installing Node.js dependencies..." -ForegroundColor Cyan
npm install

Write-Host "Setup complete. Run .\start.ps1 to start LocalGrowth OS." -ForegroundColor Green

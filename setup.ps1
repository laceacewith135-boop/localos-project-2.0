$ErrorActionPreference = "Stop"

Write-Host "=== LocalGrowth OS - Windows Setup ===" -ForegroundColor Cyan

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Error "Node.js is not installed. Please install Node.js 20+ from https://nodejs.org/"
}

# Docker is optional (only needed for Mailpit). Do not fail setup if missing.
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    Write-Host "Docker not found. That is OK — PGlite does not need Docker." -ForegroundColor DarkGray
    Write-Host "Install Docker Desktop later only if you want the Mailpit email catcher." -ForegroundColor DarkGray
}

if (-not (Test-Path ".env")) {
    Copy-Item ".env.example" ".env"
    Write-Host "Created .env from .env.example." -ForegroundColor Green
    Write-Host "Optional: set APP_ENCRYPTION_KEY (openssl rand -hex 32) before saving integration secrets." -ForegroundColor DarkGray
} else {
    Write-Host ".env already exists. Keeping existing configuration." -ForegroundColor Green
}

Write-Host "Installing Node.js dependencies..." -ForegroundColor Cyan
npm install

Write-Host ""
Write-Host "Setup complete." -ForegroundColor Green
Write-Host "  1. (Optional) ollama pull qwen3:4b" -ForegroundColor DarkGray
Write-Host "  2. Run .\start.ps1" -ForegroundColor DarkGray
Write-Host "  3. Open http://localhost:3000" -ForegroundColor DarkGray
Write-Host "  On first start a random admin password is printed and saved to .admin-credentials" -ForegroundColor Yellow

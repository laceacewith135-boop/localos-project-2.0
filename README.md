# LocalGrowth OS

Self-hosted, free-first marketing agency operating system designed for agencies serving US local service businesses (Roofing, Plumbing, HVAC, Electrical, Dental).

## Architecture Overview

- **Frontend**: React 19, TypeScript, Tailwind CSS v4, Lucide Icons (`src/components/*`)
- **Backend**: Node.js + Express (`server.ts`, `src/routes/*`)
- **Database**: **PGlite** (embedded Postgres) + Drizzle ORM — data lives in `./localgrowth_pgdata` on disk. No external database server required.
- **Local AI**: Ollama (`qwen3:4b`) via `http://127.0.0.1:11434` (`src/lib/ollama.ts`, `src/routes/ai.ts`)
- **Authentication & Security**:
  - Dual authentication: Local self-hosted Email/Password (`scrypt` salted password hashing + SHA-256 hashed 24-hour Bearer sessions + password reset workflow) and optional Google Sign-In
  - Multi-tenant organization isolation enforced server-side (`X-Organization-Id` validated against `organization_memberships`)
  - 6-tier RBAC (`OWNER`, `ADMIN`, `MANAGER`, `SALES_REP`, `MARKETING_SPECIALIST`, `CLIENT`)

## Default login (first run)

On first start the app seeds:

| Field | Value |
|-------|--------|
| Email | `admin@localgrowth.os` |
| Password | `Admin123!` |

Change this password after first login.

## Windows 10/11 Local Setup (PowerShell)

### Prerequisites
- [Node.js 20+](https://nodejs.org/)
- [Ollama for Windows](https://ollama.com/download/windows) (for the local `qwen3:4b` AI Assistant)
- Docker is **optional** (only needed if you want Mailpit for local email testing)

### 1. Pull the Local AI Model
```powershell
ollama pull qwen3:4b
ollama serve
```
*(If the Ollama desktop app is already running in your Windows system tray, `ollama serve` is already active on `http://127.0.0.1:11434`.)*

### 2. Initial Setup
```powershell
.\setup.ps1
```
This checks Node.js, creates `.env` from `.env.example` (if missing), and installs npm dependencies.

### 3. Start LocalGrowth OS
```powershell
.\start.ps1
```
This launches the app at `http://localhost:3000`.  
PGlite creates/uses `./localgrowth_pgdata` automatically and applies the schema + seed on first run.

Optional: start Mailpit only (local email catcher) with:
```powershell
docker compose up -d mailpit
```
Then open http://localhost:8025

### 4. Stop
```powershell
.\stop.ps1
```
Stops any optional Docker services (Mailpit). The app itself is stopped with Ctrl+C in the terminal running `start.ps1`.  
Your PGlite data in `./localgrowth_pgdata` is preserved.

### 5. Backup / restore (PGlite data directory)

Copy the data folder while the app is stopped:

```powershell
# Backup
Copy-Item -Recurse .\localgrowth_pgdata .\backups\localgrowth-pgdata-YYYYMMDD-HHMMSS

# Restore (app stopped)
Remove-Item -Recurse -Force .\localgrowth_pgdata
Copy-Item -Recurse .\backups\localgrowth-pgdata-YYYYMMDD-HHMMSS .\localgrowth_pgdata
```

> Note: The older `backup.ps1` / `restore.ps1` scripts targeted Docker Postgres dumps and are no longer the primary path.

## Environment variables

See `.env.example`. Core required values for a basic local run:

- `OLLAMA_BASE_URL` / `OLLAMA_MODEL`
- `APP_URL`
- `APP_ENCRYPTION_KEY` (generate with `openssl rand -hex 32` before saving integration secrets)

`SQL_*` variables are **legacy / optional** and are not used by the PGlite runtime.

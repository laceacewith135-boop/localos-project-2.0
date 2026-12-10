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

## First-run admin login

On the **first** start the app seeds an owner account and prints a **random password** once:

- Email: `admin@localgrowth.os`
- Password: shown in the server console and written to `.admin-credentials` (gitignored)

Change this password after first login, then delete `.admin-credentials`.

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
Checks Node.js, creates `.env` from `.env.example` if missing, installs npm dependencies.

### 3. Start LocalGrowth OS
```powershell
.\start.ps1
```
App: **http://localhost:3000**  
PGlite uses `./localgrowth_pgdata` and applies schema + seed on first run.

Optional Mailpit:
```powershell
docker compose up -d mailpit
```
Then open http://localhost:8025

### 4. Stop
```powershell
.\stop.ps1
```
Stops optional Mailpit. Stop the app with **Ctrl+C** in the `start.ps1` terminal.  
PGlite data in `./localgrowth_pgdata` is preserved.

### 5. Backup / restore

**Stop the app first**, then:

```powershell
.\backup.ps1
.\restore.ps1 -BackupDir .\backups\localgrowth-pgdata-YYYYMMDD-HHMMSS
```

These copy the PGlite data directory under `./backups/`.

## Environment variables

See `.env.example`. Useful for a basic local run:

- `OLLAMA_BASE_URL` / `OLLAMA_MODEL`
- `APP_URL`
- `APP_ENCRYPTION_KEY` (generate with `openssl rand -hex 32` before saving integration secrets)

`SQL_*` variables are **legacy** and are **not** used by the PGlite runtime.  
`npm run db:push` is only for optional external Postgres experiments; normal schema setup is automatic via `initDbSchema()`.

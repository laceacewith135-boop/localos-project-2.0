# LocalGrowth OS

Self-hosted, free-first marketing agency operating system designed for agencies serving US local service businesses (Roofing, Plumbing, HVAC, Electrical, Dental).

## Architecture Overview

- **Frontend**: React 19, TypeScript, Tailwind CSS v4, Lucide Icons (`src/components/*`)
- **Backend**: Node.js + Express (`server.ts`, `src/routes/*`)
- **Database & ORM**: PostgreSQL + Drizzle ORM (`src/db/schema.ts`, `src/db/index.ts`, `src/db/drizzle.config.ts`)
- **Local AI**: Ollama (`qwen3:4b`) via `http://127.0.0.1:11434` (`src/lib/ollama.ts`, `src/routes/ai.ts`)
- **Authentication & Security**:
  - Dual authentication: Local self-hosted Email/Password (`scrypt` salted password hashing + SHA-256 hashed 24-hour Bearer sessions + password reset workflow) and optional Google Sign-In
  - Multi-tenant organization isolation enforced server-side (`X-Organization-Id` validated against `organization_memberships`)
  - 6-tier RBAC (`OWNER`, `ADMIN`, `MANAGER`, `SALES_REP`, `MARKETING_SPECIALIST`, `CLIENT`)

## Windows 10/11 Local Setup (PowerShell)

### Prerequisites
- [Node.js 20+](https://nodejs.org/)
- [Docker Desktop for Windows](https://www.docker.com/products/docker-desktop/) (running)
- [Ollama for Windows](https://ollama.com/download/windows) (for the local `qwen3:4b` AI Assistant)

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
This checks Node.js and Docker, creates `.env` from `.env.example`, and installs npm dependencies.

Open `.env` and set matching local database passwords for both `SQL_PASSWORD` and `SQL_ADMIN_PASSWORD` (for example, any local password you choose).

### 3. Start LocalGrowth OS
```powershell
.\start.ps1
```
This starts PostgreSQL (`localhost:5432`) and Mailpit (`localhost:8025`) via Docker Compose, waits for PostgreSQL health, pushes the Drizzle schema, and launches the app at `http://localhost:3000`.

### 4. Stop, Backup, and Restore
```powershell
.\stop.ps1
.\backup.ps1
.\restore.ps1 -BackupFile .\backups\localgrowth-backup-YYYYMMDD-HHMMSS.sql
```

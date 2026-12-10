import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as schema from './schema.ts';
import path from 'node:path';
import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import { hashPassword } from '../lib/security.ts';

declare global {
  var _activePgClient: any | undefined;
}

export const getPgClient = () => {
  if (!global._activePgClient) {
    const dataDir = path.resolve(process.cwd(), 'localgrowth_pgdata');
    if (!fs.existsSync(dataDir)) {
      try {
        fs.mkdirSync(dataDir, { recursive: true });
      } catch {
        // ignore
      }
    }

    const client = new PGlite(dataDir);

    const origQuery = client.query.bind(client);
    client.query = ((queryTextOrConfig: any, params?: any[], options?: any) => {
      if (
        typeof queryTextOrConfig === 'object' &&
        queryTextOrConfig !== null &&
        typeof queryTextOrConfig.text === 'string'
      ) {
        return origQuery(queryTextOrConfig.text, queryTextOrConfig.values || params, options);
      }
      return origQuery(queryTextOrConfig, params, options);
    }) as any;

    (client as any).on = (_event: string, _fn: (...args: any[]) => void) => client;

    global._activePgClient = client;
  }
  return global._activePgClient;
};

export const createPool = () => getPgClient();

function generateAdminPassword(): string {
  // 18 random bytes → base64url-ish, easy to type, no ambiguous chars
  return randomBytes(18)
    .toString('base64')
    .replace(/[+/=]/g, (c) => (c === '+' ? 'x' : c === '/' ? 'y' : ''))
    .slice(0, 20);
}

export async function initDbSchema(): Promise<void> {
  const client = getPgClient();
  try {
    const check = await client.query(
      "SELECT 1 FROM information_schema.tables WHERE table_name = 'organizations'",
    );
    if (!check.rows || check.rows.length === 0) {
      const sqlPath = path.resolve(process.cwd(), 'drizzle/0000_adorable_nitro.sql');
      if (fs.existsSync(sqlPath)) {
        const sqlContent = fs.readFileSync(sqlPath, 'utf8');
        const stmts = sqlContent.split('--> statement-breakpoint');
        for (const s of stmts) {
          const trimmed = s.trim();
          if (trimmed) {
            try {
              await client.query(trimmed);
            } catch {
              // ignore table exists or relation warnings
            }
          }
        }
      }
    }

    // Seed default admin user and agency organization if users table is empty
    const adminCheck = await client.query(
      "SELECT id FROM users WHERE email = 'admin@localgrowth.os'",
    );
    if (!adminCheck.rows || adminCheck.rows.length === 0) {
      const plainPassword = generateAdminPassword();
      const pwdHash = hashPassword(plainPassword);

      const userRes = await client.query(
        `INSERT INTO users (email, full_name, password_hash, job_title, avatar_initials)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id`,
        ['admin@localgrowth.os', 'LocalGrowth Admin', pwdHash, 'Agency Owner', 'LA'],
      );
      const userId = userRes.rows?.[0]?.id;

      const orgRes = await client.query(
        `INSERT INTO organizations (name, slug, account_type, status, industry_focus, website)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id`,
        [
          'Summit Ridge Roofing Agency',
          'summit-ridge-roofing',
          'AGENCY',
          'ACTIVE',
          'Roofing',
          'https://summitridgeroofing.example.com',
        ],
      );
      const orgId = orgRes.rows?.[0]?.id;

      if (userId != null && orgId != null) {
        await client.query(
          `INSERT INTO organization_memberships (organization_id, user_id, role)
           VALUES ($1, $2, 'OWNER')`,
          [orgId, userId],
        );
      } else {
        console.warn('Seed skipped membership: missing user or organization id from INSERT RETURNING');
      }

      // One-time credentials file (gitignored). Shown only on first seed.
      const credsPath = path.resolve(process.cwd(), '.admin-credentials');
      const credsBody =
        `# LocalGrowth OS — first-run admin credentials\n` +
        `# Generated once. Change this password after first login.\n` +
        `# Delete this file after you have saved the password.\n` +
        `email=admin@localgrowth.os\n` +
        `password=${plainPassword}\n`;
      try {
        fs.writeFileSync(credsPath, credsBody, { encoding: 'utf8', mode: 0o600 });
      } catch {
        // still print below
      }

      console.log('');
      console.log('============================================================');
      console.log('  LocalGrowth OS — first-run admin account created');
      console.log('  Email:    admin@localgrowth.os');
      console.log(`  Password: ${plainPassword}`);
      console.log('  Also written to: .admin-credentials (gitignored)');
      console.log('  Change this password after first login.');
      console.log('============================================================');
      console.log('');
    }
  } catch (err) {
    console.error('Failed to initialize database schema:', err);
  }
}

const client = getPgClient();
export const db = drizzle(client, { schema });

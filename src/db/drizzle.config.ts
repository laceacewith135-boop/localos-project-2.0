/**
 * LEGACY / OPTIONAL — LocalGrowth OS runtime uses PGlite.
 * Schema is applied automatically by `initDbSchema()` in src/db/index.ts
 * from drizzle/0000_adorable_nitro.sql on first start.
 *
 * `npm run db:push` is only useful if you point SQL_* at an external
 * PostgreSQL server for experimentation. For normal local use, ignore this file.
 */
import { defineConfig } from 'drizzle-kit';
import * as dotenv from 'dotenv';

dotenv.config();

const sqlHost = process.env['SQL_HOST'];
const sqlDbName = process.env['SQL_DB_NAME'];
const user = process.env['SQL_ADMIN_USER'] || process.env['SQL_USER'];
const password = process.env['SQL_ADMIN_PASSWORD'] || process.env['SQL_PASSWORD'];
const port = process.env['SQL_PORT'] ? Number(process.env['SQL_PORT']) : undefined;

if (!sqlHost || !sqlDbName || !user || !password) {
  console.warn(
    '[drizzle.config] SQL_* env vars are not set. Runtime uses PGlite; schema is applied by initDbSchema().',
  );
  console.warn(
    '[drizzle.config] db:push requires SQL_HOST, SQL_DB_NAME, SQL_USER, and SQL_PASSWORD against an external Postgres.',
  );
}

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  schemaFilter: ['public'],
  dbCredentials: {
    host: sqlHost || 'localhost',
    ...(port ? { port } : {}),
    user: user || 'postgres',
    password: password || '',
    database: sqlDbName || 'localgrowth',
    ssl: false,
  },
  verbose: true,
});

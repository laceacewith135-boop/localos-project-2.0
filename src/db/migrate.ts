import { createPool } from './index.ts';

/**
 * Non-destructive, idempotent schema upgrade for existing LocalGrowth OS databases.
 * Preserves all existing organizations, memberships, and tenant records.
 */
export async function ensureMultiAccountSchema(): Promise<{ applied: boolean; reason?: string }> {
  const hasSqlConfig = Boolean(
    process.env['SQL_HOST'] || process.env['DATABASE_URL'] || process.env['SQL_DB_NAME'],
  );
  if (!hasSqlConfig) {
    return { applied: false, reason: 'No SQL configuration present in environment.' };
  }

  const pool = createPool();
  try {
    await pool.query(`
      ALTER TABLE organizations
        ADD COLUMN IF NOT EXISTS account_type text NOT NULL DEFAULT 'AGENCY',
        ADD COLUMN IF NOT EXISTS parent_agency_id integer,
        ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'ACTIVE',
        ADD COLUMN IF NOT EXISTS primary_contact_name text NOT NULL DEFAULT '',
        ADD COLUMN IF NOT EXISTS primary_contact_email text NOT NULL DEFAULT '',
        ADD COLUMN IF NOT EXISTS notes text NOT NULL DEFAULT '',
        ADD COLUMN IF NOT EXISTS enabled_modules jsonb NOT NULL DEFAULT '{}'::jsonb,
        ADD COLUMN IF NOT EXISTS suspended_at timestamp,
        ADD COLUMN IF NOT EXISTS archived_at timestamp;

      ALTER TABLE organization_memberships
        ADD COLUMN IF NOT EXISTS module_permissions jsonb NOT NULL DEFAULT '{}'::jsonb,
        ADD COLUMN IF NOT EXISTS is_employee_assignment boolean NOT NULL DEFAULT false,
        ADD COLUMN IF NOT EXISTS last_accessed_at timestamp;

      CREATE INDEX IF NOT EXISTS organizations_parent_agency_idx
        ON organizations (parent_agency_id);
      CREATE INDEX IF NOT EXISTS organizations_account_type_status_idx
        ON organizations (account_type, status);

      CREATE TABLE IF NOT EXISTS ai_conversations (
        id serial PRIMARY KEY,
        organization_id integer NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        user_id integer REFERENCES users(id) ON DELETE SET NULL,
        business_id integer REFERENCES businesses(id) ON DELETE SET NULL,
        title text NOT NULL DEFAULT 'New AI Employee Task',
        model text NOT NULL DEFAULT 'qwen3:4b',
        created_at timestamp NOT NULL DEFAULT now(),
        updated_at timestamp NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS ai_conversations_org_updated_idx
        ON ai_conversations (organization_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS ai_messages (
        id serial PRIMARY KEY,
        conversation_id integer NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
        organization_id integer NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        role text NOT NULL DEFAULT 'user',
        content text NOT NULL DEFAULT '',
        reasoning text NOT NULL DEFAULT '',
        plan_json jsonb NOT NULL DEFAULT '[]'::jsonb,
        status text NOT NULL DEFAULT 'COMPLETED',
        model text NOT NULL DEFAULT 'qwen3:4b',
        duration_ms integer NOT NULL DEFAULT 0,
        created_at timestamp NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS ai_messages_conv_created_idx
        ON ai_messages (conversation_id, created_at ASC);

      CREATE TABLE IF NOT EXISTS ai_tool_executions (
        id serial PRIMARY KEY,
        conversation_id integer NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
        message_id integer REFERENCES ai_messages(id) ON DELETE SET NULL,
        organization_id integer NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        user_id integer REFERENCES users(id) ON DELETE SET NULL,
        tool_name text NOT NULL,
        arguments_json jsonb NOT NULL DEFAULT '{}'::jsonb,
        requires_approval boolean NOT NULL DEFAULT false,
        approval_status text NOT NULL DEFAULT 'NOT_REQUIRED',
        approval_summary text NOT NULL DEFAULT '',
        result_json jsonb NOT NULL DEFAULT '{}'::jsonb,
        error text NOT NULL DEFAULT '',
        duration_ms integer NOT NULL DEFAULT 0,
        created_at timestamp NOT NULL DEFAULT now(),
        executed_at timestamp
      );
      CREATE INDEX IF NOT EXISTS ai_tool_executions_conv_idx
        ON ai_tool_executions (conversation_id, created_at DESC);
    `);

    // Backfill legacy organizations cleanly as active AGENCY workspaces
    await pool.query(`
      UPDATE organizations
      SET account_type = 'AGENCY'
      WHERE account_type IS NULL OR account_type = '';

      UPDATE organizations
      SET status = 'ACTIVE'
      WHERE status IS NULL OR status = '';
    `);

    return { applied: true };
  } catch (error) {
    console.warn(
      'Multi-account schema migration skipped (database unreachable):',
      error instanceof Error ? error.message : error,
    );
    return {
      applied: false,
      reason: error instanceof Error ? error.message : 'Database connection error',
    };
  }
}

// Allow standalone execution via `tsx src/db/migrate.ts`
if (
  typeof process !== 'undefined' &&
  process.argv[1] &&
  process.argv[1].endsWith('migrate.ts')
) {
  import('dotenv/config')
    .then(() => ensureMultiAccountSchema())
    .then((result) => {
      console.log('Multi-account migration result:', result);
      process.exit(0);
    })
    .catch((err) => {
      console.error('Migration failed:', err);
      process.exit(1);
    });
}

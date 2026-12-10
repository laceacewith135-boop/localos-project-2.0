import 'dotenv/config';
import {
  encryptSecret,
  isAppEncryptionConfigured,
  isEncryptedSecretValue,
  isSensitiveConfigKey,
} from '../lib/crypto.ts';
import { createPool } from './index.ts';

/**
 * Encrypts any legacy plaintext secrets stored inside integrations.config.
 * Safe and idempotent; skips cleanly if APP_ENCRYPTION_KEY is not configured yet.
 */
export async function migratePlaintextIntegrationSecrets(
  pool: ReturnType<typeof createPool>,
): Promise<{ migratedRows: number; skippedReason?: string }> {
  if (!isAppEncryptionConfigured()) {
    return {
      migratedRows: 0,
      skippedReason: 'APP_ENCRYPTION_KEY not configured; skipping plaintext secret migration.',
    };
  }

  const res = await pool.query<{ id: number; config: Record<string, unknown> }>(
    'SELECT id, config FROM integrations',
  );
  let migratedRows = 0;

  for (const row of res.rows) {
    const cfg = row.config && typeof row.config === 'object' ? { ...(row.config as Record<string, unknown>) } : {};
    let changed = false;

    for (const [key, val] of Object.entries(cfg)) {
      if (
        isSensitiveConfigKey(key) &&
        typeof val === 'string' &&
        val.trim().length > 0 &&
        !isEncryptedSecretValue(val)
      ) {
        const plain = (val as string).trim();
        cfg[key] = encryptSecret(plain);
        changed = true;
      }
    }

    if (changed) {
      await pool.query(
        'UPDATE integrations SET config = $1::jsonb, updated_at = now() WHERE id = $2',
        [JSON.stringify(cfg), row.id],
      );
      migratedRows += 1;
    }
  }

  return { migratedRows };
}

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

      ALTER TABLE appointments
        ADD COLUMN IF NOT EXISTS meeting_url text NOT NULL DEFAULT '';

      ALTER TABLE webhooks
        ADD COLUMN IF NOT EXISTS encrypted_secret text NOT NULL DEFAULT '';

      CREATE TABLE IF NOT EXISTS webhook_receipts (
        id serial PRIMARY KEY,
        provider text NOT NULL,
        event_key text NOT NULL,
        organization_id integer REFERENCES organizations(id) ON DELETE CASCADE,
        webhook_id integer REFERENCES webhooks(id) ON DELETE CASCADE,
        received_at timestamp NOT NULL DEFAULT now(),
        expires_at timestamp NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS webhook_receipts_provider_event_idx
        ON webhook_receipts (provider, event_key);
      CREATE INDEX IF NOT EXISTS webhook_receipts_expires_idx
        ON webhook_receipts (expires_at);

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

      CREATE TABLE IF NOT EXISTS websites (
        id serial PRIMARY KEY,
        organization_id integer NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        business_id integer REFERENCES businesses(id) ON DELETE SET NULL,
        name text NOT NULL,
        slug text NOT NULL,
        industry text NOT NULL DEFAULT 'Roofing',
        design_concept text NOT NULL DEFAULT 'modern_minimal',
        status text NOT NULL DEFAULT 'DRAFT',
        custom_domain text NOT NULL DEFAULT '',
        ssl_status text NOT NULL DEFAULT 'NONE',
        design_tokens jsonb NOT NULL DEFAULT '{}'::jsonb,
        navigation jsonb NOT NULL DEFAULT '[]'::jsonb,
        footer_config jsonb NOT NULL DEFAULT '{}'::jsonb,
        seo_defaults jsonb NOT NULL DEFAULT '{}'::jsonb,
        published_at timestamp,
        created_at timestamp NOT NULL DEFAULT now(),
        updated_at timestamp NOT NULL DEFAULT now()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS websites_org_slug_idx
        ON websites (organization_id, slug);

      CREATE TABLE IF NOT EXISTS website_pages (
        id serial PRIMARY KEY,
        website_id integer NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
        organization_id integer NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        form_id integer REFERENCES forms(id) ON DELETE SET NULL,
        page_type text NOT NULL DEFAULT 'HOME',
        title text NOT NULL,
        slug text NOT NULL,
        is_home_page boolean NOT NULL DEFAULT false,
        sort_order integer NOT NULL DEFAULT 0,
        seo jsonb NOT NULL DEFAULT '{}'::jsonb,
        sections jsonb NOT NULL DEFAULT '[]'::jsonb,
        status text NOT NULL DEFAULT 'DRAFT',
        views_count integer NOT NULL DEFAULT 0,
        created_at timestamp NOT NULL DEFAULT now(),
        updated_at timestamp NOT NULL DEFAULT now()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS website_pages_site_slug_idx
        ON website_pages (website_id, slug);

      CREATE TABLE IF NOT EXISTS website_media (
        id serial PRIMARY KEY,
        organization_id integer NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        website_id integer REFERENCES websites(id) ON DELETE SET NULL,
        title text NOT NULL,
        alt_text text NOT NULL DEFAULT '',
        category text NOT NULL DEFAULT 'General',
        mime_type text NOT NULL DEFAULT 'image/jpeg',
        width integer NOT NULL DEFAULT 1200,
        height integer NOT NULL DEFAULT 800,
        aspect_ratio text NOT NULL DEFAULT '16:9',
        url text NOT NULL,
        source_type text NOT NULL DEFAULT 'CLIENT_UPLOAD',
        created_at timestamp NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS website_media_org_idx
        ON website_media (organization_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS google_ads_accounts (
        id serial PRIMARY KEY,
        organization_id integer NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        business_id integer REFERENCES businesses(id) ON DELETE SET NULL,
        customer_id text NOT NULL,
        login_customer_id text NOT NULL DEFAULT '',
        account_name text NOT NULL,
        currency_code text NOT NULL DEFAULT 'USD',
        time_zone text NOT NULL DEFAULT 'America/New_York',
        monthly_budget_cents integer NOT NULL DEFAULT 0,
        status text NOT NULL DEFAULT 'LINKED',
        last_synced_at timestamp,
        sync_error text NOT NULL DEFAULT '',
        created_at timestamp NOT NULL DEFAULT now(),
        updated_at timestamp NOT NULL DEFAULT now()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS google_ads_accounts_org_customer_idx
        ON google_ads_accounts (organization_id, customer_id);

      CREATE TABLE IF NOT EXISTS google_ads_campaigns (
        id serial PRIMARY KEY,
        organization_id integer NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        google_ads_account_id integer NOT NULL REFERENCES google_ads_accounts(id) ON DELETE CASCADE,
        business_id integer REFERENCES businesses(id) ON DELETE SET NULL,
        external_campaign_id text NOT NULL DEFAULT '',
        name text NOT NULL,
        campaign_type text NOT NULL DEFAULT 'LOCAL_SEARCH',
        status text NOT NULL DEFAULT 'DRAFT',
        daily_budget_cents integer NOT NULL DEFAULT 5000,
        target_location text NOT NULL DEFAULT '',
        target_radius_miles integer NOT NULL DEFAULT 25,
        keywords jsonb NOT NULL DEFAULT '[]'::jsonb,
        landing_url text NOT NULL DEFAULT '',
        utm_campaign text NOT NULL DEFAULT '',
        impressions integer NOT NULL DEFAULT 0,
        clicks integer NOT NULL DEFAULT 0,
        cost_cents integer NOT NULL DEFAULT 0,
        conversions integer NOT NULL DEFAULT 0,
        conversion_value_cents integer NOT NULL DEFAULT 0,
        phone_calls integer NOT NULL DEFAULT 0,
        direction_clicks integer NOT NULL DEFAULT 0,
        last_synced_at timestamp,
        created_at timestamp NOT NULL DEFAULT now(),
        updated_at timestamp NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS google_ads_campaigns_org_biz_idx
        ON google_ads_campaigns (organization_id, business_id, created_at DESC);
    `);

    // Backfill legacy organizations cleanly as active AGENCY workspaces & ensure google_ads integration exists
    await pool.query(`
      UPDATE organizations
      SET account_type = 'AGENCY'
      WHERE account_type IS NULL OR account_type = '';

      UPDATE organizations
      SET status = 'ACTIVE'
      WHERE status IS NULL OR status = '';

      INSERT INTO integrations (organization_id, provider_key, display_name, category, status, config)
      SELECT o.id, 'google_ads', 'Google Ads API', 'Google Integrations', 'NEEDS_AUTH', '{}'::jsonb
      FROM organizations o
      WHERE NOT EXISTS (
        SELECT 1 FROM integrations i
        WHERE i.organization_id = o.id AND i.provider_key = 'google_ads'
      );
    `);

    await migratePlaintextIntegrationSecrets(pool);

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
  ensureMultiAccountSchema()
    .then((result) => {
      console.log('Multi-account migration result:', result);
      process.exit(0);
    })
    .catch((err) => {
      console.error('Migration failed:', err);
      process.exit(1);
    });
}

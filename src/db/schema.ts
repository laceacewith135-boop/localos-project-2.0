import { relations } from 'drizzle-orm';
import {
  boolean,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const organizations = pgTable('organizations', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  accountType: text('account_type').notNull().default('AGENCY'), // AGENCY | SUB_ACCOUNT
  parentAgencyId: integer('parent_agency_id'),
  status: text('status').notNull().default('ACTIVE'), // ACTIVE | SUSPENDED | ARCHIVED
  industryFocus: text('industry_focus')
    .notNull()
    .default('Home Services (Roofing, Plumbing, HVAC, Electrical, Dental)'),
  website: text('website').notNull().default(''),
  phone: text('phone').notNull().default(''),
  email: text('email').notNull().default(''),
  address: text('address').notNull().default(''),
  city: text('city').notNull().default(''),
  state: text('state').notNull().default(''),
  primaryContactName: text('primary_contact_name').notNull().default(''),
  primaryContactEmail: text('primary_contact_email').notNull().default(''),
  notes: text('notes').notNull().default(''),
  enabledModules: jsonb('enabled_modules')
    .$type<Record<string, boolean>>()
    .notNull()
    .default({}),
  brandColor: text('brand_color').notNull().default('#1d4ed8'),
  customDomain: text('custom_domain').notNull().default(''),
  timezone: text('timezone').notNull().default('America/New_York'),
  suspendedAt: timestamp('suspended_at'),
  archivedAt: timestamp('archived_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').unique(),
  email: text('email').notNull().unique(),
  fullName: text('full_name').notNull(),
  passwordHash: text('password_hash'),
  avatarInitials: text('avatar_initials').notNull().default('LG'),
  jobTitle: text('job_title').notNull().default('Agency Owner'),
  isActive: boolean('is_active').notNull().default(true),
  lastLoginAt: timestamp('last_login_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const sessions = pgTable('sessions', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: timestamp('expires_at').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const passwordResets = pgTable('password_resets', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: timestamp('expires_at').notNull(),
  usedAt: timestamp('used_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const organizationMemberships = pgTable(
  'organization_memberships',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    role: text('role').notNull().default('OWNER'),
    modulePermissions: jsonb('module_permissions')
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    isEmployeeAssignment: boolean('is_employee_assignment').notNull().default(false),
    lastAccessedAt: timestamp('last_accessed_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('org_membership_org_user_idx').on(table.organizationId, table.userId),
  ],
);

export const businesses = pgTable('businesses', {
  id: serial('id').primaryKey(),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  ownerId: integer('owner_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  name: text('name').notNull(),
  industry: text('industry').notNull().default('Roofing'),
  website: text('website').notNull().default(''),
  phone: text('phone').notNull().default(''),
  email: text('email').notNull().default(''),
  gbpUrl: text('gbp_url').notNull().default(''),
  address: text('address').notNull().default(''),
  city: text('city').notNull().default(''),
  state: text('state').notNull().default(''),
  zip: text('zip').notNull().default(''),
  country: text('country').notNull().default('US'),
  status: text('status').notNull().default('PROSPECT'),
  priority: text('priority').notNull().default('MEDIUM'),
  outreachStatus: text('outreach_status').notNull().default('NEW'),
  leadSource: text('lead_source').notNull().default('Manual Entry'),
  auditNotes: text('audit_notes').notNull().default(''),
  notes: text('notes').notNull().default(''),
  tags: jsonb('tags').$type<string[]>().notNull().default([]),
  followUpAt: timestamp('follow_up_at'),
  isSample: boolean('is_sample').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const contacts = pgTable('contacts', {
  id: serial('id').primaryKey(),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  businessId: integer('business_id').references(() => businesses.id, {
    onDelete: 'set null',
  }),
  ownerId: integer('owner_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  firstName: text('first_name').notNull(),
  lastName: text('last_name').notNull().default(''),
  businessName: text('business_name').notNull().default(''),
  email: text('email').notNull().default(''),
  phone: text('phone').notNull().default(''),
  website: text('website').notNull().default(''),
  industry: text('industry').notNull().default('Roofing'),
  address: text('address').notNull().default(''),
  city: text('city').notNull().default(''),
  state: text('state').notNull().default(''),
  zip: text('zip').notNull().default(''),
  country: text('country').notNull().default('US'),
  leadSource: text('lead_source').notNull().default('Manual Entry'),
  status: text('status').notNull().default('NEW_LEAD'),
  notes: text('notes').notNull().default(''),
  tags: jsonb('tags').$type<string[]>().notNull().default([]),
  customFields: jsonb('custom_fields').$type<Record<string, string>>().notNull().default({}),
  emailConsent: boolean('email_consent').notNull().default(true),
  unsubscribedAt: timestamp('unsubscribed_at'),
  isSample: boolean('is_sample').notNull().default(false),
  lastContactedAt: timestamp('last_contacted_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const pipelineStages = pgTable('pipeline_stages', {
  id: serial('id').primaryKey(),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  position: integer('position').notNull().default(0),
  isWon: boolean('is_won').notNull().default(false),
  isLost: boolean('is_lost').notNull().default(false),
});

export const deals = pgTable('deals', {
  id: serial('id').primaryKey(),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  contactId: integer('contact_id').references(() => contacts.id, {
    onDelete: 'set null',
  }),
  businessId: integer('business_id').references(() => businesses.id, {
    onDelete: 'set null',
  }),
  stageId: integer('stage_id').references(() => pipelineStages.id, {
    onDelete: 'set null',
  }),
  ownerId: integer('owner_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  title: text('title').notNull(),
  valueCents: integer('value_cents').notNull().default(0),
  probability: integer('probability').notNull().default(25),
  status: text('status').notNull().default('OPEN'),
  notes: text('notes').notNull().default(''),
  expectedCloseDate: timestamp('expected_close_date'),
  closedAt: timestamp('closed_at'),
  onboardedAt: timestamp('onboarded_at'),
  isSample: boolean('is_sample').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const appointments = pgTable('appointments', {
  id: serial('id').primaryKey(),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  contactId: integer('contact_id').references(() => contacts.id, {
    onDelete: 'set null',
  }),
  hostUserId: integer('host_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  title: text('title').notNull(),
  appointmentType: text('appointment_type').notNull().default('GBP Discovery Call'),
  startsAt: timestamp('starts_at').notNull(),
  endsAt: timestamp('ends_at').notNull(),
  status: text('status').notNull().default('SCHEDULED'),
  notes: text('notes').notNull().default(''),
  meetingUrl: text('meeting_url').notNull().default(''),
  reminderMinutes: integer('reminder_minutes').notNull().default(30),
  followUpReminderAt: timestamp('follow_up_reminder_at'),
  isSample: boolean('is_sample').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const calendarSettings = pgTable('calendar_settings', {
  id: serial('id').primaryKey(),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  workingStartHour: integer('working_start_hour').notNull().default(9),
  workingEndHour: integer('working_end_hour').notNull().default(17),
  bufferMinutes: integer('buffer_minutes').notNull().default(15),
  maxBookingsPerDay: integer('max_bookings_per_day').notNull().default(8),
  workingDays: jsonb('working_days').$type<number[]>().notNull().default([1, 2, 3, 4, 5]),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const tasks = pgTable('tasks', {
  id: serial('id').primaryKey(),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  businessId: integer('business_id').references(() => businesses.id, {
    onDelete: 'set null',
  }),
  contactId: integer('contact_id').references(() => contacts.id, {
    onDelete: 'set null',
  }),
  dealId: integer('deal_id').references(() => deals.id, {
    onDelete: 'set null',
  }),
  assignedUserId: integer('assigned_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  title: text('title').notNull(),
  description: text('description').notNull().default(''),
  notes: text('notes').notNull().default(''),
  priority: text('priority').notNull().default('MEDIUM'),
  status: text('status').notNull().default('TODO'),
  recurrence: text('recurrence').notNull().default('NONE'),
  dueAt: timestamp('due_at'),
  completedAt: timestamp('completed_at'),
  isSample: boolean('is_sample').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const invoices = pgTable('invoices', {
  id: serial('id').primaryKey(),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  businessId: integer('business_id').references(() => businesses.id, {
    onDelete: 'set null',
  }),
  contactId: integer('contact_id').references(() => contacts.id, {
    onDelete: 'set null',
  }),
  invoiceNumber: text('invoice_number').notNull(),
  title: text('title').notNull(),
  amountCents: integer('amount_cents').notNull().default(0),
  isRecurring: boolean('is_recurring').notNull().default(false),
  status: text('status').notNull().default('SENT'),
  dueAt: timestamp('due_at'),
  paidAt: timestamp('paid_at'),
  isSample: boolean('is_sample').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const emailTemplates = pgTable('email_templates', {
  id: serial('id').primaryKey(),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  subject: text('subject').notNull(),
  body: text('body').notNull(),
  category: text('category').notNull().default('Outreach'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const emailSuppressions = pgTable(
  'email_suppressions',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    email: text('email').notNull(),
    reason: text('reason').notNull().default('UNSUBSCRIBED'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('email_suppressions_org_email_idx').on(table.organizationId, table.email),
  ],
);

export const campaigns = pgTable('campaigns', {
  id: serial('id').primaryKey(),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  templateId: integer('template_id').references(() => emailTemplates.id, {
    onDelete: 'set null',
  }),
  name: text('name').notNull(),
  subject: text('subject').notNull(),
  senderName: text('sender_name').notNull().default(''),
  senderEmail: text('sender_email').notNull().default(''),
  body: text('body').notNull().default(''),
  audienceFilter: jsonb('audience_filter').$type<Record<string, string>>().notNull().default({}),
  status: text('status').notNull().default('DRAFT'),
  deliveryProvider: text('delivery_provider').notNull().default('NONE'),
  deliveryNote: text('delivery_note').notNull().default(''),
  sentCount: integer('sent_count').notNull().default(0),
  openCount: integer('open_count').notNull().default(0),
  clickCount: integer('click_count').notNull().default(0),
  bounceCount: integer('bounce_count').notNull().default(0),
  unsubscribeCount: integer('unsubscribe_count').notNull().default(0),
  scheduledFor: timestamp('scheduled_for'),
  sentAt: timestamp('sent_at'),
  isSample: boolean('is_sample').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const reviews = pgTable('reviews', {
  id: serial('id').primaryKey(),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  businessId: integer('business_id').references(() => businesses.id, {
    onDelete: 'set null',
  }),
  reviewerName: text('reviewer_name').notNull(),
  rating: integer('rating').notNull().default(5),
  content: text('content').notNull().default(''),
  source: text('source').notNull().default('Manual Import'),
  responseStatus: text('response_status').notNull().default('PENDING'),
  replyText: text('reply_text').notNull().default(''),
  repliedAt: timestamp('replied_at'),
  reviewUrl: text('review_url').notNull().default(''),
  reviewedAt: timestamp('reviewed_at').defaultNow().notNull(),
  isSample: boolean('is_sample').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const conversations = pgTable('conversations', {
  id: serial('id').primaryKey(),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  contactId: integer('contact_id').references(() => contacts.id, {
    onDelete: 'set null',
  }),
  assignedUserId: integer('assigned_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  channel: text('channel').notNull().default('EMAIL'),
  subject: text('subject').notNull(),
  lastMessagePreview: text('last_message_preview').notNull().default(''),
  unreadCount: integer('unread_count').notNull().default(0),
  status: text('status').notNull().default('OPEN'),
  lastMessageAt: timestamp('last_message_at').defaultNow().notNull(),
  isSample: boolean('is_sample').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const messages = pgTable('messages', {
  id: serial('id').primaryKey(),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  conversationId: integer('conversation_id')
    .references(() => conversations.id, { onDelete: 'cascade' })
    .notNull(),
  senderUserId: integer('sender_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  channel: text('channel').notNull().default('EMAIL'),
  direction: text('direction').notNull().default('OUTBOUND'),
  body: text('body').notNull(),
  deliveryStatus: text('delivery_status').notNull().default('LOGGED_LOCAL'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const integrations = pgTable(
  'integrations',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    providerKey: text('provider_key').notNull(),
    displayName: text('display_name').notNull(),
    category: text('category').notNull(),
    status: text('status').notNull().default('NOT_CONNECTED'),
    config: jsonb('config').$type<Record<string, string | boolean>>().notNull().default({}),
    lastCheckedAt: timestamp('last_checked_at'),
    lastError: text('last_error').notNull().default(''),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('integrations_org_provider_idx').on(table.organizationId, table.providerKey),
  ],
);

export const notifications = pgTable('notifications', {
  id: serial('id').primaryKey(),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  userId: integer('user_id').references(() => users.id, {
    onDelete: 'cascade',
  }),
  title: text('title').notNull(),
  body: text('body').notNull().default(''),
  category: text('category').notNull().default('system'),
  isRead: boolean('is_read').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const activityLogs = pgTable('activity_logs', {
  id: serial('id').primaryKey(),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  userId: integer('user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  action: text('action').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id').notNull().default(''),
  summary: text('summary').notNull(),
  metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const workflows = pgTable('workflows', {
  id: serial('id').primaryKey(),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  triggerType: text('trigger_type').notNull().default('CONTACT_CREATED'),
  triggerConfig: jsonb('trigger_config').$type<Record<string, string>>().notNull().default({}),
  isActive: boolean('is_active').notNull().default(true),
  runCount: integer('run_count').notNull().default(0),
  lastRunAt: timestamp('last_run_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const workflowSteps = pgTable('workflow_steps', {
  id: serial('id').primaryKey(),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  workflowId: integer('workflow_id')
    .references(() => workflows.id, { onDelete: 'cascade' })
    .notNull(),
  position: integer('position').notNull().default(1),
  stepType: text('step_type').notNull(),
  config: jsonb('config').$type<Record<string, string | number | boolean>>().notNull().default({}),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const workflowRuns = pgTable('workflow_runs', {
  id: serial('id').primaryKey(),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  workflowId: integer('workflow_id')
    .references(() => workflows.id, { onDelete: 'cascade' })
    .notNull(),
  triggerEvent: text('trigger_event').notNull(),
  status: text('status').notNull().default('SUCCEEDED'),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
  stepResults: jsonb('step_results')
    .$type<
      Array<{
        stepId: number;
        stepType: string;
        status: string;
        summary: string;
        executedAt: string;
      }>
    >()
    .notNull()
    .default([]),
  errorMessage: text('error_message').notNull().default(''),
  executedAt: timestamp('executed_at').defaultNow().notNull(),
});

export const webhooks = pgTable('webhooks', {
  id: serial('id').primaryKey(),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  direction: text('direction').notNull().default('OUTGOING'),
  url: text('url').notNull().default(''),
  eventType: text('event_type').notNull().default('contact.created'),
  secretHash: text('secret_hash').notNull(),
  secretPrefix: text('secret_prefix').notNull(),
  encryptedSecret: text('encrypted_secret').notNull().default(''),
  isActive: boolean('is_active').notNull().default(true),
  lastTriggeredAt: timestamp('last_triggered_at'),
  lastStatusCode: integer('last_status_code'),
  lastError: text('last_error').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const webhookReceipts = pgTable(
  'webhook_receipts',
  {
    id: serial('id').primaryKey(),
    provider: text('provider').notNull(),
    eventKey: text('event_key').notNull(),
    organizationId: integer('organization_id').references(() => organizations.id, {
      onDelete: 'cascade',
    }),
    webhookId: integer('webhook_id').references(() => webhooks.id, {
      onDelete: 'cascade',
    }),
    receivedAt: timestamp('received_at').defaultNow().notNull(),
    expiresAt: timestamp('expires_at').notNull(),
  },
  (table) => [
    uniqueIndex('webhook_receipts_provider_event_idx').on(table.provider, table.eventKey),
  ],
);

export const gbpProfiles = pgTable('gbp_profiles', {
  id: serial('id').primaryKey(),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  businessId: integer('business_id').references(() => businesses.id, {
    onDelete: 'set null',
  }),
  businessName: text('business_name').notNull(),
  primaryCategory: text('primary_category').notNull().default('Roofing contractor'),
  secondaryCategories: jsonb('secondary_categories').$type<string[]>().notNull().default([]),
  serviceAreas: jsonb('service_areas').$type<string[]>().notNull().default([]),
  phone: text('phone').notNull().default(''),
  website: text('website').notNull().default(''),
  address: text('address').notNull().default(''),
  city: text('city').notNull().default(''),
  state: text('state').notNull().default(''),
  zip: text('zip').notNull().default(''),
  hoursSummary: text('hours_summary').notNull().default(''),
  gbpListingUrl: text('gbp_listing_url').notNull().default(''),
  completenessScore: integer('completeness_score').notNull().default(0),
  reviewCount: integer('review_count').notNull().default(0),
  averageRating: text('average_rating').notNull().default('0.0'),
  photosCount: integer('photos_count').notNull().default(0),
  postsLast30Days: integer('posts_last_30_days').notNull().default(0),
  verificationStatus: text('verification_status').notNull().default('LOCAL_AUDIT_ONLY'),
  lastAuditedAt: timestamp('last_audited_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const gbpAudits = pgTable('gbp_audits', {
  id: serial('id').primaryKey(),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  gbpProfileId: integer('gbp_profile_id')
    .references(() => gbpProfiles.id, { onDelete: 'cascade' })
    .notNull(),
  auditorUserId: integer('auditor_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  overallScore: integer('overall_score').notNull().default(0),
  checklist: jsonb('checklist')
    .$type<
      Array<{
        key: string;
        label: string;
        category: string;
        passed: boolean;
        weight: number;
        recommendation: string;
      }>
    >()
    .notNull()
    .default([]),
  summary: text('summary').notNull().default(''),
  actionPlanTasksCreated: integer('action_plan_tasks_created').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const reviewCampaigns = pgTable('review_campaigns', {
  id: serial('id').primaryKey(),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  businessId: integer('business_id').references(() => businesses.id, {
    onDelete: 'set null',
  }),
  name: text('name').notNull(),
  reviewLinkUrl: text('review_link_url').notNull().default(''),
  messageTemplate: text('message_template').notNull(),
  requestsLogged: integer('requests_logged').notNull().default(0),
  status: text('status').notNull().default('ACTIVE'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const forms = pgTable('forms', {
  id: serial('id').primaryKey(),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  businessId: integer('business_id').references(() => businesses.id, {
    onDelete: 'set null',
  }),
  name: text('name').notNull(),
  formType: text('form_type').notNull().default('LEAD_FORM'),
  description: text('description').notNull().default(''),
  submitLabel: text('submit_label').notNull().default('Request Free Quote'),
  thankYouMessage: text('thank_you_message')
    .notNull()
    .default('Thank you! Our team received your request and will follow up shortly.'),
  fields: jsonb('fields')
    .$type<
      Array<{
        name: string;
        label: string;
        type: 'text' | 'email' | 'phone' | 'textarea' | 'select';
        required: boolean;
        options?: string[];
      }>
    >()
    .notNull()
    .default([]),
  isActive: boolean('is_active').notNull().default(true),
  submissionCount: integer('submission_count').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const landingPages = pgTable(
  'landing_pages',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    businessId: integer('business_id').references(() => businesses.id, {
      onDelete: 'set null',
    }),
    formId: integer('form_id').references(() => forms.id, {
      onDelete: 'set null',
    }),
    title: text('title').notNull(),
    slug: text('slug').notNull(),
    industry: text('industry').notNull().default('Roofing'),
    headline: text('headline').notNull(),
    subheadline: text('subheadline').notNull().default(''),
    ctaLabel: text('cta_label').notNull().default('Get Your Free Estimate'),
    phone: text('phone').notNull().default(''),
    sections: jsonb('sections')
      .$type<
        Array<{
          type:
            | 'services'
            | 'proof'
            | 'faq'
            | 'cta'
            | 'features'
            | 'steps'
            | 'reviews'
            | 'trust_bar';
          heading: string;
          body: string;
          items?: string[];
        }>
      >()
      .notNull()
      .default([]),
    status: text('status').notNull().default('DRAFT'),
    viewsCount: integer('views_count').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('landing_pages_org_slug_idx').on(table.organizationId, table.slug)],
);

export const formSubmissions = pgTable('form_submissions', {
  id: serial('id').primaryKey(),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  formId: integer('form_id')
    .references(() => forms.id, { onDelete: 'cascade' })
    .notNull(),
  contactId: integer('contact_id').references(() => contacts.id, {
    onDelete: 'set null',
  }),
  submitterName: text('submitter_name').notNull().default(''),
  submitterEmail: text('submitter_email').notNull().default(''),
  submitterPhone: text('submitter_phone').notNull().default(''),
  answers: jsonb('answers').$type<Record<string, string>>().notNull().default({}),
  sourceSlug: text('source_slug').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const clientPortalAccess = pgTable('client_portal_access', {
  id: serial('id').primaryKey(),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  businessId: integer('business_id')
    .references(() => businesses.id, { onDelete: 'cascade' })
    .notNull(),
  label: text('label').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  tokenPrefix: text('token_prefix').notNull(),
  isActive: boolean('is_active').notNull().default(true),
  lastAccessedAt: timestamp('last_accessed_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const servicePackages = pgTable('service_packages', {
  id: serial('id').primaryKey(),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  priceCents: integer('price_cents').notNull().default(0),
  billingInterval: text('billing_interval').notNull().default('MONTHLY'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const socialPosts = pgTable('social_posts', {
  id: serial('id').primaryKey(),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  businessId: integer('business_id').references(() => businesses.id, {
    onDelete: 'set null',
  }),
  platform: text('platform').notNull().default('GOOGLE_BUSINESS_PROFILE'),
  title: text('title').notNull(),
  content: text('content').notNull(),
  hashtags: text('hashtags').notNull().default(''),
  mediaNote: text('media_note').notNull().default(''),
  status: text('status').notNull().default('DRAFT'),
  scheduledFor: timestamp('scheduled_for'),
  publishedAt: timestamp('published_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const aiRuns = pgTable('ai_runs', {
  id: serial('id').primaryKey(),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  businessId: integer('business_id').references(() => businesses.id, {
    onDelete: 'set null',
  }),
  userId: integer('user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  taskType: text('task_type').notNull().default('AGENCY_CHAT'),
  prompt: text('prompt').notNull(),
  responseText: text('response_text').notNull().default(''),
  provider: text('provider').notNull().default('OLLAMA'),
  model: text('model').notNull().default('qwen3:4b'),
  status: text('status').notNull().default('SUCCEEDED'),
  durationMs: integer('duration_ms').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const aiConversations = pgTable('ai_conversations', {
  id: serial('id').primaryKey(),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  userId: integer('user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  businessId: integer('business_id').references(() => businesses.id, {
    onDelete: 'set null',
  }),
  title: text('title').notNull().default('New AI Employee Task'),
  model: text('model').notNull().default('qwen3:4b'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const aiMessages = pgTable('ai_messages', {
  id: serial('id').primaryKey(),
  conversationId: integer('conversation_id')
    .references(() => aiConversations.id, { onDelete: 'cascade' })
    .notNull(),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  role: text('role').notNull().default('user'), // user | assistant | system
  content: text('content').notNull().default(''),
  reasoning: text('reasoning').notNull().default(''),
  planJson: jsonb('plan_json')
    .$type<
      Array<{
        id: string;
        title: string;
        toolName: string;
        status: 'pending' | 'running' | 'completed' | 'awaiting_approval' | 'failed' | 'rejected' | 'skipped';
        summary?: string;
      }>
    >()
    .notNull()
    .default([]),
  status: text('status').notNull().default('COMPLETED'), // COMPLETED | AWAITING_APPROVAL | NEEDS_INFO | FAILED | CANCELLED
  model: text('model').notNull().default('qwen3:4b'),
  durationMs: integer('duration_ms').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const aiToolExecutions = pgTable('ai_tool_executions', {
  id: serial('id').primaryKey(),
  conversationId: integer('conversation_id')
    .references(() => aiConversations.id, { onDelete: 'cascade' })
    .notNull(),
  messageId: integer('message_id').references(() => aiMessages.id, {
    onDelete: 'set null',
  }),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  userId: integer('user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  toolName: text('tool_name').notNull(),
  argumentsJson: jsonb('arguments_json').$type<Record<string, unknown>>().notNull().default({}),
  requiresApproval: boolean('requires_approval').notNull().default(false),
  approvalStatus: text('approval_status').notNull().default('NOT_REQUIRED'), // NOT_REQUIRED | PENDING | APPROVED | REJECTED | EXECUTED | FAILED | CANCELLED
  approvalSummary: text('approval_summary').notNull().default(''),
  resultJson: jsonb('result_json').$type<Record<string, unknown>>().notNull().default({}),
  error: text('error').notNull().default(''),
  durationMs: integer('duration_ms').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  executedAt: timestamp('executed_at'),
});

export const paymentTransactions = pgTable('payment_transactions', {
  id: serial('id').primaryKey(),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  invoiceId: integer('invoice_id').references(() => invoices.id, {
    onDelete: 'set null',
  }),
  businessId: integer('business_id').references(() => businesses.id, {
    onDelete: 'set null',
  }),
  contactId: integer('contact_id').references(() => contacts.id, {
    onDelete: 'set null',
  }),
  provider: text('provider').notNull().default('PAYSTACK'),
  reference: text('reference').notNull().unique(),
  amountCents: integer('amount_cents').notNull(),
  currency: text('currency').notNull().default('USD'),
  channel: text('channel').notNull().default('card'),
  status: text('status').notNull().default('PENDING'),
  customerEmail: text('customer_email').notNull().default(''),
  metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const websites = pgTable(
  'websites',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    businessId: integer('business_id').references(() => businesses.id, {
      onDelete: 'set null',
    }),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    industry: text('industry').notNull().default('Roofing'),
    designConcept: text('design_concept').notNull().default('modern_minimal'),
    status: text('status').notNull().default('DRAFT'),
    customDomain: text('custom_domain').notNull().default(''),
    sslStatus: text('ssl_status').notNull().default('NONE'),
    designTokens: jsonb('design_tokens')
      .$type<import('../types/website-studio.ts').DesignTokens>()
      .notNull(),
    navigation: jsonb('navigation')
      .$type<import('../types/website-studio.ts').WebsiteNavItem[]>()
      .notNull()
      .default([]),
    footerConfig: jsonb('footer_config')
      .$type<import('../types/website-studio.ts').WebsiteFooterConfig>()
      .notNull(),
    seoDefaults: jsonb('seo_defaults')
      .$type<import('../types/website-studio.ts').WebsiteSeoDefaults>()
      .notNull(),
    publishedAt: timestamp('published_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('websites_org_slug_idx').on(table.organizationId, table.slug)],
);

export const websitePages = pgTable(
  'website_pages',
  {
    id: serial('id').primaryKey(),
    websiteId: integer('website_id')
      .references(() => websites.id, { onDelete: 'cascade' })
      .notNull(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    formId: integer('form_id').references(() => forms.id, {
      onDelete: 'set null',
    }),
    pageType: text('page_type').notNull().default('HOME'),
    title: text('title').notNull(),
    slug: text('slug').notNull(),
    isHomePage: boolean('is_home_page').notNull().default(false),
    sortOrder: integer('sort_order').notNull().default(0),
    seo: jsonb('seo')
      .$type<import('../types/website-studio.ts').PageSeoConfig>()
      .notNull(),
    sections: jsonb('sections')
      .$type<import('../types/website-studio.ts').StudioSection[]>()
      .notNull()
      .default([]),
    status: text('status').notNull().default('DRAFT'),
    viewsCount: integer('views_count').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('website_pages_site_slug_idx').on(table.websiteId, table.slug)],
);

export const websiteMedia = pgTable('website_media', {
  id: serial('id').primaryKey(),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  websiteId: integer('website_id').references(() => websites.id, {
    onDelete: 'set null',
  }),
  title: text('title').notNull(),
  altText: text('alt_text').notNull().default(''),
  category: text('category').notNull().default('General'),
  mimeType: text('mime_type').notNull().default('image/jpeg'),
  width: integer('width').notNull().default(1200),
  height: integer('height').notNull().default(800),
  aspectRatio: text('aspect_ratio').notNull().default('16:9'),
  url: text('url').notNull(),
  sourceType: text('source_type').notNull().default('CLIENT_UPLOAD'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const googleAdsAccounts = pgTable(
  'google_ads_accounts',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    businessId: integer('business_id').references(() => businesses.id, {
      onDelete: 'set null',
    }),
    customerId: text('customer_id').notNull(),
    loginCustomerId: text('login_customer_id').notNull().default(''),
    accountName: text('account_name').notNull(),
    currencyCode: text('currency_code').notNull().default('USD'),
    timeZone: text('time_zone').notNull().default('America/New_York'),
    monthlyBudgetCents: integer('monthly_budget_cents').notNull().default(0),
    status: text('status').notNull().default('LINKED'),
    lastSyncedAt: timestamp('last_synced_at'),
    syncError: text('sync_error').notNull().default(''),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('google_ads_accounts_org_customer_idx').on(
      table.organizationId,
      table.customerId,
    ),
  ],
);

export const googleAdsCampaigns = pgTable('google_ads_campaigns', {
  id: serial('id').primaryKey(),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  googleAdsAccountId: integer('google_ads_account_id')
    .references(() => googleAdsAccounts.id, { onDelete: 'cascade' })
    .notNull(),
  businessId: integer('business_id').references(() => businesses.id, {
    onDelete: 'set null',
  }),
  externalCampaignId: text('external_campaign_id').notNull().default(''),
  name: text('name').notNull(),
  campaignType: text('campaign_type').notNull().default('LOCAL_SEARCH'),
  status: text('status').notNull().default('DRAFT'),
  dailyBudgetCents: integer('daily_budget_cents').notNull().default(5000),
  targetLocation: text('target_location').notNull().default(''),
  targetRadiusMiles: integer('target_radius_miles').notNull().default(25),
  keywords: jsonb('keywords').$type<string[]>().notNull().default([]),
  landingUrl: text('landing_url').notNull().default(''),
  utmCampaign: text('utm_campaign').notNull().default(''),
  impressions: integer('impressions').notNull().default(0),
  clicks: integer('clicks').notNull().default(0),
  costCents: integer('cost_cents').notNull().default(0),
  conversions: integer('conversions').notNull().default(0),
  conversionValueCents: integer('conversion_value_cents').notNull().default(0),
  phoneCalls: integer('phone_calls').notNull().default(0),
  directionClicks: integer('direction_clicks').notNull().default(0),
  lastSyncedAt: timestamp('last_synced_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const organizationsRelations = relations(organizations, ({ many }) => ({
  memberships: many(organizationMemberships),
  contacts: many(contacts),
  businesses: many(businesses),
  deals: many(deals),
  integrations: many(integrations),
}));

export const usersRelations = relations(users, ({ many }) => ({
  memberships: many(organizationMemberships),
}));

export const organizationMembershipsRelations = relations(
  organizationMemberships,
  ({ one }) => ({
    organization: one(organizations, {
      fields: [organizationMemberships.organizationId],
      references: [organizations.id],
    }),
    user: one(users, {
      fields: [organizationMemberships.userId],
      references: [users.id],
    }),
  }),
);

import { and, desc, eq, inArray } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  activityLogs,
  appointments,
  businesses,
  campaigns,
  contacts,
  conversations,
  deals,
  integrations,
  invoices,
  notifications,
  organizationMemberships,
  organizations,
  pipelineStages,
  reviews,
  tasks,
} from '../db/schema.ts';
import {
  DEFAULT_ENABLED_MODULES,
  isAgencyAdminRole,
  normalizeEnabledModules,
} from './security.ts';

const DEFAULT_PIPELINE_STAGES = [
  { name: 'New Lead', position: 1, isWon: false, isLost: false },
  { name: 'Researching', position: 2, isWon: false, isLost: false },
  { name: 'Contacted', position: 3, isWon: false, isLost: false },
  { name: 'Replied', position: 4, isWon: false, isLost: false },
  { name: 'Interested', position: 5, isWon: false, isLost: false },
  { name: 'Audit Sent', position: 6, isWon: false, isLost: false },
  { name: 'Meeting Booked', position: 7, isWon: false, isLost: false },
  { name: 'Proposal Sent', position: 8, isWon: false, isLost: false },
  { name: 'Negotiation', position: 9, isWon: false, isLost: false },
  { name: 'Won', position: 10, isWon: true, isLost: false },
  { name: 'Lost', position: 11, isWon: false, isLost: true },
];

const DEFAULT_INTEGRATIONS = [
  {
    providerKey: 'email_mailpit',
    displayName: 'Mailpit Local SMTP',
    category: 'Email Delivery (Free Dev)',
    status: 'NOT_CONNECTED',
  },
  {
    providerKey: 'email_smtp',
    displayName: 'Custom SMTP Provider',
    category: 'Email Delivery',
    status: 'NOT_CONNECTED',
  },
  {
    providerKey: 'google_gbp',
    displayName: 'Google Business Profile API',
    category: 'Google Integrations',
    status: 'NEEDS_AUTH',
  },
  {
    providerKey: 'google_ads',
    displayName: 'Google Ads API',
    category: 'Google Integrations',
    status: 'NEEDS_AUTH',
  },
  {
    providerKey: 'google_calendar',
    displayName: 'Google Calendar',
    category: 'Scheduling',
    status: 'NEEDS_AUTH',
  },
  {
    providerKey: 'stripe',
    displayName: 'Stripe Billing',
    category: 'Payments',
    status: 'NOT_CONNECTED',
  },
  {
    providerKey: 'n8n',
    displayName: 'n8n Community Edition',
    category: 'Automation Engine',
    status: 'NOT_CONNECTED',
  },
  {
    providerKey: 'ai_assistant',
    displayName: 'Ollama Local AI (qwen3:4b)',
    category: 'AI Provider',
    status: 'NOT_CONNECTED',
  },
  {
    providerKey: 'twilio_sms',
    displayName: 'SMS / Telephony Provider',
    category: 'Conversations',
    status: 'NOT_CONNECTED',
  },
];

export function makeSlug(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
  const suffix = Math.random().toString(36).slice(2, 7);
  return `${base || 'agency'}-${suffix}`;
}

export interface ProvisionOrgOptions {
  accountType?: 'AGENCY' | 'SUB_ACCOUNT';
  parentAgencyId?: number | null;
  industryFocus?: string;
  website?: string;
  phone?: string;
  email?: string;
  address?: string;
  city?: string;
  state?: string;
  primaryContactName?: string;
  primaryContactEmail?: string;
  notes?: string;
  brandColor?: string;
  timezone?: string;
  enabledModules?: Record<string, boolean>;
  skipCreatorMembership?: boolean;
  actorUserId?: number | null;
}

export async function provisionOrganizationForUser(
  userId: number,
  orgName: string,
  role: string = 'OWNER',
  options: ProvisionOrgOptions = {},
) {
  const accountType = options.accountType ?? 'AGENCY';
  const enabledModules = normalizeEnabledModules(
    options.enabledModules ?? DEFAULT_ENABLED_MODULES,
  );

  const [org] = await db
    .insert(organizations)
    .values({
      name: orgName.trim() || (accountType === 'SUB_ACCOUNT' ? 'Client Sub-Account' : 'My Local Agency'),
      slug: makeSlug(orgName),
      accountType,
      parentAgencyId: options.parentAgencyId ?? null,
      status: 'ACTIVE',
      industryFocus:
        options.industryFocus?.trim() ||
        'Home Services (Roofing, Plumbing, HVAC, Electrical, Dental)',
      website: options.website ?? '',
      phone: options.phone ?? '',
      email: options.email ?? '',
      address: options.address ?? '',
      city: options.city ?? '',
      state: options.state ?? '',
      primaryContactName: options.primaryContactName ?? '',
      primaryContactEmail: options.primaryContactEmail ?? '',
      notes: options.notes ?? '',
      enabledModules,
      brandColor: options.brandColor ?? '#1d4ed8',
      timezone: options.timezone ?? 'America/New_York',
    })
    .returning();

  if (!options.skipCreatorMembership) {
    await db.insert(organizationMemberships).values({
      organizationId: org.id,
      userId,
      role,
      lastAccessedAt: new Date(),
    });
  }

  await db.insert(pipelineStages).values(
    DEFAULT_PIPELINE_STAGES.map((stage) => ({
      organizationId: org.id,
      ...stage,
    })),
  );

  await db.insert(integrations).values(
    DEFAULT_INTEGRATIONS.map((item) => ({
      organizationId: org.id,
      ...item,
      config: {},
      lastCheckedAt: item.status === 'CONNECTED' ? new Date() : null,
    })),
  );

  await db.insert(notifications).values({
    organizationId: org.id,
    userId: options.actorUserId ?? userId,
    title: accountType === 'SUB_ACCOUNT' ? 'Client sub-account initialized' : 'Workspace initialized',
    body:
      accountType === 'SUB_ACCOUNT'
        ? `${org.name} sub-account is provisioned with isolated CRM, pipelines, and client modules.`
        : `${org.name} is ready. Configure your agency profile or manage client sub-accounts.`,
    category: 'system',
  });

  await db.insert(activityLogs).values({
    organizationId: org.id,
    userId: options.actorUserId ?? userId,
    action: accountType === 'SUB_ACCOUNT' ? 'sub_account.created' : 'organization.created',
    entityType: 'organization',
    entityId: String(org.id),
    summary:
      accountType === 'SUB_ACCOUNT'
        ? `Created client sub-account "${org.name}"`
        : `Created workspace "${org.name}"`,
    metadata: { role, accountType, parentAgencyId: options.parentAgencyId ?? null },
  });

  return org;
}

export async function getUserOrganizations(userId: number) {
  const directRows = await db
    .select({
      id: organizations.id,
      name: organizations.name,
      slug: organizations.slug,
      accountType: organizations.accountType,
      parentAgencyId: organizations.parentAgencyId,
      status: organizations.status,
      industryFocus: organizations.industryFocus,
      website: organizations.website,
      phone: organizations.phone,
      email: organizations.email,
      address: organizations.address,
      city: organizations.city,
      state: organizations.state,
      primaryContactName: organizations.primaryContactName,
      primaryContactEmail: organizations.primaryContactEmail,
      notes: organizations.notes,
      enabledModules: organizations.enabledModules,
      brandColor: organizations.brandColor,
      timezone: organizations.timezone,
      role: organizationMemberships.role,
      modulePermissions: organizationMemberships.modulePermissions,
      isEmployeeAssignment: organizationMemberships.isEmployeeAssignment,
      lastAccessedAt: organizationMemberships.lastAccessedAt,
      createdAt: organizations.createdAt,
    })
    .from(organizationMemberships)
    .innerJoin(organizations, eq(organizationMemberships.organizationId, organizations.id))
    .where(eq(organizationMemberships.userId, userId));

  const seenIds = new Set(directRows.map((r) => r.id));
  const adminAgencyRows = directRows.filter(
    (r) => r.accountType === 'AGENCY' && isAgencyAdminRole(r.role),
  );

  const supervisedSubAccounts: typeof directRows = [];
  if (adminAgencyRows.length > 0) {
    const agencyIds = adminAgencyRows.map((a) => a.id);
    const agencyRoleMap = new Map(adminAgencyRows.map((a) => [a.id, a.role]));
    const childOrgs = await db
      .select()
      .from(organizations)
      .where(
        and(
          eq(organizations.accountType, 'SUB_ACCOUNT'),
          inArray(organizations.parentAgencyId, agencyIds),
        ),
      )
      .orderBy(desc(organizations.updatedAt));

    for (const child of childOrgs) {
      if (seenIds.has(child.id)) continue;
      seenIds.add(child.id);
      const parentRole = (child.parentAgencyId ? agencyRoleMap.get(child.parentAgencyId) : null) ?? 'AGENCY_ADMIN';
      supervisedSubAccounts.push({
        id: child.id,
        name: child.name,
        slug: child.slug,
        accountType: child.accountType,
        parentAgencyId: child.parentAgencyId,
        status: child.status,
        industryFocus: child.industryFocus,
        website: child.website,
        phone: child.phone,
        email: child.email,
        address: child.address,
        city: child.city,
        state: child.state,
        primaryContactName: child.primaryContactName,
        primaryContactEmail: child.primaryContactEmail,
        notes: child.notes,
        enabledModules: normalizeEnabledModules(child.enabledModules),
        brandColor: child.brandColor,
        timezone: child.timezone,
        role: parentRole,
        modulePermissions: {},
        isEmployeeAssignment: false,
        lastAccessedAt: null,
        createdAt: child.createdAt,
      });
    }
  }

  return [...directRows, ...supervisedSubAccounts].map((row) => ({
    ...row,
    enabledModules: normalizeEnabledModules(row.enabledModules),
  }));
}

export async function getMembershipForOrg(userId: number, organizationId: number) {
  const rows = await db
    .select({
      membershipId: organizationMemberships.id,
      role: organizationMemberships.role,
      modulePermissions: organizationMemberships.modulePermissions,
      isEmployeeAssignment: organizationMemberships.isEmployeeAssignment,
      lastAccessedAt: organizationMemberships.lastAccessedAt,
      organization: organizations,
    })
    .from(organizationMemberships)
    .innerJoin(organizations, eq(organizationMemberships.organizationId, organizations.id))
    .where(
      and(
        eq(organizationMemberships.userId, userId),
        eq(organizationMemberships.organizationId, organizationId),
      ),
    )
    .limit(1);

  if (rows[0]) {
    let isAgencySupervisor =
      rows[0].organization.accountType === 'AGENCY' && isAgencyAdminRole(rows[0].role);

    if (
      !isAgencySupervisor &&
      rows[0].organization.accountType === 'SUB_ACCOUNT' &&
      rows[0].organization.parentAgencyId
    ) {
      const parentRows = await db
        .select({ role: organizationMemberships.role })
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.userId, userId),
            eq(organizationMemberships.organizationId, rows[0].organization.parentAgencyId),
          ),
        )
        .limit(1);
      if (parentRows[0] && isAgencyAdminRole(parentRows[0].role)) {
        isAgencySupervisor = true;
      }
    }

    return {
      ...rows[0],
      isAgencySupervisor,
    };
  }

  // Check if user is an Agency Owner/Admin of the sub-account's parent agency
  const [targetOrg] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);

  if (targetOrg && targetOrg.accountType === 'SUB_ACCOUNT' && targetOrg.parentAgencyId) {
    const parentRows = await db
      .select({
        membershipId: organizationMemberships.id,
        role: organizationMemberships.role,
        modulePermissions: organizationMemberships.modulePermissions,
        isEmployeeAssignment: organizationMemberships.isEmployeeAssignment,
        lastAccessedAt: organizationMemberships.lastAccessedAt,
      })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.userId, userId),
          eq(organizationMemberships.organizationId, targetOrg.parentAgencyId),
        ),
      )
      .limit(1);

    if (parentRows[0] && isAgencyAdminRole(parentRows[0].role)) {
      return {
        membershipId: parentRows[0].membershipId,
        role: parentRows[0].role,
        modulePermissions: {},
        isEmployeeAssignment: false,
        lastAccessedAt: parentRows[0].lastAccessedAt,
        organization: targetOrg,
        isAgencySupervisor: true,
      };
    }
  }

  return null;
}

export async function touchOrganizationAccess(userId: number, organizationId: number) {
  await db
    .update(organizationMemberships)
    .set({ lastAccessedAt: new Date() })
    .where(
      and(
        eq(organizationMemberships.userId, userId),
        eq(organizationMemberships.organizationId, organizationId),
      ),
    );
}

export async function logActivity(params: {
  organizationId: number;
  userId?: number | null;
  action: string;
  entityType: string;
  entityId?: string;
  summary: string;
  metadata?: Record<string, unknown>;
}) {
  await db.insert(activityLogs).values({
    organizationId: params.organizationId,
    userId: params.userId ?? null,
    action: params.action,
    entityType: params.entityType,
    entityId: params.entityId ?? '',
    summary: params.summary,
    metadata: params.metadata ?? {},
  });
}

export async function seedSampleAgencyData(organizationId: number, userId: number) {
  const existing = await db
    .select({ id: contacts.id })
    .from(contacts)
    .where(and(eq(contacts.organizationId, organizationId), eq(contacts.isSample, true)))
    .limit(1);

  if (existing.length > 0) {
    return { alreadySeeded: true };
  }

  const now = new Date();
  const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000);
  const daysAhead = (days: number) => new Date(now.getTime() + days * 86_400_000);

  const insertedBusinesses = await db
    .insert(businesses)
    .values([
      {
        organizationId,
        name: 'Summit Ridge Roofing LLC',
        industry: 'Roofing',
        website: 'https://summitridgeroofing-example.com',
        phone: '(512) 555-0142',
        email: 'estimate@summitridgeroofing-example.com',
        city: 'Austin',
        state: 'TX',
        zip: '78704',
        status: 'ACTIVE_CLIENT',
        isSample: true,
        createdAt: daysAgo(24),
      },
      {
        organizationId,
        name: 'Copperline Plumbing & Drain',
        industry: 'Plumbing',
        website: 'https://copperlineplumbing-example.com',
        phone: '(602) 555-0188',
        email: 'dispatch@copperlineplumbing-example.com',
        city: 'Phoenix',
        state: 'AZ',
        zip: '85016',
        status: 'ACTIVE_CLIENT',
        isSample: true,
        createdAt: daysAgo(18),
      },
      {
        organizationId,
        name: 'AirTrust HVAC Services',
        industry: 'HVAC',
        website: 'https://airtrusthvac-example.com',
        phone: '(720) 555-0194',
        email: 'service@airtrusthvac-example.com',
        city: 'Denver',
        state: 'CO',
        zip: '80205',
        status: 'PROSPECT',
        isSample: true,
        createdAt: daysAgo(5),
      },
      {
        organizationId,
        name: 'Brightside Family Dental',
        industry: 'Dental',
        website: 'https://brightsidedental-example.com',
        phone: '(615) 555-0117',
        email: 'frontdesk@brightsidedental-example.com',
        city: 'Nashville',
        state: 'TN',
        zip: '37203',
        status: 'PROSPECT',
        isSample: true,
        createdAt: daysAgo(2),
      },
      {
        organizationId,
        name: 'VoltGuard Electrical Co.',
        industry: 'Electrical',
        website: '',
        phone: '(704) 555-0165',
        email: 'quotes@voltguardelectrical-example.com',
        city: 'Charlotte',
        state: 'NC',
        zip: '28202',
        status: 'PROSPECT',
        isSample: true,
        createdAt: daysAgo(1),
      },
    ])
    .returning();

  const insertedContacts = await db
    .insert(contacts)
    .values([
      {
        organizationId,
        businessId: insertedBusinesses[0].id,
        ownerId: userId,
        firstName: 'Marcus',
        lastName: 'Vance',
        businessName: 'Summit Ridge Roofing LLC',
        email: 'marcus@summitridgeroofing-example.com',
        phone: '(512) 555-0142',
        industry: 'Roofing',
        city: 'Austin',
        state: 'TX',
        leadSource: 'Local Directory Audit',
        status: 'ACTIVE_CLIENT',
        tags: ['Sample', 'GBP Retainer', 'Roofing'],
        isSample: true,
        createdAt: daysAgo(24),
        lastContactedAt: daysAgo(1),
      },
      {
        organizationId,
        businessId: insertedBusinesses[1].id,
        ownerId: userId,
        firstName: 'Elena',
        lastName: 'Morales',
        businessName: 'Copperline Plumbing & Drain',
        email: 'elena@copperlineplumbing-example.com',
        phone: '(602) 555-0188',
        industry: 'Plumbing',
        city: 'Phoenix',
        state: 'AZ',
        leadSource: 'Referral',
        status: 'ACTIVE_CLIENT',
        tags: ['Sample', 'Local SEO', 'Plumbing'],
        isSample: true,
        createdAt: daysAgo(18),
        lastContactedAt: daysAgo(2),
      },
      {
        organizationId,
        businessId: insertedBusinesses[2].id,
        ownerId: userId,
        firstName: 'Derek',
        lastName: 'Holloway',
        businessName: 'AirTrust HVAC Services',
        email: 'derek@airtrusthvac-example.com',
        phone: '(720) 555-0194',
        industry: 'HVAC',
        city: 'Denver',
        state: 'CO',
        leadSource: 'Cold Email Outreach',
        status: 'QUALIFIED',
        tags: ['Sample', 'Audit Sent', 'HVAC'],
        isSample: true,
        createdAt: daysAgo(5),
        lastContactedAt: daysAgo(1),
      },
      {
        organizationId,
        businessId: insertedBusinesses[3].id,
        ownerId: userId,
        firstName: 'Dr. Hannah',
        lastName: 'Kim',
        businessName: 'Brightside Family Dental',
        email: 'hkim@brightsidedental-example.com',
        phone: '(615) 555-0117',
        industry: 'Dental',
        city: 'Nashville',
        state: 'TN',
        leadSource: 'Inbound Website Form',
        status: 'QUALIFIED',
        tags: ['Sample', 'Reputation', 'Dental'],
        isSample: true,
        createdAt: daysAgo(2),
      },
      {
        organizationId,
        businessId: insertedBusinesses[4].id,
        ownerId: userId,
        firstName: 'Trevor',
        lastName: 'Cole',
        businessName: 'VoltGuard Electrical Co.',
        email: 'trevor@voltguardelectrical-example.com',
        phone: '(704) 555-0165',
        industry: 'Electrical',
        city: 'Charlotte',
        state: 'NC',
        leadSource: 'CSV Import',
        status: 'NEW_LEAD',
        tags: ['Sample', 'No Website', 'Electrical'],
        isSample: true,
        createdAt: daysAgo(0),
      },
    ])
    .returning();

  const stages = await db
    .select()
    .from(pipelineStages)
    .where(eq(pipelineStages.organizationId, organizationId));

  const stageByName = (name: string) =>
    stages.find((s) => s.name === name)?.id ?? stages[0]?.id ?? null;

  await db.insert(deals).values([
    {
      organizationId,
      contactId: insertedContacts[0].id,
      businessId: insertedBusinesses[0].id,
      stageId: stageByName('Won'),
      ownerId: userId,
      title: 'Summit Ridge — GBP + Local SEO Retainer (Sample)',
      valueCents: 250_000,
      probability: 100,
      status: 'WON',
      closedAt: daysAgo(14),
      isSample: true,
      createdAt: daysAgo(22),
    },
    {
      organizationId,
      contactId: insertedContacts[1].id,
      businessId: insertedBusinesses[1].id,
      stageId: stageByName('Won'),
      ownerId: userId,
      title: 'Copperline — Reputation & Lead Funnel (Sample)',
      valueCents: 180_000,
      probability: 100,
      status: 'WON',
      closedAt: daysAgo(9),
      isSample: true,
      createdAt: daysAgo(16),
    },
    {
      organizationId,
      contactId: insertedContacts[2].id,
      businessId: insertedBusinesses[2].id,
      stageId: stageByName('Proposal Sent'),
      ownerId: userId,
      title: 'AirTrust HVAC — Seasonal Lead Engine (Sample)',
      valueCents: 320_000,
      probability: 70,
      status: 'OPEN',
      expectedCloseDate: daysAhead(6),
      isSample: true,
      createdAt: daysAgo(4),
    },
    {
      organizationId,
      contactId: insertedContacts[3].id,
      businessId: insertedBusinesses[3].id,
      stageId: stageByName('Meeting Booked'),
      ownerId: userId,
      title: 'Brightside Dental — Review Growth Suite (Sample)',
      valueCents: 210_000,
      probability: 55,
      status: 'OPEN',
      expectedCloseDate: daysAhead(10),
      isSample: true,
      createdAt: daysAgo(2),
    },
    {
      organizationId,
      contactId: insertedContacts[4].id,
      businessId: insertedBusinesses[4].id,
      stageId: stageByName('Lost'),
      ownerId: userId,
      title: 'Metro Drain Co. — Legacy Site Rebuild (Sample)',
      valueCents: 150_000,
      probability: 0,
      status: 'LOST',
      closedAt: daysAgo(6),
      isSample: true,
      createdAt: daysAgo(19),
    },
  ]);

  await db.insert(invoices).values([
    {
      organizationId,
      businessId: insertedBusinesses[0].id,
      contactId: insertedContacts[0].id,
      invoiceNumber: 'INV-1041',
      title: 'Monthly GBP & Local SEO Retainer (Sample)',
      amountCents: 250_000,
      isRecurring: true,
      status: 'PAID',
      dueAt: daysAgo(12),
      paidAt: daysAgo(11),
      isSample: true,
      createdAt: daysAgo(14),
    },
    {
      organizationId,
      businessId: insertedBusinesses[1].id,
      contactId: insertedContacts[1].id,
      invoiceNumber: 'INV-1042',
      title: 'Monthly Reputation & Funnel Management (Sample)',
      amountCents: 180_000,
      isRecurring: true,
      status: 'PAID',
      dueAt: daysAgo(7),
      paidAt: daysAgo(6),
      isSample: true,
      createdAt: daysAgo(9),
    },
    {
      organizationId,
      businessId: insertedBusinesses[0].id,
      contactId: insertedContacts[0].id,
      invoiceNumber: 'INV-1048',
      title: 'Landing Page Conversion Pack (Sample)',
      amountCents: 125_000,
      isRecurring: false,
      status: 'SENT',
      dueAt: daysAhead(5),
      isSample: true,
      createdAt: daysAgo(2),
    },
  ]);

  await db.insert(appointments).values([
    {
      organizationId,
      contactId: insertedContacts[2].id,
      hostUserId: userId,
      title: 'AirTrust HVAC — Proposal Walkthrough (Sample)',
      appointmentType: 'Proposal Review',
      startsAt: daysAhead(1),
      endsAt: new Date(daysAhead(1).getTime() + 45 * 60_000),
      status: 'SCHEDULED',
      notes: 'Review Denver service-area GBP audit and seasonal campaign projection.',
      isSample: true,
    },
    {
      organizationId,
      contactId: insertedContacts[3].id,
      hostUserId: userId,
      title: 'Brightside Dental — GBP Discovery Call (Sample)',
      appointmentType: 'Discovery Call',
      startsAt: daysAhead(2),
      endsAt: new Date(daysAhead(2).getTime() + 30 * 60_000),
      status: 'SCHEDULED',
      notes: 'Audit current patient review response cadence.',
      isSample: true,
    },
  ]);

  await db.insert(tasks).values([
    {
      organizationId,
      contactId: insertedContacts[0].id,
      assignedUserId: userId,
      title: 'Publish Q2 Roofing Service Category Updates (Sample)',
      description: 'Prepare GBP category and service descriptions for client approval.',
      priority: 'HIGH',
      status: 'TODO',
      dueAt: daysAhead(1),
      isSample: true,
    },
    {
      organizationId,
      contactId: insertedContacts[2].id,
      assignedUserId: userId,
      title: 'Follow up with Derek on HVAC proposal (Sample)',
      description: 'Confirm seasonal landing page scope before Friday.',
      priority: 'URGENT',
      status: 'IN_PROGRESS',
      dueAt: daysAhead(0),
      isSample: true,
    },
    {
      organizationId,
      contactId: insertedContacts[4].id,
      assignedUserId: userId,
      title: 'Run initial website & GBP check for VoltGuard Electrical (Sample)',
      description: 'Check citations and domain status before outreach.',
      priority: 'MEDIUM',
      status: 'TODO',
      dueAt: daysAhead(3),
      isSample: true,
    },
  ]);

  await db.insert(campaigns).values([
    {
      organizationId,
      name: 'Austin & Denver Roofing Audit Outreach (Sample)',
      subject: 'Quick 3-point Google Business Profile check for your crew',
      status: 'SENT',
      sentCount: 140,
      openCount: 68,
      clickCount: 21,
      bounceCount: 3,
      sentAt: daysAgo(4),
      isSample: true,
      createdAt: daysAgo(5),
    },
  ]);

  await db.insert(reviews).values([
    {
      organizationId,
      businessId: insertedBusinesses[0].id,
      reviewerName: 'Greg T.',
      rating: 5,
      content: 'Replaced our hail-damaged roof in two days and left the yard spotless.',
      source: 'Manual Import (Sample)',
      responseStatus: 'PENDING',
      reviewedAt: daysAgo(1),
      isSample: true,
    },
    {
      organizationId,
      businessId: insertedBusinesses[1].id,
      reviewerName: 'Alicia R.',
      rating: 5,
      content: 'Same-day water heater repair in Phoenix with transparent pricing.',
      source: 'Manual Import (Sample)',
      responseStatus: 'PUBLISHED',
      reviewedAt: daysAgo(3),
      isSample: true,
    },
  ]);

  await db.insert(conversations).values([
    {
      organizationId,
      contactId: insertedContacts[2].id,
      assignedUserId: userId,
      channel: 'EMAIL',
      subject: 'Re: Denver HVAC GBP Audit',
      lastMessagePreview: 'Thanks, let us review the seasonal keyword numbers tomorrow at 2 PM.',
      unreadCount: 1,
      status: 'OPEN',
      lastMessageAt: daysAgo(0),
      isSample: true,
    },
    {
      organizationId,
      contactId: insertedContacts[0].id,
      assignedUserId: userId,
      channel: 'INTERNAL_NOTE',
      subject: 'Summit Ridge Q2 Photo Batch',
      lastMessagePreview: 'Client uploaded 12 job-site photos for approval.',
      unreadCount: 0,
      status: 'OPEN',
      lastMessageAt: daysAgo(1),
      isSample: true,
    },
  ]);

  await logActivity({
    organizationId,
    userId,
    action: 'sample_data.loaded',
    entityType: 'organization',
    entityId: String(organizationId),
    summary: 'Loaded sample US local service agency dataset',
    metadata: { isSample: true },
  });

  return { alreadySeeded: false };
}

export async function clearSampleAgencyData(organizationId: number, userId: number) {
  await db
    .delete(conversations)
    .where(and(eq(conversations.organizationId, organizationId), eq(conversations.isSample, true)));
  await db
    .delete(reviews)
    .where(and(eq(reviews.organizationId, organizationId), eq(reviews.isSample, true)));
  await db
    .delete(campaigns)
    .where(and(eq(campaigns.organizationId, organizationId), eq(campaigns.isSample, true)));
  await db
    .delete(tasks)
    .where(and(eq(tasks.organizationId, organizationId), eq(tasks.isSample, true)));
  await db
    .delete(appointments)
    .where(and(eq(appointments.organizationId, organizationId), eq(appointments.isSample, true)));
  await db
    .delete(invoices)
    .where(and(eq(invoices.organizationId, organizationId), eq(invoices.isSample, true)));
  await db
    .delete(deals)
    .where(and(eq(deals.organizationId, organizationId), eq(deals.isSample, true)));
  await db
    .delete(contacts)
    .where(and(eq(contacts.organizationId, organizationId), eq(contacts.isSample, true)));
  await db
    .delete(businesses)
    .where(and(eq(businesses.organizationId, organizationId), eq(businesses.isSample, true)));

  await logActivity({
    organizationId,
    userId,
    action: 'sample_data.cleared',
    entityType: 'organization',
    entityId: String(organizationId),
    summary: 'Cleared sample records from workspace',
  });
}

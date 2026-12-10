export const ROLES = [
  // Agency roles
  'AGENCY_OWNER',
  'AGENCY_ADMIN',
  'AGENCY_EMPLOYEE',
  // Legacy & shared agency/client roles (preserved for backward compatibility)
  'OWNER',
  'ADMIN',
  'MANAGER',
  'SALES_REP',
  'MARKETING_SPECIALIST',
  // Client sub-account roles
  'ACCOUNT_OWNER',
  'ACCOUNT_ADMIN',
  'STAFF',
  'READ_ONLY',
  'CLIENT',
] as const;

export type OrgRole = (typeof ROLES)[number];

export const AGENCY_ROLES = [
  'AGENCY_OWNER',
  'AGENCY_ADMIN',
  'AGENCY_EMPLOYEE',
  'OWNER',
  'ADMIN',
] as const;

export const CLIENT_ROLES = [
  'ACCOUNT_OWNER',
  'ACCOUNT_ADMIN',
  'MANAGER',
  'STAFF',
  'READ_ONLY',
  'CLIENT',
] as const;

export const ROLE_LABELS: Record<OrgRole, string> = {
  AGENCY_OWNER: 'Agency Owner',
  AGENCY_ADMIN: 'Agency Admin',
  AGENCY_EMPLOYEE: 'Agency Employee',
  OWNER: 'Agency Owner',
  ADMIN: 'Administrator',
  MANAGER: 'Manager',
  SALES_REP: 'Sales Representative',
  MARKETING_SPECIALIST: 'Marketing Specialist',
  ACCOUNT_OWNER: 'Account Owner',
  ACCOUNT_ADMIN: 'Account Admin',
  STAFF: 'Staff',
  READ_ONLY: 'Read-only User',
  CLIENT: 'Client User',
};

export function formatRoleLabel(role?: string | null): string {
  if (!role) return 'User';
  return (ROLE_LABELS as Record<string, string>)[role] ?? role.replace(/_/g, ' ');
}

export const ACCOUNT_TYPES = ['AGENCY', 'SUB_ACCOUNT'] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

export const ACCOUNT_STATUSES = ['ACTIVE', 'SUSPENDED', 'ARCHIVED'] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

export const MODULE_KEYS = [
  'dashboard',
  'lead_finder',
  'crm',
  'pipeline',
  'conversations',
  'email_marketing',
  'automation',
  'calendar',
  'gbp',
  'google_ads',
  'reputation',
  'websites',
  'forms',
  'social',
  'tasks',
  'payments',
  'reports',
  'client_portal',
  'ai_assistant',
  'team',
  'settings',
] as const;

export type ModuleKey = (typeof MODULE_KEYS)[number];
export type ModulePermissionLevel = 'NONE' | 'READ' | 'WRITE';
export type EnabledModulesMap = Record<ModuleKey, boolean>;
export type ModulePermissionsMap = Partial<Record<ModuleKey, ModulePermissionLevel>>;

export const TOGGLEABLE_MODULE_META: Array<{
  key: ModuleKey;
  label: string;
  description: string;
}> = [
  { key: 'crm', label: 'CRM & Contacts', description: 'Contact directory, tags, notes, CSV import/export' },
  { key: 'lead_finder', label: 'Lead Finder', description: 'Prospect discovery and outreach tracking' },
  { key: 'pipeline', label: 'Sales Pipelines', description: 'Kanban deal stages and opportunity tracking' },
  { key: 'conversations', label: 'Conversations', description: 'Unified inbox for SMS, email, and notes' },
  { key: 'email_marketing', label: 'Email Marketing', description: 'Campaigns, templates, and deliverability' },
  { key: 'automation', label: 'Automations', description: 'Trigger-based workflows and webhooks' },
  { key: 'calendar', label: 'Calendar', description: 'Appointment scheduling and booking rules' },
  { key: 'gbp', label: 'GBP Management', description: 'Google Business Profile audits and action plans' },
  {
    key: 'google_ads',
    label: 'Google Ads & Paid/Organic',
    description: 'Client Google Ads account linking, local visibility campaigns, and paid vs. organic reporting',
  },
  { key: 'reputation', label: 'Reputation Management', description: 'Review monitoring, replies, and requests' },
  { key: 'websites', label: 'Websites & Funnels', description: 'Landing pages and local conversion sites' },
  { key: 'forms', label: 'Forms & Surveys', description: 'Lead capture forms and submissions' },
  { key: 'social', label: 'Social Media', description: 'Social post scheduling and GBP updates' },
  { key: 'tasks', label: 'Tasks', description: 'Team deliverables and follow-up checklists' },
  { key: 'payments', label: 'Invoices & Payments', description: 'Client billing, invoices, and transactions' },
  { key: 'reports', label: 'Reporting', description: 'Executive KPIs and CSV performance exports' },
  { key: 'client_portal', label: 'Client Portal', description: 'Shareable client status links' },
  { key: 'ai_assistant', label: 'AI Assistant', description: 'AI operator and content drafting' },
];

export const DEFAULT_ENABLED_MODULES: EnabledModulesMap = {
  dashboard: true,
  lead_finder: true,
  crm: true,
  pipeline: true,
  conversations: true,
  email_marketing: true,
  automation: true,
  calendar: true,
  gbp: true,
  google_ads: true,
  reputation: true,
  websites: true,
  forms: true,
  social: true,
  tasks: true,
  payments: true,
  reports: true,
  client_portal: true,
  ai_assistant: true,
  team: true,
  settings: true,
};

export function normalizeEnabledModules(raw?: Record<string, boolean> | null): EnabledModulesMap {
  const normalized: EnabledModulesMap = { ...DEFAULT_ENABLED_MODULES };
  if (!raw || typeof raw !== 'object') return normalized;
  for (const key of MODULE_KEYS) {
    if (typeof raw[key] === 'boolean') {
      normalized[key] = raw[key];
    }
  }
  normalized.dashboard = true;
  normalized.team = true;
  normalized.settings = true;
  return normalized;
}

export function isAgencyAdminRole(role: string): boolean {
  return (
    role === 'OWNER' ||
    role === 'AGENCY_OWNER' ||
    role === 'ADMIN' ||
    role === 'AGENCY_ADMIN'
  );
}

export function isAgencyStaffRole(role: string): boolean {
  return (
    isAgencyAdminRole(role) ||
    role === 'AGENCY_EMPLOYEE' ||
    role === 'MANAGER' ||
    role === 'SALES_REP' ||
    role === 'MARKETING_SPECIALIST'
  );
}

export function isClientPortalRole(role: string): boolean {
  return (
    role === 'CLIENT' ||
    role === 'ACCOUNT_OWNER' ||
    role === 'ACCOUNT_ADMIN' ||
    role === 'STAFF' ||
    role === 'READ_ONLY'
  );
}

function getDefaultRolePermission(role: string, moduleKey: ModuleKey): ModulePermissionLevel {
  if (
    role === 'OWNER' ||
    role === 'AGENCY_OWNER' ||
    role === 'ADMIN' ||
    role === 'AGENCY_ADMIN' ||
    role === 'ACCOUNT_OWNER' ||
    role === 'ACCOUNT_ADMIN'
  ) {
    return 'WRITE';
  }

  if (role === 'READ_ONLY') {
    if (moduleKey === 'team' || moduleKey === 'settings' || moduleKey === 'ai_assistant') {
      return 'NONE';
    }
    return 'READ';
  }

  if (role === 'CLIENT') {
    switch (moduleKey) {
      case 'dashboard':
      case 'reports':
      case 'tasks':
      case 'payments':
      case 'email_marketing':
      case 'gbp':
      case 'google_ads':
      case 'reputation':
      case 'social':
      case 'calendar':
      case 'websites':
      case 'forms':
      case 'client_portal':
        return 'READ';
      case 'conversations':
        return 'WRITE';
      default:
        return 'NONE';
    }
  }

  if (role === 'MANAGER') {
    if (moduleKey === 'team' || moduleKey === 'settings') return 'READ';
    return 'WRITE';
  }

  if (role === 'AGENCY_EMPLOYEE') {
    if (moduleKey === 'team' || moduleKey === 'settings') return 'NONE';
    if (moduleKey === 'payments') return 'READ';
    return 'WRITE';
  }

  if (role === 'STAFF') {
    switch (moduleKey) {
      case 'crm':
      case 'pipeline':
      case 'conversations':
      case 'calendar':
      case 'tasks':
      case 'gbp':
      case 'reputation':
      case 'social':
        return 'WRITE';
      case 'dashboard':
      case 'email_marketing':
      case 'google_ads':
      case 'websites':
      case 'forms':
      case 'reports':
      case 'payments':
      case 'client_portal':
        return 'READ';
      default:
        return 'NONE';
    }
  }

  if (role === 'SALES_REP') {
    switch (moduleKey) {
      case 'lead_finder':
      case 'crm':
      case 'pipeline':
      case 'conversations':
      case 'calendar':
      case 'tasks':
      case 'payments':
      case 'gbp':
      case 'reputation':
      case 'ai_assistant':
        return 'WRITE';
      case 'dashboard':
      case 'reports':
      case 'google_ads':
      case 'email_marketing':
      case 'websites':
      case 'forms':
      case 'social':
      case 'client_portal':
        return 'READ';
      default:
        return 'NONE';
    }
  }

  if (role === 'MARKETING_SPECIALIST') {
    switch (moduleKey) {
      case 'crm':
      case 'conversations':
      case 'email_marketing':
      case 'automation':
      case 'gbp':
      case 'google_ads':
      case 'reputation':
      case 'websites':
      case 'forms':
      case 'social':
      case 'tasks':
      case 'ai_assistant':
      case 'client_portal':
        return 'WRITE';
      case 'dashboard':
      case 'lead_finder':
      case 'pipeline':
      case 'calendar':
      case 'reports':
      case 'payments':
        return 'READ';
      default:
        return 'NONE';
    }
  }

  return 'NONE';
}

export function resolveEffectivePermissions(params: {
  role: string;
  accountType?: string | null;
  enabledModules?: Record<string, boolean> | null;
  modulePermissions?: Record<string, string> | null;
}): Record<ModuleKey, ModulePermissionLevel> {
  const { role, accountType = 'AGENCY', enabledModules, modulePermissions } = params;
  const enabled = normalizeEnabledModules(enabledModules);
  const result = {} as Record<ModuleKey, ModulePermissionLevel>;

  for (const key of MODULE_KEYS) {
    if (accountType === 'SUB_ACCOUNT' && !enabled[key]) {
      result[key] = 'NONE';
      continue;
    }

    let perm = getDefaultRolePermission(role, key);
    const override = modulePermissions?.[key];
    if (override === 'NONE' || override === 'READ' || override === 'WRITE') {
      perm = override;
    }

    if (role === 'READ_ONLY' && perm === 'WRITE') {
      perm = 'READ';
    }

    result[key] = perm;
  }

  return result;
}

export function canAccessModule(
  permissions: Record<ModuleKey, ModulePermissionLevel> | undefined | null,
  moduleKey: ModuleKey,
  level: 'read' | 'write' = 'read',
): boolean {
  if (!permissions) return false;
  const current = permissions[moduleKey] ?? 'NONE';
  if (level === 'write') {
    return current === 'WRITE';
  }
  return current === 'READ' || current === 'WRITE';
}

export function canManageOrganization(role: string): boolean {
  return (
    role === 'OWNER' ||
    role === 'AGENCY_OWNER' ||
    role === 'ADMIN' ||
    role === 'AGENCY_ADMIN' ||
    role === 'ACCOUNT_OWNER' ||
    role === 'ACCOUNT_ADMIN'
  );
}

export function canManageTeam(role: string): boolean {
  return (
    role === 'OWNER' ||
    role === 'AGENCY_OWNER' ||
    role === 'ADMIN' ||
    role === 'AGENCY_ADMIN' ||
    role === 'ACCOUNT_OWNER' ||
    role === 'ACCOUNT_ADMIN'
  );
}

export function canManageIntegrations(role: string): boolean {
  return canManageOrganization(role) || role === 'MANAGER';
}

export function canWriteCrm(role: string): boolean {
  return role !== 'CLIENT' && role !== 'READ_ONLY';
}

export function computeInitials(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'LG';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

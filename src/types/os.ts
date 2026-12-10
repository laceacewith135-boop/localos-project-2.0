import type {
  AccountStatus,
  AccountType,
  EnabledModulesMap,
  ModuleKey,
  ModulePermissionLevel,
  ModulePermissionsMap,
  OrgRole,
} from '../lib/permissions';

export type {
  AccountStatus,
  AccountType,
  EnabledModulesMap,
  ModuleKey,
  ModulePermissionLevel,
  ModulePermissionsMap,
  OrgRole,
};

export type NavSectionId =
  | 'agency-dashboard'
  | 'dashboard'
  | 'lead-finder'
  | 'crm'
  | 'pipeline'
  | 'conversations'
  | 'email-marketing'
  | 'automation'
  | 'calendar'
  | 'reputation'
  | 'gbp'
  | 'google-ads'
  | 'websites'
  | 'forms'
  | 'social'
  | 'tasks'
  | 'payments'
  | 'client-portal'
  | 'reports'
  | 'ai-assistant'
  | 'team'
  | 'settings';

export type EffectivePermissions = Record<ModuleKey, ModulePermissionLevel>;

export interface UserProfile {
  id: number;
  email: string;
  fullName: string;
  avatarInitials: string;
  jobTitle: string;
  hasPassword: boolean;
  hasGoogleLink: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface OrganizationSummary {
  id: number;
  name: string;
  slug: string;
  accountType: AccountType;
  parentAgencyId: number | null;
  status: AccountStatus;
  industryFocus: string;
  primaryContactName?: string;
  primaryContactEmail?: string;
  website: string;
  phone: string;
  email: string;
  address: string;
  city: string;
  state: string;
  notes?: string;
  brandColor: string;
  timezone: string;
  enabledModules: EnabledModulesMap;
  role?: string;
  modulePermissions?: ModulePermissionsMap;
  isEmployeeAssignment?: boolean;
  lastAccessedAt?: string | null;
  suspendedAt?: string | null;
  archivedAt?: string | null;
}

export interface TeamMember {
  membershipId: number;
  role: OrgRole;
  modulePermissions?: ModulePermissionsMap;
  isEmployeeAssignment?: boolean;
  joinedAt: string;
  userId: number;
  email: string;
  fullName: string;
  avatarInitials: string;
  jobTitle: string;
  isActive: boolean;
  lastLoginAt: string | null;
}

export interface SubAccountSummary {
  id: number;
  name: string;
  slug: string;
  accountType: AccountType;
  parentAgencyId: number | null;
  status: AccountStatus;
  industryFocus: string;
  primaryContactName: string;
  primaryContactEmail: string;
  website: string;
  phone: string;
  email: string;
  address: string;
  city: string;
  state: string;
  notes: string;
  brandColor: string;
  timezone: string;
  enabledModules: EnabledModulesMap;
  enabledModuleCount: number;
  clientUsersCount: number;
  lastActivityAt: string;
  createdAt: string;
  updatedAt: string;
  metrics: {
    leadsCount: number;
    openOpportunitiesCount: number;
    pipelineValueCents: number;
    appointmentsCount: number;
    revenueCents: number;
    outstandingInvoicesCents: number;
  };
  assignedEmployees: Array<{
    userId: number;
    fullName: string;
    email: string;
    avatarInitials: string;
    role: string;
  }>;
}

export interface AgencyEmployeeSummary {
  membershipId: number;
  userId: number;
  email: string;
  fullName: string;
  avatarInitials: string;
  jobTitle: string;
  role: OrgRole;
  isActive: boolean;
  lastLoginAt: string | null;
  assignedSubAccounts: Array<{
    organizationId: number;
    name: string;
    role: string;
    modulePermissions?: ModulePermissionsMap;
  }>;
}

export interface AgencyDashboardPayload {
  agency: OrganizationSummary;
  agencyRole: string;
  canManageAgency: boolean;
  metrics: {
    totalClients: number;
    activeAccounts: number;
    suspendedAccounts: number;
    archivedAccounts: number;
    totalLeads: number;
    totalOpportunities: number;
    pipelineValueCents: number;
    totalAppointments: number;
    totalRevenueCents: number;
    outstandingInvoicesCents: number;
    outstandingInvoicesCount: number;
  };
  subAccounts: SubAccountSummary[];
  recentActivity: Array<{
    id: number;
    organizationId: number;
    organizationName: string;
    action: string;
    entityType: string;
    summary: string;
    createdAt: string;
    actorName: string | null;
  }>;
}

export interface DashboardPayload {
  dateRange: {
    range: string;
    label: string;
    start: string;
    end: string;
  };
  hasSampleData: boolean;
  metrics: {
    totalContacts: number;
    newLeads: number;
    qualifiedLeads: number;
    activeClients: number;
    openOpportunities: number;
    pipelineValueCents: number;
    dealsWon: number;
    dealsLost: number;
    totalRevenueCents: number;
    mrrCents: number;
    outstandingInvoicesCents: number;
    outstandingInvoicesCount: number;
    upcomingAppointmentsCount: number;
    pendingTasksCount: number;
    overdueTasksCount: number;
    emailCampaignsSent: number;
    totalEmailsSent: number;
    emailOpenRate: number;
    emailClickRate: number;
    totalReviews: number;
    reviewsInRange: number;
    averageRating: number;
    pendingReviewResponses: number;
  };
  stageSummary: Array<{
    id: number;
    name: string;
    count: number;
    valueCents: number;
    isWon: boolean;
    isLost: boolean;
  }>;
  upcomingAppointments: Array<{
    id: number;
    title: string;
    appointmentType: string;
    startsAt: string;
    status: string;
    isSample: boolean;
  }>;
  pendingTasks: Array<{
    id: number;
    title: string;
    priority: string;
    status: string;
    dueAt: string | null;
    isSample: boolean;
  }>;
  recentReviews: Array<{
    id: number;
    reviewerName: string;
    rating: number;
    content: string;
    source: string;
    responseStatus: string;
    reviewedAt: string;
    isSample: boolean;
  }>;
  recentConversations: Array<{
    id: number;
    channel: string;
    subject: string;
    lastMessagePreview: string;
    unreadCount: number;
    lastMessageAt: string;
    isSample: boolean;
  }>;
  recentActivity: Array<{
    id: number;
    action: string;
    summary: string;
    createdAt: string;
    actorName: string | null;
  }>;
}

export interface IntegrationItem {
  id: number;
  providerKey: string;
  displayName: string;
  category: string;
  status: 'NOT_CONNECTED' | 'NEEDS_AUTH' | 'CONNECTED' | 'ERROR';
  config: Record<string, string | boolean>;
  selectedModel?: string;
  defaultModel?: string;
  lastCheckedAt: string | null;
  lastError: string;
  updatedAt: string;
}

export interface NotificationItem {
  id: number;
  title: string;
  body: string;
  category: string;
  isRead: boolean;
  createdAt: string;
}

export interface ActivityLogItem {
  id: number;
  action: string;
  entityType: string;
  summary: string;
  createdAt: string;
  actorName: string | null;
}

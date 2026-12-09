import { ArrowLeft, Database, Layers, Settings } from 'lucide-react';
import type { NavSectionId } from '../types/os';
import { findNavItem } from './Sidebar';

interface PhaseModuleViewProps {
  section: NavSectionId;
  onNavigate: (section: NavSectionId) => void;
}

const MODULE_SPECS: Record<
  string,
  {
    summary: string;
    tables: string[];
    scopeItems: string[];
  }
> = {
  'lead-finder': {
    summary:
      'Compliant US local service prospecting workspace with manual entry, CSV import/export, and business audit tracking.',
    tables: ['businesses', 'contacts', 'activity_logs'],
    scopeItems: [
      'Manual prospect creation & CSV import/export (no unauthorized scraping)',
      'Industry, city, state, and website-availability filters',
      'Prospect audit observations and follow-up scheduling',
    ],
  },
  crm: {
    summary:
      'Multi-contact CRM linking local service businesses, decision makers, custom tags, and full activity timelines.',
    tables: ['contacts', 'businesses', 'tasks', 'activity_logs'],
    scopeItems: [
      'Full Contact CRUD with duplicate detection & bulk updates',
      'CSV import/export & business-to-contact linking',
      'Contact timeline, notes, and task assignment',
    ],
  },
  pipeline: {
    summary:
      'Visual Kanban sales pipeline with 11 default agency stages from New Lead through Won/Lost.',
    tables: ['pipeline_stages', 'deals', 'businesses'],
    scopeItems: [
      'Drag-and-drop deal progression across 11 provisioned stages',
      'Deal value, probability weighting, and owner filtering',
      'One-click client account & onboarding handoff on Won deals',
    ],
  },
  conversations: {
    summary:
      'Unified agency inbox starting with Internal Notes and Email, plus provider adapters for SMS/WhatsApp/Voice.',
    tables: ['conversations', 'contacts', 'integrations'],
    scopeItems: [
      'Email & internal note threads linked to CRM contacts',
      'Explicit provider connection checks before enabling SMS or telephony',
      'Reusable outreach templates and unread filtering',
    ],
  },
  'email-marketing': {
    summary:
      'CAN-SPAM-compliant email campaigns supporting free local Mailpit testing and custom SMTP adapters.',
    tables: ['campaigns', 'contacts', 'integrations'],
    scopeItems: [
      'Template editor, segmented audiences, and local Mailpit test mode',
      'Consent tracking, unsubscribe links, and suppression lists',
      'Delivery metrics recorded only from verified provider callbacks',
    ],
  },
  automation: {
    summary:
      'Visual trigger-condition-delay-action workflow engine with optional n8n Community Edition webhook bridge.',
    tables: ['integrations', 'activity_logs', 'tasks'],
    scopeItems: [
      'Structured workflow execution without arbitrary code execution',
      'Consent & suppression checks prior to outbound communication',
      'Execution history and error logging',
    ],
  },
  calendar: {
    summary:
      'Discovery and proposal call scheduling with working hours, buffer rules, and optional Google Calendar sync.',
    tables: ['appointments', 'contacts', 'integrations'],
    scopeItems: [
      'Daily, weekly, and monthly local scheduling views',
      'Appointment types, buffers, and contact association',
      'Official Google Calendar OAuth adapter (requires authorization)',
    ],
  },
  reputation: {
    summary:
      'Ethical review tracking, manual review import, response drafting, and official Google Business Profile review adapters.',
    tables: ['reviews', 'businesses', 'integrations'],
    scopeItems: [
      'Manual review import and rating trend calculations',
      'Human-approved review response drafting',
      'Zero review gating or fake review generation',
    ],
  },
  gbp: {
    summary:
      'Dedicated Google Business Profile audit checklists, category/service planning, and client approval workflows.',
    tables: ['businesses', 'tasks', 'reviews', 'integrations'],
    scopeItems: [
      'Transparent, configurable audit checklists with clear manual vs API labels',
      'Photo checklist, post planning, and before/after audit records',
      'Official Google API adapter requiring explicit OAuth authorization',
    ],
  },
  websites: {
    summary:
      'Safe block-based landing page builder with templates for Roofing, Plumbing, HVAC, and Dental businesses.',
    tables: ['businesses', 'organizations'],
    scopeItems: [
      'Desktop and mobile preview with safe HTML rendering',
      'Industry-specific local service templates',
      'Draft and local publish workflow',
    ],
  },
  forms: {
    summary:
      'Lead-capture form and survey builder connected directly to CRM contacts and workflow triggers.',
    tables: ['contacts', 'organizations'],
    scopeItems: [
      'Custom validation, anti-spam protection, and submission CSV export',
      'Automatic contact creation upon submission',
      'Embeddable form support',
    ],
  },
  social: {
    summary:
      'Social content calendar with drafts, approval workflows, and manual publishing reminders as a free fallback.',
    tables: ['businesses', 'tasks', 'integrations'],
    scopeItems: [
      'Content calendar and client approval workflow',
      'Official social API adapters without simulated post claims',
    ],
  },
  tasks: {
    summary:
      'Agency task lists, Kanban boards, recurring tasks, and client onboarding templates.',
    tables: ['tasks', 'contacts', 'deals'],
    scopeItems: [
      'Priority, due date, overdue indicators, and team assignment',
      'Client onboarding project templates',
    ],
  },
  payments: {
    summary:
      'Client invoices, recurring service retainers, manual payment recording, and optional Stripe integration.',
    tables: ['invoices', 'businesses', 'integrations'],
    scopeItems: [
      'One-time and recurring invoices with PDF/print export',
      'Local manual payment mode (no raw card data stored)',
    ],
  },
  'client-portal': {
    summary:
      'Tenant-isolated portal where CLIENT role users view only their own reports, invoices, tasks, and approvals.',
    tables: ['organization_memberships', 'businesses', 'invoices'],
    scopeItems: [
      'Strict server-enforced client role isolation',
      'Content approval and shared audit report access',
    ],
  },
  reports: {
    summary:
      'Date-filtered agency analytics across lead sources, funnel conversion, revenue, campaigns, and reviews.',
    tables: ['contacts', 'deals', 'invoices', 'campaigns', 'reviews'],
    scopeItems: [
      'Real PostgreSQL aggregations with CSV and PDF export',
      'Clear labeling of manually entered vs verified metrics',
    ],
  },
  'ai-assistant': {
    summary:
      'Provider-independent writing and audit assistant supporting template mode (zero API key) or server-side Gemini API.',
    tables: ['integrations', 'businesses'],
    scopeItems: [
      'Free template-based workflows when no AI API key is configured',
      'Human approval required before sending any generated communications',
    ],
  },
};

export function PhaseModuleView({ section, onNavigate }: PhaseModuleViewProps) {
  const nav = findNavItem(section);
  const spec = MODULE_SPECS[section] ?? {
    summary: 'Scheduled implementation module.',
    tables: ['organizations'],
    scopeItems: ['Multi-tenant PostgreSQL isolation ready'],
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="text-xs font-medium text-blue-700">
            Phase {nav.phase} Implementation Milestone
          </div>
          <h1 className="mt-1 text-xl font-bold text-slate-900">{nav.label}</h1>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('dashboard')}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to Dashboard</span>
        </button>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
        <p className="text-sm text-slate-700 leading-relaxed">{spec.summary}</p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-4 border-t border-slate-100">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 mb-3">
              <Layers className="w-4 h-4 text-blue-600" />
              <span>Planned Capabilities (Phase {nav.phase})</span>
            </div>
            <ul className="space-y-2 text-xs text-slate-600 list-disc pl-4">
              {spec.scopeItems.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>

          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 mb-3">
              <Database className="w-4 h-4 text-blue-600" />
              <span>PostgreSQL Foundation Ready</span>
            </div>
            <p className="text-xs text-slate-600 mb-2">
              The following multi-tenant tables are already migrated and isolated by{' '}
              <code className="font-mono bg-slate-100 px-1 py-0.5 rounded">organization_id</code>:
            </p>
            <div className="text-xs font-mono text-slate-800">
              {spec.tables.join(' · ')}
            </div>
          </div>
        </div>

        <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs text-slate-500">
            Phase 1 Foundation is active. Continue to Phase {nav.phase} when ready to build full
            CRUD workflows for {nav.label}.
          </span>
          <button
            type="button"
            onClick={() => onNavigate('settings')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
          >
            <Settings className="w-3.5 h-3.5" />
            <span>View Provider Settings</span>
          </button>
        </div>
      </div>
    </div>
  );
}

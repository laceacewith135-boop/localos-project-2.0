import { and, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  businesses,
  contacts,
  deals,
  emailTemplates,
  forms,
  organizationMemberships,
  users,
} from '../db/schema.ts';

export type ParsedDateResult =
  | { ok: true; date: Date | null }
  | { ok: false; error: string };

export function parseOptionalDate(raw: string | null | undefined): ParsedDateResult {
  if (raw === undefined || raw === null) {
    return { ok: true, date: null };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, date: null };
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    return { ok: false, error: 'Invalid date/time format.' };
  }
  return { ok: true, date: parsed };
}

export async function getOrgUserMap(orgId: number): Promise<Map<number, string>> {
  const rows = await db
    .select({ id: users.id, fullName: users.fullName })
    .from(organizationMemberships)
    .innerJoin(users, eq(organizationMemberships.userId, users.id))
    .where(eq(organizationMemberships.organizationId, orgId));

  return new Map(rows.map((u) => [u.id, u.fullName]));
}

export async function verifyOrgMember(orgId: number, userId: number): Promise<boolean> {
  const rows = await db
    .select({ id: organizationMemberships.id })
    .from(organizationMemberships)
    .where(
      and(
        eq(organizationMemberships.organizationId, orgId),
        eq(organizationMemberships.userId, userId),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

export async function verifyOrgBusiness(orgId: number, businessId: number): Promise<boolean> {
  const rows = await db
    .select({ id: businesses.id })
    .from(businesses)
    .where(and(eq(businesses.id, businessId), eq(businesses.organizationId, orgId)))
    .limit(1);
  return rows.length > 0;
}

export async function verifyOrgContact(orgId: number, contactId: number): Promise<boolean> {
  const rows = await db
    .select({ id: contacts.id })
    .from(contacts)
    .where(and(eq(contacts.id, contactId), eq(contacts.organizationId, orgId)))
    .limit(1);
  return rows.length > 0;
}

export async function verifyOrgDeal(orgId: number, dealId: number): Promise<boolean> {
  const rows = await db
    .select({ id: deals.id })
    .from(deals)
    .where(and(eq(deals.id, dealId), eq(deals.organizationId, orgId)))
    .limit(1);
  return rows.length > 0;
}

export async function verifyOrgForm(orgId: number, formId: number): Promise<boolean> {
  const rows = await db
    .select({ id: forms.id })
    .from(forms)
    .where(and(eq(forms.id, formId), eq(forms.organizationId, orgId)))
    .limit(1);
  return rows.length > 0;
}

export async function verifyOrgEmailTemplate(
  orgId: number,
  templateId: number,
): Promise<boolean> {
  const rows = await db
    .select({ id: emailTemplates.id })
    .from(emailTemplates)
    .where(and(eq(emailTemplates.id, templateId), eq(emailTemplates.organizationId, orgId)))
    .limit(1);
  return rows.length > 0;
}

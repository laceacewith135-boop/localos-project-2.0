import { and, asc, eq, ne } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  appointments,
  businesses,
  calendarSettings,
  contacts,
  tasks,
} from '../db/schema.ts';
import { executeWorkflowsForEvent } from '../lib/automation.ts';
import { logActivity } from '../lib/tenant.ts';
import {
  getOrgUserMap,
  parseOptionalDate,
  verifyOrgContact,
  verifyOrgMember,
} from '../lib/validation.ts';
import {
  type AuthRequest,
  requireAuth,
  requireModuleAccess,
  requireOrganization,
  requireRole,
} from '../middleware/auth.ts';

const router = Router();
router.use(requireAuth, requireOrganization, requireModuleAccess('calendar', 'read'));

function sanitizeHttpsUrl(raw?: string): { ok: boolean; value: string } {
  const trimmed = (raw || '').trim();
  if (!trimmed) return { ok: true, value: '' };
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return { ok: false, value: '' };
    return { ok: true, value: parsed.toString() };
  } catch {
    return { ok: false, value: '' };
  }
}

const appointmentSchema = z.object({
  title: z.string().trim().min(2).max(160),
  appointmentType: z.string().trim().min(2).max(80).default('GBP Discovery Call'),
  startsAt: z.string(),
  durationMinutes: z.number().int().min(10).max(240).default(30),
  contactId: z.number().int().positive().nullable().optional(),
  hostUserId: z.number().int().positive().nullable().optional(),
  notes: z.string().trim().max(2000).default(''),
  meetingUrl: z.string().trim().max(500).optional(),
  reminderMinutes: z.number().int().min(0).max(1440).default(30),
  createFollowUpTask: z.boolean().optional(),
});

const updateAppointmentSchema = z.object({
  title: z.string().trim().min(2).max(160).optional(),
  appointmentType: z.string().trim().min(2).max(80).optional(),
  startsAt: z.string().optional(),
  durationMinutes: z.number().int().min(10).max(240).optional(),
  status: z.enum(['SCHEDULED', 'COMPLETED', 'CANCELLED']).optional(),
  notes: z.string().trim().max(2000).optional(),
  meetingUrl: z.string().trim().max(500).optional(),
});

const settingsSchema = z.object({
  workingStartHour: z.number().int().min(0).max(22),
  workingEndHour: z.number().int().min(1).max(23),
  bufferMinutes: z.number().int().min(0).max(120),
  maxBookingsPerDay: z.number().int().min(1).max(50),
  workingDays: z.array(z.number().int().min(0).max(6)).min(1),
});

async function getOrCreateCalendarSettings(orgId: number) {
  const existing = await db
    .select()
    .from(calendarSettings)
    .where(eq(calendarSettings.organizationId, orgId))
    .limit(1);

  if (existing.length > 0) return existing[0];

  const [created] = await db
    .insert(calendarSettings)
    .values({ organizationId: orgId })
    .returning();
  return created;
}

router.get('/', requireAuth, requireOrganization, async (req: AuthRequest, res) => {
  const orgId = req.activeOrg!.id;
  try {
    const [appts, settings, orgContacts, userMap, followUps] = await Promise.all([
      db
        .select()
        .from(appointments)
        .where(eq(appointments.organizationId, orgId))
        .orderBy(asc(appointments.startsAt)),
      getOrCreateCalendarSettings(orgId),
      db
        .select({
          id: contacts.id,
          firstName: contacts.firstName,
          lastName: contacts.lastName,
          businessName: contacts.businessName,
        })
        .from(contacts)
        .where(eq(contacts.organizationId, orgId)),
      getOrgUserMap(orgId),
      db
        .select({
          id: businesses.id,
          name: businesses.name,
          followUpAt: businesses.followUpAt,
          outreachStatus: businesses.outreachStatus,
        })
        .from(businesses)
        .where(eq(businesses.organizationId, orgId)),
    ]);

    const contactMap = new Map(
      orgContacts.map((c) => [c.id, `${c.firstName} ${c.lastName}`.trim()]),
    );

    res.json({
      appointments: appts.map((a) => ({
        ...a,
        contactName: a.contactId ? contactMap.get(a.contactId) ?? null : null,
        hostName: a.hostUserId ? userMap.get(a.hostUserId) ?? null : null,
      })),
      settings,
      prospectFollowUps: followUps.filter((b) => b.followUpAt !== null),
    });
  } catch (error) {
    console.error('Failed to load calendar:', error);
    res.status(500).json({ error: 'Failed to load calendar.' });
  }
});

router.patch(
  '/settings',
  requireAuth,
  requireOrganization,
  requireRole([
    'OWNER',
    'AGENCY_OWNER',
    'ADMIN',
    'AGENCY_ADMIN',
    'ACCOUNT_OWNER',
    'ACCOUNT_ADMIN',
    'MANAGER',
  ]),
  requireModuleAccess('calendar', 'write'),
  async (req: AuthRequest, res) => {
    const parsed = settingsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid calendar availability settings.' });
      return;
    }

    if (parsed.data.workingEndHour <= parsed.data.workingStartHour) {
      res.status(400).json({ error: 'End hour must be after start hour.' });
      return;
    }

    try {
      const current = await getOrCreateCalendarSettings(req.activeOrg!.id);
      const [updated] = await db
        .update(calendarSettings)
        .set({
          ...parsed.data,
          updatedAt: new Date(),
        })
        .where(eq(calendarSettings.id, current.id))
        .returning();

      res.json({ settings: updated });
    } catch (error) {
      console.error('Update calendar settings failed:', error);
      res.status(500).json({ error: 'Could not update availability rules.' });
    }
  },
);

router.post(
  '/appointments',
  requireAuth,
  requireOrganization,
  requireModuleAccess('calendar', 'write'),
  async (req: AuthRequest, res) => {
    const parsed = appointmentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid booking data.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    const data = parsed.data;
    const startsAt = new Date(data.startsAt);
    if (Number.isNaN(startsAt.getTime())) {
      res.status(400).json({ error: 'Invalid start date/time.' });
      return;
    }
    const endsAt = new Date(startsAt.getTime() + data.durationMinutes * 60_000);

    try {
      if (data.contactId && !(await verifyOrgContact(orgId, data.contactId))) {
        res.status(400).json({ error: 'Selected contact does not belong to this workspace.' });
        return;
      }
      if (data.hostUserId && !(await verifyOrgMember(orgId, data.hostUserId))) {
        res.status(400).json({ error: 'Selected host does not belong to this workspace.' });
        return;
      }

      const settings = await getOrCreateCalendarSettings(orgId);
      const existing = await db
        .select()
        .from(appointments)
        .where(
          and(eq(appointments.organizationId, orgId), ne(appointments.status, 'CANCELLED')),
        );

      const dayKey = startsAt.toISOString().slice(0, 10);
      const sameDayCount = existing.filter(
        (a) => a.startsAt.toISOString().slice(0, 10) === dayKey,
      ).length;

      if (sameDayCount >= settings.maxBookingsPerDay) {
        res.status(400).json({
          error: `Daily booking limit (${settings.maxBookingsPerDay}) reached for ${dayKey}.`,
        });
        return;
      }

      const bufferMs = settings.bufferMinutes * 60_000;
      const conflict = existing.find(
        (a) =>
          startsAt.getTime() < a.endsAt.getTime() + bufferMs &&
          endsAt.getTime() + bufferMs > a.startsAt.getTime(),
      );
      if (conflict) {
        res.status(409).json({
          error: `Time slot conflicts with "${conflict.title}" including ${settings.bufferMinutes}m buffer.`,
        });
        return;
      }

      const checkedUrl = sanitizeHttpsUrl(data.meetingUrl);
      if (!checkedUrl.ok) {
        res.status(400).json({ error: 'Meeting URL must be a valid https:// link.' });
        return;
      }

      const [created] = await db
        .insert(appointments)
        .values({
          organizationId: orgId,
          contactId: data.contactId ?? null,
          hostUserId: data.hostUserId ?? req.authUser!.id,
          title: data.title,
          appointmentType: data.appointmentType,
          startsAt,
          endsAt,
          status: 'SCHEDULED',
          notes: data.notes,
          meetingUrl: checkedUrl.value,
          reminderMinutes: data.reminderMinutes,
          followUpReminderAt: new Date(endsAt.getTime() + 24 * 60 * 60_000),
        })
        .returning();

      if (data.createFollowUpTask) {
        await db.insert(tasks).values({
          organizationId: orgId,
          contactId: data.contactId ?? null,
          assignedUserId: data.hostUserId ?? req.authUser!.id,
          title: `Follow up after: ${data.title}`,
          description: 'Send call summary and proposal next steps.',
          priority: 'HIGH',
          status: 'TODO',
          dueAt: new Date(endsAt.getTime() + 24 * 60 * 60_000),
        });
      }

      await logActivity({
        organizationId: orgId,
        userId: req.authUser!.id,
        action: 'appointment.booked',
        entityType: 'appointment',
        entityId: String(created.id),
        summary: `Booked "${created.title}" (${created.appointmentType})`,
      });

      await executeWorkflowsForEvent({
        organizationId: orgId,
        triggerType: 'APPOINTMENT_BOOKED',
        userId: req.authUser!.id,
        contactId: created.contactId,
        metadata: { appointmentId: created.id, appointmentType: created.appointmentType },
      });

      res.status(201).json({ appointment: created });
    } catch (error) {
      console.error('Create appointment failed:', error);
      res.status(500).json({ error: 'Could not book appointment.' });
    }
  },
);

router.patch(
  '/appointments/:id',
  requireAuth,
  requireOrganization,
  requireModuleAccess('calendar', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid appointment ID.' });
      return;
    }

    const parsed = updateAppointmentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid appointment update.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    const data = parsed.data;

    try {
      const [existing] = await db
        .select()
        .from(appointments)
        .where(and(eq(appointments.id, id), eq(appointments.organizationId, orgId)))
        .limit(1);

      if (!existing) {
        res.status(404).json({ error: 'Appointment not found.' });
        return;
      }

      let nextStart = existing.startsAt;
      let nextEnd = existing.endsAt;
      if (data.startsAt !== undefined) {
        const parsedStart = parseOptionalDate(data.startsAt);
        if (!parsedStart.ok || !parsedStart.date) {
          res.status(400).json({ error: 'Invalid start date/time.' });
          return;
        }
        nextStart = parsedStart.date;
      }
      if (data.startsAt !== undefined || data.durationMinutes !== undefined) {
        const durMs = data.durationMinutes
          ? data.durationMinutes * 60_000
          : existing.endsAt.getTime() - existing.startsAt.getTime();
        nextEnd = new Date(nextStart.getTime() + durMs);
      }

      let nextMeetingUrl = existing.meetingUrl;
      if (data.meetingUrl !== undefined) {
        const checkedUrl = sanitizeHttpsUrl(data.meetingUrl);
        if (!checkedUrl.ok) {
          res.status(400).json({ error: 'Meeting URL must be a valid https:// link.' });
          return;
        }
        nextMeetingUrl = checkedUrl.value;
      }

      const [updated] = await db
        .update(appointments)
        .set({
          ...(data.title !== undefined ? { title: data.title } : {}),
          ...(data.appointmentType !== undefined
            ? { appointmentType: data.appointmentType }
            : {}),
          ...(data.status !== undefined ? { status: data.status } : {}),
          ...(data.notes !== undefined ? { notes: data.notes } : {}),
          ...(data.meetingUrl !== undefined ? { meetingUrl: nextMeetingUrl } : {}),
          startsAt: nextStart,
          endsAt: nextEnd,
        })
        .where(and(eq(appointments.id, id), eq(appointments.organizationId, orgId)))
        .returning();

      await logActivity({
        organizationId: orgId,
        userId: req.authUser!.id,
        action: 'appointment.updated',
        entityType: 'appointment',
        entityId: String(id),
        summary: `Updated appointment "${updated.title}" (${updated.status})`,
      });

      res.json({ appointment: updated });
    } catch (error) {
      console.error('Update appointment failed:', error);
      res.status(500).json({ error: 'Could not update appointment.' });
    }
  },
);

router.delete(
  '/appointments/:id',
  requireAuth,
  requireOrganization,
  requireModuleAccess('calendar', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid appointment ID.' });
      return;
    }

    try {
      const deleted = await db
        .delete(appointments)
        .where(and(eq(appointments.id, id), eq(appointments.organizationId, req.activeOrg!.id)))
        .returning({ id: appointments.id });
      if (deleted.length === 0) {
        res.status(404).json({ error: 'Appointment not found.' });
        return;
      }
      res.json({ ok: true });
    } catch (error) {
      console.error('Delete appointment failed:', error);
      res.status(500).json({ error: 'Could not delete appointment.' });
    }
  },
);

export default router;

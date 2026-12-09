import { and, asc, desc, eq, ilike, or } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { contacts, conversations, emailSuppressions, integrations, messages } from '../db/schema.ts';
import {
  dispatchEmailViaProvider,
  getConfiguredEmailProviderStatus,
} from '../lib/email-provider.ts';
import { logActivity } from '../lib/tenant.ts';
import { getOrgUserMap, verifyOrgMember } from '../lib/validation.ts';
import {
  type AuthRequest,
  requireAuth,
  requireModuleAccess,
  requireOrganization,
} from '../middleware/auth.ts';

const router = Router();
router.use(requireAuth, requireOrganization, requireModuleAccess('conversations', 'read'));

const createConvSchema = z.object({
  contactId: z.number().int().positive().nullable().optional(),
  channel: z.enum(['EMAIL', 'INTERNAL_NOTE']).default('EMAIL'),
  subject: z.string().trim().min(2).max(180),
  body: z.string().trim().min(1).max(8000),
});

const addMessageSchema = z.object({
  channel: z.enum(['EMAIL', 'INTERNAL_NOTE']).default('EMAIL'),
  body: z.string().trim().min(1).max(8000),
});

const updateConvSchema = z.object({
  status: z.enum(['OPEN', 'CLOSED']).optional(),
  assignedUserId: z.number().int().positive().nullable().optional(),
});

async function getOrgConnectedGmailEmail(orgId: number): Promise<string | null> {
  const rows = await db
    .select({ status: integrations.status, config: integrations.config })
    .from(integrations)
    .where(and(eq(integrations.organizationId, orgId), eq(integrations.providerKey, 'email_smtp')))
    .limit(1);
  if (rows.length === 0 || rows[0].status !== 'CONNECTED') return null;
  const email = rows[0].config['connectedEmail'];
  return typeof email === 'string' && email.trim() ? email.trim() : null;
}

router.get('/', requireAuth, requireOrganization, async (req: AuthRequest, res) => {
  const orgId = req.activeOrg!.id;
  const q = typeof req.query['q'] === 'string' ? req.query['q'].trim() : '';
  const channel = typeof req.query['channel'] === 'string' ? req.query['channel'].trim() : '';
  const status = typeof req.query['status'] === 'string' ? req.query['status'].trim() : '';
  const gmailToken = req.header('x-gmail-access-token')?.trim() || '';

  try {
    const conditions = [eq(conversations.organizationId, orgId)];
    if (q) {
      const pattern = `%${q}%`;
      conditions.push(
        or(
          ilike(conversations.subject, pattern),
          ilike(conversations.lastMessagePreview, pattern),
        )!,
      );
    }
    if (channel) conditions.push(eq(conversations.channel, channel));
    if (status) conditions.push(eq(conversations.status, status));

    const [rows, orgContacts, userMap, gmailEmail] = await Promise.all([
      db
        .select()
        .from(conversations)
        .where(and(...conditions))
        .orderBy(desc(conversations.lastMessageAt)),
      db
        .select({
          id: contacts.id,
          firstName: contacts.firstName,
          lastName: contacts.lastName,
          businessName: contacts.businessName,
          email: contacts.email,
          phone: contacts.phone,
          emailConsent: contacts.emailConsent,
        })
        .from(contacts)
        .where(eq(contacts.organizationId, orgId)),
      getOrgUserMap(orgId),
      getOrgConnectedGmailEmail(orgId),
    ]);

    const contactMap = new Map(orgContacts.map((c) => [c.id, c]));

    const hydrated = rows.map((conv) => {
      const contact = conv.contactId ? contactMap.get(conv.contactId) : undefined;
      return {
        ...conv,
        contactName: contact ? `${contact.firstName} ${contact.lastName}`.trim() : null,
        contactEmail: contact?.email ?? null,
        contactBusiness: contact?.businessName ?? null,
        assignedName: conv.assignedUserId ? userMap.get(conv.assignedUserId) ?? null : null,
      };
    });

    const emailProvider = getConfiguredEmailProviderStatus({
      gmailEmail,
      hasGmailToken: Boolean(gmailToken),
    });

    res.json({
      conversations: hydrated,
      channelStatus: {
        INTERNAL_NOTE: { connected: true, label: 'Ready (Local)' },
        EMAIL: {
          connected: emailProvider.ready,
          provider: emailProvider.provider,
          label: emailProvider.label,
          instructions: emailProvider.instructions,
        },
        SMS: {
          connected: false,
          label: 'Not Connected',
          instructions: 'Connect Twilio or a supported SMS provider in Settings -> Integrations.',
        },
        WHATSAPP: {
          connected: false,
          label: 'Not Connected',
          instructions: 'Requires official WhatsApp Business Platform API credentials.',
        },
        PHONE: {
          connected: false,
          label: 'Not Connected',
          instructions: 'Requires SIP / telephony provider integration.',
        },
        WEB_CHAT: {
          connected: false,
          label: 'Not Connected',
          instructions: 'Requires live chat widget deployment on published landing pages.',
        },
      },
    });
  } catch (error) {
    console.error('Failed to list conversations:', error);
    res.status(500).json({ error: 'Failed to load conversations.' });
  }
});

router.get('/:id', requireAuth, requireOrganization, async (req: AuthRequest, res) => {
  const id = Number(req.params['id']);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid conversation ID.' });
    return;
  }

  const orgId = req.activeOrg!.id;
  try {
    const [conv] = await db
      .select()
      .from(conversations)
      .where(and(eq(conversations.id, id), eq(conversations.organizationId, orgId)))
      .limit(1);

    if (!conv) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }

    if (conv.unreadCount > 0) {
      await db
        .update(conversations)
        .set({ unreadCount: 0 })
        .where(and(eq(conversations.id, id), eq(conversations.organizationId, orgId)));
    }

    const [threadMessages, contactRows, userMap] = await Promise.all([
      db
        .select()
        .from(messages)
        .where(and(eq(messages.conversationId, id), eq(messages.organizationId, orgId)))
        .orderBy(asc(messages.createdAt)),
      conv.contactId
        ? db
            .select()
            .from(contacts)
            .where(and(eq(contacts.id, conv.contactId), eq(contacts.organizationId, orgId)))
            .limit(1)
        : Promise.resolve([]),
      getOrgUserMap(orgId),
    ]);

    res.json({
      conversation: { ...conv, unreadCount: 0 },
      contact: contactRows[0] ?? null,
      messages: threadMessages.map((m) => ({
        ...m,
        senderName: m.senderUserId ? userMap.get(m.senderUserId) ?? 'Team Member' : 'Contact',
      })),
    });
  } catch (error) {
    console.error('Failed to load conversation thread:', error);
    res.status(500).json({ error: 'Failed to load thread.' });
  }
});

router.post(
  '/',
  requireAuth,
  requireOrganization,
  requireModuleAccess('conversations', 'write'),
  async (req: AuthRequest, res) => {
    const parsed = createConvSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid conversation.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    const data = parsed.data;

    try {
      let recipientEmail = '';
      if (data.contactId) {
        const [contact] = await db
          .select()
          .from(contacts)
          .where(and(eq(contacts.id, data.contactId), eq(contacts.organizationId, orgId)))
          .limit(1);

        if (!contact) {
          res.status(400).json({ error: 'Selected contact does not belong to this workspace.' });
          return;
        }
        recipientEmail = contact.email?.trim() || '';

        if (data.channel === 'EMAIL') {
          if (!contact.emailConsent) {
            res.status(400).json({
              error: 'Contact has opted out of email outreach. Add an Internal Note instead.',
            });
            return;
          }
          if (recipientEmail) {
            const suppressed = await db
              .select({ id: emailSuppressions.id })
              .from(emailSuppressions)
              .where(
                and(
                  eq(emailSuppressions.organizationId, orgId),
                  eq(emailSuppressions.email, recipientEmail.toLowerCase()),
                ),
              )
              .limit(1);
            if (suppressed.length > 0) {
              res.status(400).json({ error: 'Contact email is on the suppression list.' });
              return;
            }
          }
        }
      }

      const [conv] = await db
        .insert(conversations)
        .values({
          organizationId: orgId,
          contactId: data.contactId ?? null,
          assignedUserId: req.authUser!.id,
          channel: data.channel,
          subject: data.subject,
          lastMessagePreview: data.body.slice(0, 140),
          unreadCount: 0,
          status: 'OPEN',
          lastMessageAt: new Date(),
        })
        .returning();

      const gmailToken = req.header('x-gmail-access-token')?.trim() || '';
      const gmailEmail = await getOrgConnectedGmailEmail(orgId);
      const emailProvider = getConfiguredEmailProviderStatus({
        gmailEmail,
        hasGmailToken: Boolean(gmailToken),
      });

      let deliveryStatus = 'LOGGED_LOCAL';
      let dispatchNote = '';
      if (data.channel === 'EMAIL') {
        if (gmailToken && recipientEmail) {
          const dispatch = await dispatchEmailViaProvider({
            to: [recipientEmail],
            subject: data.subject,
            body: data.body,
            senderName: req.activeOrg!.name,
            senderEmail: req.activeOrg!.email,
            gmailAccessToken: gmailToken,
            gmailSenderEmail: gmailEmail,
          });
          deliveryStatus = dispatch.delivered ? 'SENT' : 'FAILED';
          dispatchNote = dispatch.note;
        } else if (emailProvider.ready && emailProvider.provider !== 'GMAIL') {
          deliveryStatus = 'QUEUED';
        }
      }

      await db.insert(messages).values({
        organizationId: orgId,
        conversationId: conv.id,
        senderUserId: req.authUser!.id,
        channel: data.channel,
        direction: data.channel === 'INTERNAL_NOTE' ? 'INTERNAL' : 'OUTBOUND',
        body: data.body,
        deliveryStatus,
      });

      await logActivity({
        organizationId: orgId,
        userId: req.authUser!.id,
        action: 'conversation.created',
        entityType: 'conversation',
        entityId: String(conv.id),
        summary: `Started ${data.channel} thread "${data.subject}"`,
      });

      res.status(201).json({ conversation: conv, deliveryStatus, dispatchNote });
    } catch (error) {
      console.error('Create conversation failed:', error);
      res.status(500).json({ error: 'Could not start conversation.' });
    }
  },
);

router.post(
  '/:id/messages',
  requireAuth,
  requireOrganization,
  requireModuleAccess('conversations', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid conversation ID.' });
      return;
    }

    const parsed = addMessageSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Message body required.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    const data = parsed.data;

    try {
      const [conv] = await db
        .select()
        .from(conversations)
        .where(and(eq(conversations.id, id), eq(conversations.organizationId, orgId)))
        .limit(1);

      if (!conv) {
        res.status(404).json({ error: 'Conversation not found.' });
        return;
      }

      let recipientEmail = '';
      if (data.channel === 'EMAIL' && conv.contactId) {
        const [contact] = await db
          .select({
            email: contacts.email,
            emailConsent: contacts.emailConsent,
          })
          .from(contacts)
          .where(and(eq(contacts.id, conv.contactId), eq(contacts.organizationId, orgId)))
          .limit(1);
        if (contact && !contact.emailConsent) {
          res.status(400).json({
            error: 'Email consent is disabled for this contact. Log an Internal Note instead.',
          });
          return;
        }
        recipientEmail = contact?.email?.trim() || '';
      }

      const gmailToken = req.header('x-gmail-access-token')?.trim() || '';
      const gmailEmail = await getOrgConnectedGmailEmail(orgId);
      const emailProvider = getConfiguredEmailProviderStatus({
        gmailEmail,
        hasGmailToken: Boolean(gmailToken),
      });

      let deliveryStatus = 'LOGGED_LOCAL';
      let dispatchNote = '';
      if (data.channel === 'EMAIL') {
        if (gmailToken && recipientEmail) {
          const dispatch = await dispatchEmailViaProvider({
            to: [recipientEmail],
            subject: conv.subject.toLowerCase().startsWith('re:') ? conv.subject : `Re: ${conv.subject}`,
            body: data.body,
            senderName: req.activeOrg!.name,
            senderEmail: req.activeOrg!.email,
            gmailAccessToken: gmailToken,
            gmailSenderEmail: gmailEmail,
          });
          deliveryStatus = dispatch.delivered ? 'SENT' : 'FAILED';
          dispatchNote = dispatch.note;
        } else if (emailProvider.ready && emailProvider.provider !== 'GMAIL') {
          deliveryStatus = 'QUEUED';
        }
      }

      const [msg] = await db
        .insert(messages)
        .values({
          organizationId: orgId,
          conversationId: id,
          senderUserId: req.authUser!.id,
          channel: data.channel,
          direction: data.channel === 'INTERNAL_NOTE' ? 'INTERNAL' : 'OUTBOUND',
          body: data.body,
          deliveryStatus,
        })
        .returning();

      await db
        .update(conversations)
        .set({
          lastMessagePreview: data.body.slice(0, 140),
          lastMessageAt: new Date(),
        })
        .where(and(eq(conversations.id, id), eq(conversations.organizationId, orgId)));

      res.status(201).json({ message: msg, dispatchNote });
    } catch (error) {
      console.error('Add message failed:', error);
      res.status(500).json({ error: 'Could not save message.' });
    }
  },
);

router.patch(
  '/:id',
  requireAuth,
  requireOrganization,
  requireModuleAccess('conversations', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid conversation ID.' });
      return;
    }

    const parsed = updateConvSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid conversation update.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    try {
      if (
        parsed.data.assignedUserId &&
        !(await verifyOrgMember(orgId, parsed.data.assignedUserId))
      ) {
        res.status(400).json({ error: 'Selected assignee does not belong to this workspace.' });
        return;
      }

      const [updated] = await db
        .update(conversations)
        .set({
          ...(parsed.data.status ? { status: parsed.data.status } : {}),
          ...(parsed.data.assignedUserId !== undefined
            ? { assignedUserId: parsed.data.assignedUserId }
            : {}),
        })
        .where(and(eq(conversations.id, id), eq(conversations.organizationId, orgId)))
        .returning();

      if (!updated) {
        res.status(404).json({ error: 'Conversation not found.' });
        return;
      }

      res.json({ conversation: updated });
    } catch (error) {
      console.error('Update conversation failed:', error);
      res.status(500).json({ error: 'Could not update conversation.' });
    }
  },
);

export default router;

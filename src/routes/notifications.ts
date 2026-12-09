import { and, desc, eq } from 'drizzle-orm';
import { Router } from 'express';
import { db } from '../db/index.ts';
import { notifications } from '../db/schema.ts';
import { type AuthRequest, requireAuth, requireOrganization } from '../middleware/auth.ts';

const router = Router();

router.get('/', requireAuth, requireOrganization, async (req: AuthRequest, res) => {
  try {
    const items = await db
      .select()
      .from(notifications)
      .where(eq(notifications.organizationId, req.activeOrg!.id))
      .orderBy(desc(notifications.createdAt))
      .limit(20);

    res.json({ notifications: items });
  } catch (error) {
    console.error('Failed to load notifications:', error);
    res.status(500).json({ error: 'Failed to load notifications.' });
  }
});

router.post('/:id/read', requireAuth, requireOrganization, async (req: AuthRequest, res) => {
  const id = Number(req.params['id']);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid notification ID.' });
    return;
  }

  try {
    await db
      .update(notifications)
      .set({ isRead: true })
      .where(
        and(
          eq(notifications.id, id),
          eq(notifications.organizationId, req.activeOrg!.id),
        ),
      );
    res.json({ ok: true });
  } catch (error) {
    console.error('Failed to mark notification read:', error);
    res.status(500).json({ error: 'Failed to update notification.' });
  }
});

router.post('/read-all', requireAuth, requireOrganization, async (req: AuthRequest, res) => {
  try {
    await db
      .update(notifications)
      .set({ isRead: true })
      .where(eq(notifications.organizationId, req.activeOrg!.id));
    res.json({ ok: true });
  } catch (error) {
    console.error('Failed to mark all notifications read:', error);
    res.status(500).json({ error: 'Failed to update notifications.' });
  }
});

export default router;

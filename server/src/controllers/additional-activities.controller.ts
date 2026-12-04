import { Response } from 'express';
import { prisma } from '../lib/prisma';
import { AuthenticatedRequest } from '../middleware/auth';

export const listAdditionalActivities = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const engagementId = req.query.engagement_id ? parseInt(req.query.engagement_id as string, 10) : undefined;

    const where: any = {};
    if (engagementId) {
      where.engagement_id = engagementId;
    }

    const activities = await prisma.additionalActivity.findMany({
      where,
      include: {
        engagement: {
          select: { engagement_id: true, client: { select: { client_name: true } } },
        },
        assignee: {
          select: { user_id: true, name: true, role: true },
        },
      },
      orderBy: { activity_id: 'asc' },
    });

    res.json({ success: true, data: activities });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

export const updateAdditionalActivity = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const activityId = parseInt(req.params.id, 10);
    const { status, mode, assigned_to } = req.body;

    const data: any = {};
    if (status) {
      data.status = status;
      if (status === 'Completed') data.completed_at = new Date();
    }
    if (mode) data.mode = mode;
    if (assigned_to !== undefined) data.assigned_to = assigned_to ? parseInt(assigned_to, 10) : null;

    const updated = await prisma.additionalActivity.update({
      where: { activity_id: activityId },
      data,
      include: {
        assignee: { select: { user_id: true, name: true, role: true } },
      },
    });

    res.json({ success: true, data: updated });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

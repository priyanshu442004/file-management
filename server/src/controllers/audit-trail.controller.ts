import { Response } from 'express';
import { prisma } from '../lib/prisma';
import { AuthenticatedRequest } from '../middleware/auth';

// GET /audit-trail?search=&entity_type=&actor_id=&from=&to=&page=&page_size=
export const listAuditTrail = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { search, entity_type, actor_id, from, to } = req.query as Record<string, string | undefined>;
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const pageSize = Math.min(200, Math.max(10, parseInt(String(req.query.page_size || '50'), 10) || 50));

    const where: any = {};
    if (entity_type && entity_type !== 'ALL') where.entity_type = entity_type;
    if (actor_id && actor_id !== 'ALL') where.actor_id = parseInt(actor_id, 10);
    if (from || to) {
      where.timestamp = {};
      if (from) where.timestamp.gte = new Date(`${from}T00:00:00`);
      if (to) where.timestamp.lte = new Date(`${to}T23:59:59.999`);
    }
    if (search && search.trim()) {
      const q = search.trim();
      where.OR = [
        { action: { contains: q, mode: 'insensitive' } },
        { details: { contains: q, mode: 'insensitive' } },
        { entity_type: { contains: q, mode: 'insensitive' } },
        { ip_address: { contains: q } },
        { location: { contains: q, mode: 'insensitive' } },
        { actor: { name: { contains: q, mode: 'insensitive' } } },
      ];
    }

    const [total, logs, entityTypes, actors] = await Promise.all([
      prisma.auditActivityLog.count({ where }),
      prisma.auditActivityLog.findMany({
        where,
        include: { actor: { select: { user_id: true, name: true, role: true, email: true } } },
        orderBy: { timestamp: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.auditActivityLog.findMany({ distinct: ['entity_type'], select: { entity_type: true } }),
      prisma.user.findMany({
        where: { activity_logs: { some: {} } },
        select: { user_id: true, name: true, role: true },
        orderBy: { name: 'asc' },
      }),
    ]);

    res.json({
      success: true,
      data: logs,
      total,
      page,
      page_size: pageSize,
      entity_types: entityTypes.map((e) => e.entity_type).filter((t) => t !== 'User').sort(),
      actors,
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

import { Response } from 'express';
import { prisma } from '../lib/prisma';
import { AuthenticatedRequest } from '../middleware/auth';
import { CATEGORY_TO_PHASE_MAP, BLUEPRINT_PHASES } from '../../../shared/types';

// In-memory cache for ultra-fast instant responses (0-1ms)
let cachedAuditTypes: any = null;
const cachedChecklists = new Map<number, any>();

/** Drop the cached lists after the master checklists change (library import). */
export const clearAuditTypeCache = () => {
  cachedAuditTypes = null;
  cachedChecklists.clear();
};

export const listAuditTypes = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (cachedAuditTypes) {
      res.json({ success: true, data: cachedAuditTypes });
      return;
    }

    const types = await prisma.auditType.findMany({
      include: {
        _count: {
          select: {
            checklist_items: true,
            engagements: true,
          },
        },
      },
      orderBy: { audit_type_id: 'asc' },
    });

    cachedAuditTypes = types;
    res.json({ success: true, data: types });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

export const getAuditTypeChecklist = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const auditTypeId = parseInt(req.params.id, 10);

    if (cachedChecklists.has(auditTypeId)) {
      res.json(cachedChecklists.get(auditTypeId));
      return;
    }

    const auditType = await prisma.auditType.findUnique({
      where: { audit_type_id: auditTypeId },
      include: {
        checklist_items: {
          orderBy: { checklist_item_id: 'asc' },
        },
      },
    });

    if (!auditType) {
      res.status(404).json({ error: 'Audit type not found.' });
      return;
    }

    // Group checklist items by both 5 Blueprint phases and 7 Excel categories
    const groupedByPhase: Record<string, any[]> = {};
    for (const phase of BLUEPRINT_PHASES) {
      groupedByPhase[phase] = [];
    }

    const groupedByCategory: Record<string, any[]> = {};

    for (const item of auditType.checklist_items) {
      const phase = CATEGORY_TO_PHASE_MAP[item.phase_category] || 'Phase 1: Planning';
      if (!groupedByPhase[phase]) {
        groupedByPhase[phase] = [];
      }
      groupedByPhase[phase].push(item);

      if (!groupedByCategory[item.phase_category]) {
        groupedByCategory[item.phase_category] = [];
      }
      groupedByCategory[item.phase_category].push(item);
    }

    const responseData = {
      success: true,
      audit_type: {
        audit_type_id: auditType.audit_type_id,
        audit_name: auditType.audit_name,
        description: auditType.description,
        total_items: auditType.checklist_items.length,
      },
      grouped_by_phase: groupedByPhase,
      grouped_by_category: groupedByCategory,
      all_items: auditType.checklist_items,
    };

    cachedChecklists.set(auditTypeId, responseData);
    res.json(responseData);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

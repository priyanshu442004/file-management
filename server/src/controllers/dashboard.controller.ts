import { Response } from 'express';
import { prisma } from '../lib/prisma';
import { AuthenticatedRequest } from '../middleware/auth';
import { CATEGORY_TO_PHASE_MAP, BLUEPRINT_PHASES, UserRole, getVisibleSubordinateRoles, isDoneStatus } from '../../../shared/types';
import { statsOf, visibleRows } from './engagements.controller';

const DAY = 1000 * 60 * 60 * 24;
/** Points of work listed for one person on the dashboard. */
const MY_WORK_LIMIT = 8;

export const getDashboardMetrics = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const callerRole = (req.user?.role || 'Article Trainee') as UserRole;
    const callerId = req.user?.user_id || 0;
    const visibleRoles = getVisibleSubordinateRoles(callerRole);

    const [clientsCount, visibleUsers, engagements, logs] = await Promise.all([
      prisma.client.count(),
      prisma.user.findMany({
        where: { role: { in: visibleRoles }, is_active: true },
        select: { user_id: true, name: true, role: true },
        orderBy: { name: 'asc' },
      }),
      prisma.auditEngagement.findMany({
        select: {
          engagement_id: true,
          start_date: true,
          end_date: true,
          status: true,
          checklist_layout: true,
          client: { select: { client_id: true, client_name: true, profile_pic_key: true } },
          audit_type: { select: { audit_name: true } },
          working_items: {
            select: {
              working_id: true,
              status: true,
              is_hidden: true,
              display_category: true,
              custom_title: true,
              custom_ref: true,
              performed_by: true,
              reviewed_by: true,
              checklist_item: true,
            },
          },
        },
        orderBy: { end_date: 'asc' },
      }),
      prisma.auditActivityLog.findMany({
        where: {
          action: { not: 'USER_LOGIN' },
          ...(callerRole === 'Super Admin'
            ? {}
            : { OR: [{ actor_id: callerId }, { actor: { role: { in: visibleRoles } } }] }),
        },
        take: 8,
        orderBy: { timestamp: 'desc' },
        include: { actor: { select: { user_id: true, name: true, role: true } } },
      }),
    ]);

    const today = Date.now();
    const rowsOf = new Map<number, any[]>(engagements.map((e) => [e.engagement_id, visibleRows(e)]));
    const active = engagements.filter((e) => e.status !== 'Completed');
    const activeRows = active.flatMap((e) => rowsOf.get(e.engagement_id)!.map((w) => ({ ...w, eng: e })));

    const roleBreakdown: Record<string, number> = {};
    for (const r of visibleRoles) roleBreakdown[r] = visibleUsers.filter((u) => u.role === r).length;

    const phaseBreakdown = BLUEPRINT_PHASES.map((phase) => ({
      phase,
      ...statsOf(activeRows.filter((w) => CATEGORY_TO_PHASE_MAP[w.checklist_item.phase_category] === phase)),
    }));

    const engagementList = engagements.map((e) => ({
      engagement_id: e.engagement_id,
      client: e.client,
      audit_name: e.audit_type.audit_name,
      start_date: e.start_date,
      end_date: e.end_date,
      status: e.status,
      days_left: Math.ceil((e.end_date.getTime() - today) / DAY),
      stats: statsOf(rowsOf.get(e.engagement_id)!),
    }));

    // Work waiting for the caller: finished checklists to review, then their own open ones
    const toReview = activeRows.filter(
      (w) => w.reviewed_by === callerId && ['Completed', 'Modified Since Reviewed'].includes(w.status)
    );
    const toDo = activeRows.filter((w) => w.performed_by === callerId && !isDoneStatus(w.status));
    const workRow = (kind: 'review' | 'do') => (w: any) => ({
      kind,
      working_id: w.working_id,
      engagement_id: w.eng.engagement_id,
      client_name: w.eng.client.client_name,
      title: w.custom_title || w.checklist_item.procedure,
      status: w.status,
      end_date: w.eng.end_date,
    });

    // Checklists per person: the caller and the roles below them
    const people = new Map(visibleUsers.map((u) => [u.user_id, u]));
    if (req.user && !people.has(callerId)) people.set(callerId, { user_id: callerId, name: req.user.name, role: callerRole });
    const workload = [...people.values()]
      .map((u) => {
        const mine = activeRows.filter((w) => w.performed_by === u.user_id);
        return { ...u, ...statsOf(mine) };
      })
      .filter((u) => u.total > 0)
      .sort((a, b) => b.total - b.completedOrPending - (a.total - a.completedOrPending));

    res.json({
      success: true,
      data: {
        caller_role: callerRole,
        visible_roles: visibleRoles,
        subordinate_breakdown: roleBreakdown,
        summary: {
          clientsCount,
          usersCount: visibleUsers.length,
          engagementsCount: engagements.length,
          activeEngagements: active.length,
          checklists: statsOf(activeRows),
        },
        phaseBreakdown,
        engagements: engagementList,
        my_work: {
          review_count: toReview.length,
          todo_count: toDo.length,
          items: [...toReview.map(workRow('review')), ...toDo.map(workRow('do'))].slice(0, MY_WORK_LIMIT),
        },
        workload,
        recentLogs: logs,
      },
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

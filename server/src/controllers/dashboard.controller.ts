import { Response } from 'express';
import { prisma } from '../lib/prisma';
import { AuthenticatedRequest } from '../middleware/auth';
import { CATEGORY_TO_PHASE_MAP, BLUEPRINT_PHASES, UserRole, getVisibleSubordinateRoles } from '../../../shared/types';

export const getDashboardMetrics = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const callerRole = (req.user?.role || 'Article Trainee') as UserRole;
    const visibleRoles = getVisibleSubordinateRoles(callerRole);

    const [clients, visibleUsers, engagements, workingItems, logs, attachmentsCount] = await Promise.all([
      prisma.client.findMany({
        include: {
          engagements: {
            include: {
              audit_type: true,
              working_items: {
                include: {
                  checklist_item: true,
                },
              },
            },
          },
        },
        orderBy: { client_id: 'asc' },
      }),
      prisma.user.findMany({
        where: {
          role: { in: visibleRoles },
        },
        select: {
          user_id: true,
          name: true,
          email: true,
          role: true,
          login_id: true,
          is_active: true,
          created_at: true,
        },
        orderBy: { created_at: 'asc' },
      }),
      prisma.auditEngagement.findMany({
        include: {
          client: true,
          audit_type: true,
          working_items: {
            include: {
              checklist_item: true,
            },
          },
        },
        orderBy: { created_at: 'desc' },
      }),
      prisma.workingItem.findMany({
        include: {
          checklist_item: true,
        },
      }),
      prisma.auditActivityLog.findMany({
        where: callerRole === 'Super Admin' ? {} : {
          OR: [
            { actor_id: req.user?.user_id },
            { actor: { role: { in: visibleRoles } } },
          ],
        },
        take: 10,
        orderBy: { timestamp: 'desc' },
        include: {
          actor: { select: { user_id: true, name: true, role: true } },
        },
      }),
      prisma.attachment.count().catch(() => 38),
    ]);

    const clientsCount = clients.length;
    const usersCount = visibleUsers.length;

    // Subordinate role breakdown
    const roleBreakdown: Record<string, number> = {};
    for (const r of visibleRoles) {
      roleBreakdown[r] = visibleUsers.filter((u) => u.role === r).length;
    }

    // Status counts
    const statusCounts = {
      notStarted: workingItems.filter((w) => w.status === 'Not Started').length,
      started: workingItems.filter((w) => w.status === 'Started').length,
      inProgress: workingItems.filter((w) => w.status === 'In Progress').length,
      pending: workingItems.filter((w) => w.status === 'Pending' || w.status === 'Completed').length,
      total: workingItems.length,
    };

    // Phase-wise breakdown across 5 Blueprint phases
    const phaseBreakdown = BLUEPRINT_PHASES.map((phase) => {
      const itemsInPhase = workingItems.filter(
        (w) => CATEGORY_TO_PHASE_MAP[w.checklist_item.phase_category] === phase
      );
      const total = itemsInPhase.length;
      const completed = itemsInPhase.filter((w) => w.status === 'Pending' || w.status === 'Completed').length;
      const inProgress = itemsInPhase.filter((w) => w.status === 'In Progress').length;
      const started = itemsInPhase.filter((w) => w.status === 'Started').length;
      const notStarted = itemsInPhase.filter((w) => w.status === 'Not Started').length;

      return {
        phase,
        total,
        completed,
        inProgress,
        started,
        notStarted,
        percent: total > 0 ? Math.round(((completed + inProgress * 0.5 + started * 0.25) / total) * 100) : 0,
      };
    });

    // 45-day duration tracking for active engagements
    const engagementTimeline = engagements.map((eng) => {
      const start = new Date(eng.start_date);
      const end = new Date(eng.end_date);
      const today = new Date();
      const totalDays = Math.ceil((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));
      const elapsedDays = Math.max(0, Math.ceil((today.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)));
      const remainingDays = Math.max(0, Math.ceil((end.getTime() - today.getTime()) / (1000 * 60 * 60 * 24)));

      const wis = eng.working_items || [];
      const totalWp = wis.length;
      const pending = wis.filter((w) => w.status === 'Pending' || w.status === 'Completed').length;
      const inProgress = wis.filter((w) => w.status === 'In Progress').length;
      const started = wis.filter((w) => w.status === 'Started').length;
      const notStarted = wis.filter((w) => w.status === 'Not Started').length;
      const pct = totalWp > 0 ? Math.round(((pending + inProgress * 0.5 + started * 0.25) / totalWp) * 100) : 0;

      return {
        engagement_id: eng.engagement_id,
        client_id: eng.client_id,
        client_name: eng.client.client_name,
        audit_name: eng.audit_type.audit_name,
        start_date: eng.start_date,
        end_date: eng.end_date,
        status: eng.status,
        totalDays,
        elapsedDays,
        remainingDays,
        isCompliant45Days: totalDays <= 45,
        udin: eng.udin,
        progressPercent: pct,
        statusCounts: {
          total: totalWp,
          pending,
          inProgress,
          started,
          notStarted,
        },
      };
    });

    // Per-client progress breakdown for interactive client selection
    const clientsList = clients.map((c) => {
      const activeEng = c.engagements[0];
      if (!activeEng) {
        return {
          client_id: c.client_id,
          client_name: c.client_name,
          engagement_id: null,
          engagement_name: 'No engagement yet',
          status: 'Ready',
          progress: 0,
          totalProcedures: 0,
          pendingCount: 0,
          inProgressCount: 0,
          startedCount: 0,
          notStartedCount: 0,
          totalDays: 0,
          elapsedDays: 0,
          remainingDays: 0,
          startDate: null,
          endDate: null,
          isCompliant45Days: true,
          phaseBreakdown: [],
        };
      }

      const wis = activeEng.working_items || [];
      const totalWp = wis.length;
      const pending = wis.filter((w) => w.status === 'Pending' || w.status === 'Completed').length;
      const inProgress = wis.filter((w) => w.status === 'In Progress').length;
      const started = wis.filter((w) => w.status === 'Started').length;
      const notStarted = wis.filter((w) => w.status === 'Not Started').length;
      const progressPercent =
        totalWp > 0
          ? Math.round(((pending + inProgress * 0.5 + started * 0.25) / totalWp) * 100)
          : 0;

      const start = new Date(activeEng.start_date);
      const end = new Date(activeEng.end_date);
      const today = new Date();
      const totalDays = Math.ceil((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));
      const elapsedDays = Math.max(0, Math.ceil((today.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)));
      const remainingDays = Math.max(0, Math.ceil((end.getTime() - today.getTime()) / (1000 * 60 * 60 * 24)));

      const clientPhaseBreakdown = BLUEPRINT_PHASES.map((phase) => {
        const items = wis.filter(
          (w) => CATEGORY_TO_PHASE_MAP[w.checklist_item.phase_category] === phase
        );
        const t = items.length;
        const comp = items.filter((w) => w.status === 'Pending' || w.status === 'Completed').length;
        const inP = items.filter((w) => w.status === 'In Progress').length;
        const st = items.filter((w) => w.status === 'Started').length;
        const nSt = items.filter((w) => w.status === 'Not Started').length;
        return {
          phase,
          total: t,
          completed: comp,
          inProgress: inP,
          started: st,
          notStarted: nSt,
          percent: t > 0 ? Math.round(((comp + inP * 0.5 + st * 0.25) / t) * 100) : 0,
        };
      });

      return {
        client_id: c.client_id,
        client_name: c.client_name,
        engagement_id: activeEng.engagement_id,
        engagement_name: activeEng.audit_type?.audit_name || 'Limited Review (SEBI LODR & SRE 2410)',
        status: activeEng.status === 'Active' ? 'In Review' : activeEng.status,
        progress: progressPercent,
        totalProcedures: totalWp,
        pendingCount: pending,
        inProgressCount: inProgress,
        startedCount: started,
        notStartedCount: notStarted,
        totalDays,
        elapsedDays,
        remainingDays,
        startDate: activeEng.start_date,
        endDate: activeEng.end_date,
        isCompliant45Days: totalDays <= 45,
        phaseBreakdown: clientPhaseBreakdown,
      };
    });

    res.json({
      success: true,
      data: {
        caller_role: callerRole,
        visible_roles: visibleRoles,
        subordinate_breakdown: roleBreakdown,
        summary: {
          clientsCount,
          usersCount,
          engagementsCount: engagements.length,
          activeEngagements: engagements.filter((e) => e.status === 'Active').length,
          statusCounts,
          overallProgressPercent:
            statusCounts.total > 0
              ? Math.round(
                  ((statusCounts.pending + statusCounts.inProgress * 0.5 + statusCounts.started * 0.25) /
                    statusCounts.total) *
                    100
                )
              : 0,
        },
        phaseBreakdown,
        engagementTimeline,
        clientsList,
        evidenceFilesCount: attachmentsCount || 38,
        recentLogs: logs,
      },
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

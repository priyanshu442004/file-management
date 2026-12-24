import { Response } from 'express';
import { prisma } from '../lib/prisma';
import { AuthenticatedRequest } from '../middleware/auth';
import { CATEGORY_TO_PHASE_MAP, BLUEPRINT_PHASES, UserRole, getVisibleSubordinateRoles, isDoneStatus } from '../../../shared/types';
import { statsOf, visibleRows } from './engagements.controller';

const DAY = 1000 * 60 * 60 * 24;
/** Longest working window of an engagement, in days. */
const MAX_DAYS = 45;
const ONBOARDING_MONTHS = 6;

/** Counts by the statuses people see: 'Pending' is stored for Reviewed, legacy 'Started' reads In Progress. */
const mixOf = (rows: any[]) => {
  const n = (...s: string[]) => rows.filter((w) => s.includes(w.status)).length;
  return {
    total: rows.length,
    notStarted: n('Not Started'),
    inProgress: n('Started', 'In Progress'),
    completed: n('Completed', 'Modified Since Reviewed'),
    reviewed: n('Pending'),
    percent: statsOf(rows).percent,
  };
};

/** Statutory audits are filed under Sections A-E; they count towards the same five phases. */
const SECTION_PHASE: Record<string, number> = { A: 0, B: 0, C: 2, D: 4, E: 4 };
const headingOf = (w: any): string => w.display_category || w.checklist_item.phase_category;
const phaseOf = (w: any): string => {
  const mapped = CATEGORY_TO_PHASE_MAP[headingOf(w)] || CATEGORY_TO_PHASE_MAP[w.checklist_item.phase_category];
  if (mapped) return mapped;
  const section = /^\s*section\s+([a-e])\b/i.exec(headingOf(w)) || /^\s*section\s+([a-e])\b/i.exec(w.checklist_item.phase_category);
  return section ? BLUEPRINT_PHASES[SECTION_PHASE[section[1].toUpperCase()]] : 'Other';
};

/** An engagement's own headings in order: the five phases, or Sections A-E of a statutory audit. */
const stagesOf = (rows: any[]) => {
  const groups = new Map<string, any[]>();
  [...rows]
    .sort((a, b) => a.checklist_item.checklist_item_id - b.checklist_item.checklist_item_id)
    .forEach((w) => {
      const name = CATEGORY_TO_PHASE_MAP[headingOf(w)] || headingOf(w);
      groups.set(name, [...(groups.get(name) || []), w]);
    });
  const at = (n: string) => (BLUEPRINT_PHASES as readonly string[]).indexOf(n);
  return [...groups]
    .sort(([a], [b]) => (at(a) >= 0 && at(b) >= 0 ? at(a) - at(b) : /^section\b/i.test(a) && /^section\b/i.test(b) ? a.localeCompare(b) : 0))
    .map(([name, list]) => ({ name, ...mixOf(list) }));
};

/** Where an engagement sits: nothing started, work going on, all done and waiting for sign-off, signed off. */
type Stage = 'Not started' | 'Active' | 'In review' | 'Signed off';
const stageOf = (status: string, m: ReturnType<typeof mixOf>): Stage =>
  status === 'Completed'
    ? 'Signed off'
    : m.total > 0 && m.completed + m.reviewed === m.total
    ? 'In review'
    : m.notStarted === m.total
    ? 'Not started'
    : 'Active';

/** Points of work listed for one person on the dashboard. */
const MY_WORK_LIMIT = 8;

export const getDashboardMetrics = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const callerRole = (req.user?.role || 'Article Trainee') as UserRole;
    const callerId = req.user?.user_id || 0;
    const visibleRoles = getVisibleSubordinateRoles(callerRole);

    const [clients, visibleUsers, engagements, logs, evidenceFiles, openQueries] = await Promise.all([
      prisma.client.findMany({
        select: { client_id: true, client_name: true, profile_pic_key: true, created_at: true },
        orderBy: { client_name: 'asc' },
      }),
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
          udin: true,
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
      prisma.attachment.count(),
      prisma.subChecklistItem.count({
        where: {
          is_hidden: false,
          AND: [{ query_comment: { not: null } }, { query_comment: { not: '' } }],
          working_item: { is_hidden: false, engagement: { status: { not: 'Completed' } } },
        },
      }),
    ]);

    const today = Date.now();
    const rowsOf = new Map<number, any[]>(engagements.map((e) => [e.engagement_id, visibleRows(e)]));
    const active = engagements.filter((e) => e.status !== 'Completed');
    const activeRows = active.flatMap((e) => rowsOf.get(e.engagement_id)!.map((w) => ({ ...w, eng: e })));

    const roleBreakdown: Record<string, number> = {};
    for (const r of visibleRoles) roleBreakdown[r] = visibleUsers.filter((u) => u.role === r).length;

    const phaseBreakdown = BLUEPRINT_PHASES.map((phase) => ({ phase: phase as string, ...mixOf(activeRows.filter((w) => phaseOf(w) === phase)) }));
    const otherRows = activeRows.filter((w) => phaseOf(w) === 'Other');

    const engagementList = engagements.map((e) => {
      const rows = rowsOf.get(e.engagement_id)!;
      const mix = mixOf(rows);
      return {
        engagement_id: e.engagement_id,
        client: e.client,
        audit_name: e.audit_type.audit_name,
        start_date: e.start_date,
        end_date: e.end_date,
        status: e.status,
        stage: stageOf(e.status, mix),
        total_days: Math.max(1, Math.round((e.end_date.getTime() - e.start_date.getTime()) / DAY)),
        elapsed_days: Math.max(0, Math.floor((today - e.start_date.getTime()) / DAY)),
        days_left: Math.ceil((e.end_date.getTime() - today) / DAY),
        mix,
        stages: stagesOf(rows),
      };
    });

    // Each client with the engagement that needs attention first (open before signed off, nearest end date)
    const clientsList = clients.map((c) => {
      const own = engagementList.filter((e) => e.client.client_id === c.client_id);
      return { ...c, engagement_id: (own.find((e) => e.status !== 'Completed') || own[own.length - 1])?.engagement_id ?? null };
    });

    // Clients in the portfolio at the end of each of the last months
    const now = new Date();
    const onboarding = Array.from({ length: ONBOARDING_MONTHS }, (_, i) => {
      const from = new Date(now.getFullYear(), now.getMonth() - (ONBOARDING_MONTHS - 1 - i), 1);
      const to = new Date(from.getFullYear(), from.getMonth() + 1, 1);
      return { month: from.toISOString(), label: from.toLocaleDateString('en-IN', { month: 'short' }), count: clients.filter((c) => c.created_at < to).length };
    });

    const pipeline = (['Not started', 'Active', 'In review', 'Signed off'] as Stage[]).map((stage) => ({
      stage,
      count: engagementList.filter((e) => e.stage === stage).length,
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
        const current = mine.find((w) => ['Started', 'In Progress'].includes(w.status));
        const next = current || mine.find((w) => w.status === 'Not Started');
        return {
          ...u,
          ...mixOf(mine),
          task: next
            ? { title: next.custom_title || next.checklist_item.procedure, client_name: next.eng.client.client_name, working_id: next.working_id, engagement_id: next.eng.engagement_id, started: !!current }
            : null,
        };
      })
      .filter((u) => u.total > 0)
      .sort((a, b) => b.notStarted + b.inProgress - (a.notStarted + a.inProgress));

    res.json({
      success: true,
      data: {
        caller_role: callerRole,
        visible_roles: visibleRoles,
        subordinate_breakdown: roleBreakdown,
        summary: {
          clientsCount: clients.length,
          usersCount: visibleUsers.length,
          engagementsCount: engagements.length,
          activeEngagements: active.length,
          checklists: mixOf(activeRows),
        },
        phaseBreakdown,
        otherPhase: otherRows.length ? { phase: 'Other', ...mixOf(otherRows) } : null,
        engagements: engagementList,
        clientsList,
        onboarding,
        pipeline,
        max_days: MAX_DAYS,
        evidence_files: evidenceFiles,
        past_due: activeRows.filter((w) => w.eng.end_date.getTime() < today && !isDoneStatus(w.status)).length,
        decisions: {
          sign_off: active.filter((e) => !e.udin).length,
          to_review: activeRows.filter((w) => ['Completed', 'Modified Since Reviewed'].includes(w.status)).length,
          no_reviewer: activeRows.filter((w) => !w.reviewed_by).length,
          open_queries: openQueries,
        },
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

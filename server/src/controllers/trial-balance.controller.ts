import { Response } from 'express';
import { prisma } from '../lib/prisma';
import { AuthenticatedRequest } from '../middleware/auth';
import { bestMatch, isLeadSchedule, pickLeadSchedule, rowTitle } from '../lib/trial-balance';
import { ensureEngagementSubItems, recomputeParentStatus } from './sub-checklist.controller';

/**
 * Trial balance import (client feedback, 16 Dec 2026).
 *
 * The browser reads the TB file (Excel / CSV) and sends its lines; the server suggests which
 * checklist row each TB "Group" belongs to, the team confirms the links, and the import replaces
 * the engagement's previous trial balance. The lines of a group then show on the lead schedule of
 * its checklist row (the point named "Lead Schedule ..." / "LS- ...").
 */

const MAX_LINES = 20000;

/** Checklist rows of an engagement, with their lead schedules. */
const engagementRows = async (engagementId: number) => {
  const rows = await prisma.workingItem.findMany({
    where: { engagement_id: engagementId },
    select: {
      working_id: true,
      custom_title: true,
      is_hidden: true,
      checklist_item: { select: { item_ref: true, procedure: true, phase_category: true } },
      sub_items: { select: { sub_id: true, description: true, item_kind: true, is_hidden: true } },
    },
    orderBy: [{ sort_index: 'asc' }, { working_id: 'asc' }],
  });
  return rows.map((r) => ({
    working_id: r.working_id,
    ref: r.checklist_item.item_ref,
    title: rowTitle(r.custom_title, r.checklist_item.procedure),
    category: r.checklist_item.phase_category,
    hidden: r.is_hidden,
    leads: r.sub_items
      .filter((s) => s.item_kind !== 'folder' && isLeadSchedule(s.description))
      .map((s) => ({ sub_id: s.sub_id, description: s.description.replace(/<[^>]*>/g, '').trim() })),
  }));
};

const LEAD_ACTION = 'AUTO_LEAD_SCHEDULE';

/**
 * A checklist row with trial balance lines but no lead schedule gets one: an Excel point named
 * "Lead Schedule - <checklist>", added at the end so existing point numbers stay the same. The
 * browser fills it from the trial balance the first time it is opened.
 * It is created once per import: a team that deletes it does not get it back until the next import.
 */
export const ensureLeadSchedule = async (workingId: number, actorId?: number | null): Promise<boolean> => {
  const first = await prisma.trialBalanceLine.findFirst({ where: { working_id: workingId }, select: { engagement_id: true } });
  if (!first) return false;
  const imp = await prisma.trialBalanceImport.findUnique({ where: { engagement_id: first.engagement_id } });
  if (!imp) return false;
  const created = await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('SELECT pg_advisory_xact_lock($1::bigint)', 918275000000 + workingId);
    const wi = await tx.workingItem.findUnique({
      where: { working_id: workingId },
      select: {
        custom_title: true,
        checklist_item: { select: { procedure: true } },
        sub_items: { select: { sno: true, parent_sub_id: true, description: true, item_kind: true } },
      },
    });
    if (!wi || wi.sub_items.some((s) => s.item_kind === 'table' || (s.item_kind !== 'folder' && isLeadSchedule(s.description)))) return null;
    const before = await tx.auditActivityLog.findFirst({
      where: { action: LEAD_ACTION, entity_type: 'WorkingItem', entity_id: workingId, timestamp: { gte: imp.imported_at } },
      select: { log_id: true },
    });
    if (before) return null;
    const title = rowTitle(wi.custom_title, wi.checklist_item.procedure).replace(/<[^>]*>/g, '').replace(/[:\s]+$/, '');
    const sno = Math.max(0, ...wi.sub_items.filter((s) => !s.parent_sub_id).map((s) => s.sno)) + 1;
    const sub = await tx.subChecklistItem.create({
      data: { working_id: workingId, sno, description: `Lead Schedule - ${title}`.slice(0, 300), item_kind: 'excel', is_default: false, status: 'Not Started', created_by: actorId ?? imp.imported_by },
    });
    const actor = actorId ?? imp.imported_by;
    if (actor) {
      await tx.auditActivityLog.create({
        data: { actor_id: actor, action: LEAD_ACTION, entity_type: 'WorkingItem', entity_id: workingId, details: `Created "${sub.description}" from the trial balance.` },
      });
    }
    return sub;
  });
  if (created) await recomputeParentStatus(workingId);
  return !!created;
};

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
};
const str = (v: unknown, max = 500) => {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, max) : null;
};

// POST /engagements/:id/trial-balance/preview  { groups: string[] }
//   -> suggested checklist row for every group, and every row with its lead schedules
export const previewTrialBalance = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const engagementId = parseInt(req.params.id, 10);
    // Checklists that were never opened get their points first, so their lead schedules are known
    await ensureEngagementSubItems(engagementId);
    const groups: string[] = Array.isArray(req.body.groups) ? req.body.groups.map((g: unknown) => String(g ?? '')).slice(0, 2000) : [];
    const rows = await engagementRows(engagementId);
    if (!rows.length) {
      res.status(404).json({ error: 'This engagement has no checklist yet.' });
      return;
    }
    const candidates = rows.filter((r) => !r.hidden);
    const previous = await prisma.trialBalanceImport.findUnique({ where: { engagement_id: engagementId } });
    const prevMap = (previous?.mapping as Record<string, number | null>) || {};
    const ids = new Set(rows.map((r) => r.working_id));
    res.json({
      success: true,
      data: {
        suggestions: groups.map((g) => {
          // A link the team chose on an earlier import is kept
          if (g in prevMap && (prevMap[g] === null || ids.has(prevMap[g] as number))) return { group: g, working_id: prevMap[g], score: null, remembered: true };
          const m = g.trim() ? bestMatch(g, candidates) : null;
          return { group: g, working_id: m?.row.working_id ?? null, score: m ? Math.round(m.score * 100) / 100 : null, remembered: false };
        }),
        rows,
        previous: previous ? { file_name: previous.file_name, imported_at: previous.imported_at } : null,
      },
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// POST /engagements/:id/trial-balance
//   { file_name, cur_label, prev_label, mapping: { [group]: working_id | null },
//     lines: [{ gl_code, gl_description, sch, group, sub_group, cur, prev }] }
export const importTrialBalance = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const engagementId = parseInt(req.params.id, 10);
    const lines: any[] = Array.isArray(req.body.lines) ? req.body.lines : [];
    if (!lines.length) {
      res.status(400).json({ error: 'The trial balance has no lines.' });
      return;
    }
    if (lines.length > MAX_LINES) {
      res.status(413).json({ error: `A trial balance can have up to ${MAX_LINES.toLocaleString('en-IN')} lines.` });
      return;
    }
    await ensureEngagementSubItems(engagementId);
    const rows = await engagementRows(engagementId);
    const ids = new Set(rows.map((r) => r.working_id));
    const rawMap = req.body.mapping && typeof req.body.mapping === 'object' ? req.body.mapping : {};
    const mapping: Record<string, number | null> = {};
    for (const [g, v] of Object.entries(rawMap)) mapping[String(g).slice(0, 500)] = ids.has(Number(v)) ? Number(v) : null;

    const data = lines.map((l, i) => {
      const group = str(l.group) || '';
      return {
        engagement_id: engagementId,
        working_id: mapping[group] ?? null,
        sort: i + 1,
        gl_code: str(l.gl_code, 100),
        gl_description: str(l.gl_description),
        sch: str(l.sch, 50),
        group_name: group || null,
        sub_group: str(l.sub_group),
        amount_cur: num(l.cur),
        amount_prev: num(l.prev),
      };
    });
    const curLabel = str(req.body.cur_label, 60) || 'Current year';
    const prevLabel = str(req.body.prev_label, 60) || 'Previous year';
    const fileName = str(req.body.file_name, 255) || 'Trial balance';

    await prisma.$transaction(
      async (tx) => {
        await tx.trialBalanceLine.deleteMany({ where: { engagement_id: engagementId } });
        for (let i = 0; i < data.length; i += 1000) await tx.trialBalanceLine.createMany({ data: data.slice(i, i + 1000) });
        await tx.trialBalanceImport.upsert({
          where: { engagement_id: engagementId },
          create: { engagement_id: engagementId, file_name: fileName, cur_label: curLabel, prev_label: prevLabel, mapping, imported_by: req.user?.user_id ?? null },
          update: { file_name: fileName, cur_label: curLabel, prev_label: prevLabel, mapping, imported_by: req.user?.user_id ?? null, imported_at: new Date() },
        });
      },
      { timeout: 60000 }
    );
    const linked = data.filter((d) => d.working_id).length;
    let leadsCreated = 0;
    for (const id of new Set(data.map((d) => d.working_id).filter(Boolean) as number[])) {
      // The figures are already in: a lead schedule that fails here is created when its checklist opens
      if (await ensureLeadSchedule(id, req.user?.user_id).catch(() => false)) leadsCreated++;
    }
    if (req.user) {
      await prisma.auditActivityLog.create({
        data: {
          actor_id: req.user.user_id,
          action: 'IMPORT_TRIAL_BALANCE',
          entity_type: 'AuditEngagement',
          entity_id: engagementId,
          details: `Imported trial balance "${fileName}": ${data.length} lines, ${linked} linked to checklists.`,
        },
      });
    }
    res.json({ success: true, data: { lines: data.length, linked, leads_created: leadsCreated } });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// GET /engagements/:id/trial-balance  -> what was imported, and the totals linked to each checklist row
export const getTrialBalanceSummary = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const engagementId = parseInt(req.params.id, 10);
    const imp = await prisma.trialBalanceImport.findUnique({ where: { engagement_id: engagementId } });
    if (!imp) {
      res.json({ success: true, data: null });
      return;
    }
    const [byRow, total, importer] = await Promise.all([
      prisma.trialBalanceLine.groupBy({
        by: ['working_id'],
        where: { engagement_id: engagementId },
        _count: { _all: true },
        _sum: { amount_cur: true, amount_prev: true },
      }),
      prisma.trialBalanceLine.count({ where: { engagement_id: engagementId } }),
      imp.imported_by ? prisma.user.findUnique({ where: { user_id: imp.imported_by }, select: { name: true } }) : null,
    ]);
    res.json({
      success: true,
      data: {
        file_name: imp.file_name,
        cur_label: imp.cur_label,
        prev_label: imp.prev_label,
        imported_at: imp.imported_at,
        imported_by_name: importer?.name || null,
        lines: total,
        unlinked: byRow.find((r) => r.working_id === null)?._count._all || 0,
        rows: byRow
          .filter((r) => r.working_id !== null)
          .map((r) => ({ working_id: r.working_id, lines: r._count._all, cur: r._sum.amount_cur, prev: r._sum.amount_prev })),
      },
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// DELETE /engagements/:id/trial-balance
export const deleteTrialBalance = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const engagementId = parseInt(req.params.id, 10);
    await prisma.$transaction([
      prisma.trialBalanceLine.deleteMany({ where: { engagement_id: engagementId } }),
      prisma.trialBalanceImport.deleteMany({ where: { engagement_id: engagementId } }),
    ]);
    if (req.user) {
      await prisma.auditActivityLog.create({
        data: { actor_id: req.user.user_id, action: 'REMOVE_TRIAL_BALANCE', entity_type: 'AuditEngagement', entity_id: engagementId, details: 'Removed the trial balance.' },
      });
    }
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// GET /working-items/:id/trial-balance  -> the TB lines of one checklist row, each with the lead schedule it shows on
export const getWorkingItemTrialBalance = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const workingId = parseInt(req.params.id, 10);
    await ensureLeadSchedule(workingId, req.user?.user_id).catch(() => false);
    const wi = await prisma.workingItem.findUnique({
      where: { working_id: workingId },
      select: { engagement_id: true, sub_items: { select: { sub_id: true, description: true, item_kind: true } } },
    });
    if (!wi) {
      res.status(404).json({ error: 'Checklist not found.' });
      return;
    }
    const imp = await prisma.trialBalanceImport.findUnique({ where: { engagement_id: wi.engagement_id } });
    if (!imp) {
      res.json({ success: true, data: null });
      return;
    }
    const lines = await prisma.trialBalanceLine.findMany({ where: { working_id: workingId }, orderBy: { sort: 'asc' } });
    const leads = wi.sub_items
      .filter((s) => s.item_kind !== 'folder' && isLeadSchedule(s.description))
      .map((s) => ({ sub_id: s.sub_id, description: s.description.replace(/<[^>]*>/g, '').trim() }));
    res.json({
      success: true,
      data: {
        file_name: imp.file_name,
        cur_label: imp.cur_label,
        prev_label: imp.prev_label,
        imported_at: imp.imported_at,
        leads,
        lines: lines.map((l) => ({
          line_id: l.line_id,
          gl_code: l.gl_code,
          gl_description: l.gl_description,
          sch: l.sch,
          group: l.group_name,
          sub_group: l.sub_group,
          cur: l.amount_cur,
          prev: l.amount_prev,
          lead_sub_id: pickLeadSchedule(leads, l.group_name || '', l.sub_group)?.sub_id ?? null,
        })),
      },
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

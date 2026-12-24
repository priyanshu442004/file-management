import { Response } from 'express';
import { prisma } from '../lib/prisma';
import { AuthenticatedRequest } from '../middleware/auth';
import {
  STRICT_STATUSES,
  WorkingItemStatus,
  CATEGORY_TO_PHASE_MAP,
  canEditPredefined,
  naturalCompare,
  compareWorkingItems,
} from '../../../shared/types';
import { ensureEngagementSubItems, isStatutoryType } from './sub-checklist.controller';
import { opensAsTable } from './checklist-tables.controller';

const cleanText = (v: any, max = 300) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

const logRow = (req: AuthenticatedRequest, action: string, id: number, details: string) =>
  req.user
    ? prisma.auditActivityLog.create({ data: { actor_id: req.user.user_id, action, entity_type: 'WorkingItem', entity_id: id, details } })
    : Promise.resolve();

/** Next ref in a heading: "4.7" after "4.6", "C28" after "C27", otherwise the row count + 1. */
const nextRef = (refs: string[], fallbackCount: number): string => {
  const sorted = [...refs].filter(Boolean).sort(naturalCompare);
  const last = sorted[sorted.length - 1];
  const m = last ? last.match(/^(.*?)(\d+)$/) : null;
  if (m) return `${m[1]}${Number(m[2]) + 1}`;
  return String(fallbackCount + 1);
};

export const listWorkingItems = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const engagementId = parseInt(req.params.engagementId, 10);
    const { phase, status, search } = req.query;

    const whereClause: any = { engagement_id: engagementId };

    // Make sure every checklist row has its default sub-checklist points
    await ensureEngagementSubItems(engagementId);

    if (status && typeof status === 'string') {
      whereClause.status = status;
    }

    const items = await prisma.workingItem.findMany({
      where: whereClause,
      include: {
        checklist_item: true,
        performer: { select: { user_id: true, name: true, role: true, email: true } },
        reviewer: { select: { user_id: true, name: true, role: true, email: true } },
        attachments: {
          include: {
            uploader: { select: { user_id: true, name: true, role: true } },
          },
        },
        submissions: {
          orderBy: { submitted_at: 'desc' },
          include: {
            submitter: { select: { user_id: true, name: true, role: true } },
          },
        },
        reviews: {
          orderBy: { reviewed_at: 'desc' },
          include: {
            reviewer: { select: { user_id: true, name: true, role: true } },
          },
        },
        sub_items: {
          orderBy: { sno: 'asc' },
          select: {
            sub_id: true,
            sno: true,
            description: true,
            status: true,
            item_kind: true,
            parent_sub_id: true,
            template_id: true,
            is_hidden: true,
            sub_head: true,
            query_comment: true,
            query_at: true,
            query_user: { select: { user_id: true, name: true, role: true } },
          },
        },
      },
      orderBy: { checklist_item_id: 'asc' },
    });

    // Statutory library workbooks open as tables (also the ones not opened, so not converted, yet)
    const eng = await prisma.auditEngagement.findUnique({ where: { engagement_id: engagementId }, select: { audit_type: { select: { audit_name: true } } } });
    const statutory = isStatutoryType(eng?.audit_type.audit_name || '');
    for (const it of items) for (const s of it.sub_items) if (opensAsTable(s, statutory)) s.item_kind = 'table';

    // Client-side phase mapping & search filter
    let filtered = items.map((item) => {
      const blueprintPhase = CATEGORY_TO_PHASE_MAP[item.checklist_item.phase_category] || 'Phase 1: Planning';
      return {
        ...item,
        blueprint_phase: blueprintPhase,
      };
    });

    if (phase && typeof phase === 'string') {
      filtered = filtered.filter((i) => i.blueprint_phase === phase || i.checklist_item.phase_category === phase);
    }

    if (search && typeof search === 'string') {
      const q = search.toLowerCase();
      filtered = filtered.filter(
        (i) =>
          i.checklist_item.item_ref.toLowerCase().includes(q) ||
          i.checklist_item.procedure.toLowerCase().includes(q) ||
          i.checklist_item.accounting_reference.toLowerCase().includes(q) ||
          (i.observations_remarks && i.observations_remarks.toLowerCase().includes(q))
      );
    }

    res.json({ success: true, count: filtered.length, data: filtered });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

export const updateWorkingItem = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const workingId = parseInt(req.params.id, 10);
    const { status, observations_remarks, working_paper_ref, performed_by, reviewed_by, custom_title, custom_ref, is_hidden, category } = req.body;

    const updateData: any = {};
    const existing = await prisma.workingItem.findUnique({ where: { working_id: workingId }, include: { checklist_item: true } });
    if (!existing) {
      res.status(404).json({ error: 'Checklist not found.' });
      return;
    }

    // Rename, hide or move a checklist: Partner, Admin and Manager levels
    if (custom_title !== undefined || custom_ref !== undefined || is_hidden !== undefined || category !== undefined) {
      if (!canEditPredefined(req.user?.role)) {
        res.status(403).json({ error: 'Only a Partner, Admin or Manager can rename, hide or move checklists.' });
        return;
      }
    }
    if (custom_title !== undefined) {
      const t = String(custom_title || '').trim().slice(0, 2000);
      if (!t) {
        res.status(400).json({ error: 'The checklist name cannot be empty.' });
        return;
      }
      updateData.custom_title = t;
    }
    if (custom_ref !== undefined) {
      const r = cleanText(custom_ref, 30);
      updateData.custom_ref = r && r !== existing.checklist_item.item_ref ? r : null;
    }
    if (is_hidden !== undefined) updateData.is_hidden = !!is_hidden;
    if (category !== undefined) {
      const c = cleanText(category, 160);
      if (!c) {
        res.status(400).json({ error: 'Choose a heading.' });
        return;
      }
      updateData.display_category = c === existing.checklist_item.phase_category ? null : c;
    }

    // STRICT STATUS VALIDATION (per Blueprint Rule: Exactly 4 execution statuses)
    if (status) {
      if (!STRICT_STATUSES.includes(status as WorkingItemStatus)) {
        res.status(400).json({
          error: `Invalid status: '${status}'. Status MUST strictly be one of: ${STRICT_STATUSES.join(', ')}`,
        });
        return;
      }
      updateData.status = status;
    }

    if (observations_remarks !== undefined) updateData.observations_remarks = observations_remarks;
    if (working_paper_ref !== undefined) updateData.working_paper_ref = working_paper_ref;
    if (performed_by) updateData.performed_by = parseInt(performed_by, 10);
    if (reviewed_by !== undefined) updateData.reviewed_by = reviewed_by ? parseInt(reviewed_by, 10) : null;

    const updated = await prisma.workingItem.update({
      where: { working_id: workingId },
      data: updateData,
      include: {
        checklist_item: true,
        performer: { select: { user_id: true, name: true, role: true } },
        reviewer: { select: { user_id: true, name: true, role: true } },
      },
    });

    const changes: string[] = [];
    if (updateData.custom_title !== undefined) changes.push(`renamed to "${updateData.custom_title.slice(0, 120)}"`);
    if (updateData.custom_ref !== undefined) changes.push(`ref → ${updateData.custom_ref || existing.checklist_item.item_ref}`);
    if (updateData.is_hidden !== undefined) changes.push(updateData.is_hidden ? 'hidden' : 'shown');
    if (updateData.display_category !== undefined) changes.push(`moved to "${category}"`);
    if (changes.length) await logRow(req, 'UPDATE_CHECKLIST', workingId, `Checklist ${existing.checklist_item.item_ref} (${workingId}): ${changes.join(', ')}.`);

    res.json({ success: true, data: updated });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

export const submitWorkingItem = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const workingId = parseInt(req.params.id, 10);
    const { submission_notes, observations_remarks, working_paper_ref } = req.body;

    const item = await prisma.workingItem.findUnique({
      where: { working_id: workingId },
      include: { attachments: true },
    });

    if (!item) {
      res.status(404).json({ error: 'Working item not found.' });
      return;
    }

    const now = new Date();

    const [updatedItem, submission] = await prisma.$transaction([
      prisma.workingItem.update({
        where: { working_id: workingId },
        data: {
          status: 'Completed', // Submitted work awaits review; 'Pending' is shown as Reviewed
          submitted_at: now,
          observations_remarks: observations_remarks !== undefined ? observations_remarks : item.observations_remarks,
          working_paper_ref: working_paper_ref !== undefined ? working_paper_ref : item.working_paper_ref,
        },
        include: {
          checklist_item: true,
          performer: { select: { user_id: true, name: true } },
        },
      }),
      prisma.workingItemSubmission.create({
        data: {
          working_id: workingId,
          submitted_by: req.user?.user_id || item.performed_by,
          submitted_at: now,
          submission_notes: submission_notes || 'Performer marked procedure completed and submitted for review.',
        },
      }),
      prisma.auditActivityLog.create({
        data: {
          actor_id: req.user?.user_id || item.performed_by,
          action: 'SUBMIT_WORKING_ITEM',
          entity_type: 'WorkingItem',
          entity_id: workingId,
          details: `Working item ${workingId} submitted for review.`,
        },
      }),
    ]);

    res.json({
      success: true,
      message: 'Working item submitted successfully for quality review.',
      data: updatedItem,
      submission,
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

export const reviewWorkingItem = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const workingId = parseInt(req.params.id, 10);
    const { decision, review_comments } = req.body;

    if (!decision || !['Approved', 'Returned', 'Requires Clarification'].includes(decision)) {
      res.status(400).json({ error: "Review decision must be 'Approved', 'Returned', or 'Requires Clarification'." });
      return;
    }

    if (!review_comments) {
      res.status(400).json({ error: 'Review comments are mandatory.' });
      return;
    }

    const item = await prisma.workingItem.findUnique({
      where: { working_id: workingId },
    });

    if (!item) {
      res.status(404).json({ error: 'Working item not found.' });
      return;
    }

    // Determine working item status after review
    let nextStatus = item.status;
    if (decision === 'Approved') {
      nextStatus = 'Pending'; // Shown as "Reviewed"
    } else if (decision === 'Returned' || decision === 'Requires Clarification') {
      nextStatus = 'In Progress'; // Returned back to performer
    }

    const [updatedItem, review] = await prisma.$transaction([
      prisma.workingItem.update({
        where: { working_id: workingId },
        data: {
          status: nextStatus,
          reviewed_by: req.user?.user_id || 1,
        },
      }),
      prisma.workingItemReview.create({
        data: {
          working_id: workingId,
          reviewer_id: req.user?.user_id || 1,
          decision,
          review_comments,
          reviewed_at: new Date(),
        },
      }),
      prisma.auditActivityLog.create({
        data: {
          actor_id: req.user?.user_id || 1,
          action: 'REVIEW_WORKING_ITEM',
          entity_type: 'WorkingItem',
          entity_id: workingId,
          details: `Review decision: ${decision}. Comments: ${review_comments}`,
        },
      }),
    ]);

    res.json({
      success: true,
      message: `Review recorded: ${decision}`,
      data: updatedItem,
      review,
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// GET /engagements/:id/checklist-meta  -> headings layout + statutory section holders (Guided Audit Procedures)
export const getChecklistMeta = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const engagementId = parseInt(req.params.id, 10);
    const eng = await prisma.auditEngagement.findUnique({
      where: { engagement_id: engagementId },
      select: { audit_type_id: true, checklist_layout: true },
    });
    if (!eng) {
      res.status(404).json({ error: 'Audit engagement not found.' });
      return;
    }
    const holders = await prisma.checklistItem.findMany({
      where: { audit_type_id: eng.audit_type_id, kind: 'section' },
      select: { checklist_item_id: true, item_ref: true, phase_category: true, _count: { select: { files: { where: { kind: 'doc', parent_id: null } } } } },
    });
    res.json({
      success: true,
      data: {
        headings: Array.isArray(eng.checklist_layout) ? eng.checklist_layout : [],
        sections: holders.map((h) => ({ category: h.phase_category, ref: h.item_ref, checklist_item_id: h.checklist_item_id, doc_count: h._count.files })),
      },
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

/**
 * POST /engagements/:id/checklists  { titles: string[], category, after_working_id? }
 * Creates new checklists in an engagement (one, or many from an imported Excel list). Each gets its own
 * master row of kind 'custom', so it never appears in other engagements.
 */
export const createChecklists = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!canEditPredefined(req.user?.role)) {
      res.status(403).json({ error: 'Only a Partner, Admin or Manager can create checklists.' });
      return;
    }
    const engagementId = parseInt(req.params.id, 10);
    const titles: string[] = (Array.isArray(req.body.titles) ? req.body.titles : [req.body.title])
      .map((t: any) => String(t ?? '').trim().slice(0, 2000))
      .filter(Boolean);
    const category = cleanText(req.body.category, 160);
    if (!titles.length) {
      res.status(400).json({ error: 'Type the name of the checklist.' });
      return;
    }
    if (titles.length > 500) {
      res.status(400).json({ error: 'Import at most 500 checklists at a time.' });
      return;
    }
    if (!category) {
      res.status(400).json({ error: 'Choose the heading the checklist goes under.' });
      return;
    }
    const eng = await prisma.auditEngagement.findUnique({
      where: { engagement_id: engagementId },
      include: {
        team_members: true,
        working_items: {
          select: {
            working_id: true,
            sort_index: true,
            display_category: true,
            custom_ref: true,
            performed_by: true,
            reviewed_by: true,
            checklist_item: { select: { item_ref: true, phase_category: true, accounting_reference: true } },
          },
        },
      },
    });
    if (!eng) {
      res.status(404).json({ error: 'Audit engagement not found.' });
      return;
    }
    const rows = [...eng.working_items].sort(compareWorkingItems);
    const inCat = rows.filter((r) => (r.display_category || r.checklist_item.phase_category) === category);
    const performer =
      eng.team_members.find((t) => t.assigned_role === 'Performer')?.user_id ?? rows[0]?.performed_by ?? req.user!.user_id;
    const reviewer = eng.team_members.find((t) => t.assigned_role === 'Reviewer')?.user_id ?? rows[0]?.reviewed_by ?? null;

    // Placed at the end of the heading, or after a chosen row
    const afterId = req.body.after_working_id ? parseInt(req.body.after_working_id, 10) : null;
    const withIdx = inCat.map((r, i) => ({ ...r, idx: r.sort_index ?? (i + 1) * 1024 }));
    const afterPos = afterId ? withIdx.findIndex((r) => r.working_id === afterId) : -1;
    const lo = afterPos >= 0 ? withIdx[afterPos].idx : withIdx.length ? withIdx[withIdx.length - 1].idx : 0;
    const hi = afterPos >= 0 && withIdx[afterPos + 1] ? withIdx[afterPos + 1].idx : lo + 1024 * (titles.length + 1);
    const step = (hi - lo) / (titles.length + 1);
    // Rows already in the heading keep their place once anything has an explicit index
    if (inCat.some((r) => r.sort_index == null)) {
      await prisma.$transaction(withIdx.map((r) => prisma.workingItem.update({ where: { working_id: r.working_id }, data: { sort_index: r.idx } })));
    }

    const refs = inCat.map((r) => r.custom_ref || r.checklist_item.item_ref);
    const created: number[] = [];
    await prisma.$transaction(async (tx) => {
      for (let i = 0; i < titles.length; i++) {
        const ref = nextRef(refs, refs.length);
        refs.push(ref);
        const ci = await tx.checklistItem.create({
          data: {
            audit_type_id: eng.audit_type_id,
            item_ref: ref,
            phase_category: category,
            procedure: titles[i],
            accounting_reference: inCat[0]?.checklist_item.accounting_reference || '',
            kind: 'custom',
          },
        });
        const wi = await tx.workingItem.create({
          data: {
            engagement_id: engagementId,
            checklist_item_id: ci.checklist_item_id,
            performed_by: performer,
            reviewed_by: reviewer,
            accounting_reference_snapshot: ci.accounting_reference,
            status: 'Not Started',
            sort_index: lo + step * (i + 1),
          },
        });
        created.push(wi.working_id);
      }
      // Make sure the heading exists in the layout (a new heading with no rows yet is kept there)
      const layout: any[] = Array.isArray(eng.checklist_layout) ? (eng.checklist_layout as any[]) : [];
      if (!layout.some((h) => h?.name === category) && !rows.some((r) => (r.display_category || r.checklist_item.phase_category) === category)) {
        layout.push({ name: category, added: true, order: layout.length });
        await tx.auditEngagement.update({ where: { engagement_id: engagementId }, data: { checklist_layout: layout } });
      }
    }, { timeout: 30000 });

    await logRow(
      req,
      titles.length > 1 ? 'IMPORT_CHECKLISTS' : 'CREATE_CHECKLIST',
      created[0],
      titles.length > 1
        ? `Imported ${titles.length} checklists into "${category}" of engagement ${engagementId}.`
        : `Created checklist "${titles[0].slice(0, 120)}" under "${category}" in engagement ${engagementId}.`
    );
    res.status(201).json({ success: true, working_ids: created });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// PUT /working-items/bulk  { ids: number[], is_hidden?, category? }  (hide / show / move several checklists)
export const bulkUpdateWorkingItems = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!canEditPredefined(req.user?.role)) {
      res.status(403).json({ error: 'Only a Partner, Admin or Manager can hide or move checklists.' });
      return;
    }
    const ids = [...new Set((Array.isArray(req.body.ids) ? req.body.ids : []).map(Number).filter((n: number) => Number.isInteger(n) && n > 0))] as number[];
    if (!ids.length) {
      res.status(400).json({ error: 'Select at least one checklist.' });
      return;
    }
    const items = await prisma.workingItem.findMany({ where: { working_id: { in: ids } }, include: { checklist_item: true } });
    const category = req.body.category !== undefined ? cleanText(req.body.category, 160) : undefined;
    await prisma.$transaction(
      items.map((w) =>
        prisma.workingItem.update({
          where: { working_id: w.working_id },
          data: {
            ...(req.body.is_hidden !== undefined ? { is_hidden: !!req.body.is_hidden } : {}),
            ...(category ? { display_category: category === w.checklist_item.phase_category ? null : category } : {}),
          },
        })
      )
    );
    await logRow(
      req,
      'UPDATE_CHECKLIST',
      items[0]?.working_id ?? 0,
      `${items.length} checklists ${req.body.is_hidden !== undefined ? (req.body.is_hidden ? 'hidden' : 'shown') : ''}${category ? ` moved to "${category}"` : ''} (${items
        .map((w) => w.custom_ref || w.checklist_item.item_ref)
        .join(', ')}).`
    );
    res.json({ success: true, updated: items.length });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

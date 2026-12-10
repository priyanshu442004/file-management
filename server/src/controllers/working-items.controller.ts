import { Response } from 'express';
import { prisma } from '../lib/prisma';
import { AuthenticatedRequest } from '../middleware/auth';
import { STRICT_STATUSES, WorkingItemStatus, CATEGORY_TO_PHASE_MAP } from '../../../shared/types';
import { ensureEngagementSubItems } from './sub-checklist.controller';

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
            query_comment: true,
            query_at: true,
            query_user: { select: { user_id: true, name: true, role: true } },
          },
        },
      },
      orderBy: { checklist_item_id: 'asc' },
    });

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
    const { status, observations_remarks, working_paper_ref, performed_by, reviewed_by } = req.body;

    const updateData: any = {};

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

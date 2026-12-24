import { Response } from 'express';
import { prisma } from '../lib/prisma';
import { AuthenticatedRequest } from '../middleware/auth';
import { storeCopy, storeDelete } from '../lib/storage';
import { canEditPredefined, canRemove, compareWorkingItems } from '../../../shared/types';
import { ensureSubItems, recomputeParentStatus, subtreeIds, subtreeStorageKeys } from './sub-checklist.controller';

/**
 * Cut / copy / paste / delete for checklist rows (working items) and sub checklist points.
 * Copying a row or a folder copies everything under it. A copy starts "Not Started" and keeps the
 * work text, assertions, observations, attachments and saved workbooks; queries and reviews are not
 * copied. Cut + paste moves the item itself, so its history, files and links stay with it.
 */

const log = (req: AuthenticatedRequest, action: string, entityType: string, entityId: number, details: string) =>
  req.user
    ? prisma.auditActivityLog.create({ data: { actor_id: req.user.user_id, action, entity_type: entityType, entity_id: entityId, details } })
    : Promise.resolve();

const copyKey = (key: string) => {
  const name = key.split('/').pop() || 'file';
  return `copies/${Date.now()}-${Math.round(Math.random() * 1e9)}-${name}`;
};

/** Copies one point (and, for a folder, everything in it) under a target parent. Returns the new id. */
const copySubTree = async (
  req: AuthenticatedRequest,
  srcId: number,
  targetWorkingId: number,
  targetParent: number | null,
  sno: number
): Promise<number> => {
  const src = await prisma.subChecklistItem.findUnique({
    where: { sub_id: srcId },
    include: {
      attachments: { where: { table_row_id: null } },
      children: { select: { sub_id: true, sno: true }, orderBy: { sno: 'asc' } },
      tables: { orderBy: { sort: 'asc' }, include: { rows: { orderBy: { sort: 'asc' }, include: { attachments: true } } } },
    },
  });
  if (!src) throw new Error('The copied point no longer exists.');

  let workbookKey: string | null = null;
  if (src.workbook_key) {
    workbookKey = copyKey(src.workbook_key);
    await storeCopy(src.workbook_key, workbookKey);
  }
  const created = await prisma.subChecklistItem.create({
    data: {
      working_id: targetWorkingId,
      parent_sub_id: targetParent,
      sno,
      description: src.description,
      sub_head: src.sub_head,
      procedure_performed: src.procedure_performed,
      is_hidden: src.is_hidden,
      is_default: false,
      status: 'Not Started',
      assertion: src.assertion,
      working_paper_ref: src.working_paper_ref,
      observations_remarks: src.observations_remarks,
      item_kind: src.item_kind,
      template_id: src.template_id,
      workbook_key: workbookKey,
      workbook_updated_at: workbookKey ? new Date() : null,
      workbook_updated_by: workbookKey ? req.user?.user_id || null : null,
      created_by: req.user?.user_id || null,
    },
  });
  for (const a of src.attachments) {
    const key = copyKey(a.storage_key);
    try {
      await storeCopy(a.storage_key, key);
    } catch {
      continue; // a file missing from storage is skipped rather than failing the whole paste
    }
    const att = await prisma.attachment.create({
      data: {
        working_id: targetWorkingId,
        sub_id: created.sub_id,
        uploaded_by: a.uploaded_by,
        file_name: a.file_name,
        file_url: 'PENDING',
        storage_key: key,
        file_size: a.file_size,
        mime_type: a.mime_type,
      },
    });
    await prisma.attachment.update({
      where: { attachment_id: att.attachment_id },
      data: { file_url: `/api/sub-items/attachments/${att.attachment_id}/file` },
    });
  }
  // A table point keeps its pages, entries and the files of each cell
  for (const t of src.tables) {
    const table = await prisma.checklistTable.create({
      data: { sub_id: created.sub_id, sort: t.sort, name: t.name, intro: t.intro as any, columns: t.columns as any, meta: t.meta as any },
    });
    const by = req.user?.user_id || null;
    const plain = t.rows.filter((r) => !r.attachments.length);
    for (let i = 0; i < plain.length; i += 1000) {
      await prisma.checklistTableRow.createMany({
        data: plain.slice(i, i + 1000).map((r) => ({ table_id: table.table_id, sort: r.sort, cells: r.cells as any, created_by: by, updated_by: by })),
      });
    }
    for (const r of t.rows.filter((x) => x.attachments.length)) {
      const row = await prisma.checklistTableRow.create({
        data: { table_id: table.table_id, sort: r.sort, cells: r.cells as any, created_by: req.user?.user_id || null, updated_by: req.user?.user_id || null },
      });
      for (const a of r.attachments) {
        const key = copyKey(a.storage_key);
        try {
          await storeCopy(a.storage_key, key);
        } catch {
          continue;
        }
        let workKey: string | null = null;
        if (a.work_key) {
          workKey = copyKey(a.work_key);
          await storeCopy(a.work_key, workKey).catch(() => (workKey = null));
        }
        const att = await prisma.attachment.create({
          data: {
            working_id: targetWorkingId,
            sub_id: created.sub_id,
            table_row_id: row.row_id,
            cell_key: a.cell_key,
            uploaded_by: a.uploaded_by,
            file_name: a.file_name,
            file_url: 'PENDING',
            storage_key: key,
            file_size: a.file_size,
            mime_type: a.mime_type,
            work_key: workKey,
            work_updated_at: workKey ? a.work_updated_at : null,
          },
        });
        await prisma.attachment.update({
          where: { attachment_id: att.attachment_id },
          data: { file_url: `/api/sub-items/attachments/${att.attachment_id}/file` },
        });
      }
    }
  }
  for (const c of src.children) await copySubTree(req, c.sub_id, targetWorkingId, created.sub_id, c.sno);
  return created.sub_id;
};

/** Makes room in a list: returns the S No. for an item pasted after `afterId` (or at the end). */
const openSlot = async (workingId: number, parent: number | null, afterId: number | null): Promise<number> => {
  if (afterId) {
    const after = await prisma.subChecklistItem.findUnique({ where: { sub_id: afterId } });
    if (after && after.working_id === workingId && after.parent_sub_id === parent) {
      await prisma.subChecklistItem.updateMany({
        where: { working_id: workingId, parent_sub_id: parent, sno: { gt: after.sno } },
        data: { sno: { increment: 1 } },
      });
      return after.sno + 1;
    }
  }
  const max = await prisma.subChecklistItem.aggregate({ where: { working_id: workingId, parent_sub_id: parent }, _max: { sno: true } });
  return (max._max.sno || 0) + 1;
};

const resequence = async (workingId: number, parent: number | null) => {
  const rest = await prisma.subChecklistItem.findMany({
    where: { working_id: workingId, parent_sub_id: parent },
    orderBy: { sno: 'asc' },
    select: { sub_id: true, sno: true },
  });
  for (let i = 0; i < rest.length; i++) {
    if (rest[i].sno !== i + 1) await prisma.subChecklistItem.update({ where: { sub_id: rest[i].sub_id }, data: { sno: i + 1 } });
  }
};

// POST /sub-items/paste  { mode: 'copy' | 'cut', source_sub_id, target_working_id, target_parent_sub_id?, after_sub_id? }
export const pasteSubItem = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const mode = req.body.mode === 'cut' ? 'cut' : 'copy';
    const sourceId = parseInt(req.body.source_sub_id, 10);
    const targetWorkingId = parseInt(req.body.target_working_id, 10);
    const targetParent = req.body.target_parent_sub_id ? parseInt(req.body.target_parent_sub_id, 10) : null;
    const afterId = req.body.after_sub_id ? parseInt(req.body.after_sub_id, 10) : null;

    const [source, target] = await Promise.all([
      prisma.subChecklistItem.findUnique({ where: { sub_id: sourceId } }),
      prisma.workingItem.findUnique({ where: { working_id: targetWorkingId }, select: { working_id: true } }),
    ]);
    if (!source) {
      res.status(404).json({ error: 'The copied point no longer exists.' });
      return;
    }
    if (!target) {
      res.status(404).json({ error: 'The checklist to paste into was not found.' });
      return;
    }
    if (targetParent) {
      const folder = await prisma.subChecklistItem.findUnique({ where: { sub_id: targetParent } });
      if (!folder || folder.working_id !== targetWorkingId || folder.item_kind !== 'folder') {
        res.status(400).json({ error: 'You can only paste into a folder of the same checklist.' });
        return;
      }
    }
    await ensureSubItems(targetWorkingId);

    if (mode === 'copy') {
      const sno = await openSlot(targetWorkingId, targetParent, afterId);
      const newId = await copySubTree(req, sourceId, targetWorkingId, targetParent, sno);
      await recomputeParentStatus(targetWorkingId);
      await log(req, 'PASTE_SUB_CHECKLIST', 'SubChecklistItem', newId, `Pasted a copy of sub checklist ${sourceId} into checklist ${targetWorkingId}.`);
      res.status(201).json({ success: true, sub_id: newId });
      return;
    }

    // Cut: move the point itself
    if (!canEditPredefined(req.user?.role)) {
      res.status(403).json({ error: 'Only a Partner, Admin or Manager can move points with cut and paste.' });
      return;
    }
    const moving = await subtreeIds([sourceId]);
    if (targetParent && moving.includes(targetParent)) {
      res.status(400).json({ error: 'A folder cannot be pasted inside itself.' });
      return;
    }
    if (afterId === sourceId) {
      res.json({ success: true, sub_id: sourceId });
      return;
    }
    const fromWorking = source.working_id;
    const fromParent = source.parent_sub_id;
    // Take it out of its list first so the target numbering is right
    await prisma.subChecklistItem.update({ where: { sub_id: sourceId }, data: { sno: 0, parent_sub_id: null, working_id: targetWorkingId } });
    await resequence(fromWorking, fromParent);
    const sno = await openSlot(targetWorkingId, targetParent, afterId);
    await prisma.subChecklistItem.update({ where: { sub_id: sourceId }, data: { sno, parent_sub_id: targetParent } });
    if (fromWorking !== targetWorkingId) {
      await prisma.subChecklistItem.updateMany({ where: { sub_id: { in: moving } }, data: { working_id: targetWorkingId } });
      await prisma.attachment.updateMany({ where: { sub_id: { in: moving } }, data: { working_id: targetWorkingId } });
      await recomputeParentStatus(fromWorking);
    }
    await recomputeParentStatus(targetWorkingId);
    await log(req, 'MOVE_SUB_CHECKLIST', 'SubChecklistItem', sourceId, `Moved sub checklist ${sourceId} from checklist ${fromWorking} to checklist ${targetWorkingId}.`);
    res.json({ success: true, sub_id: sourceId });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

/** Gives every row of an engagement an explicit sort_index in its current display order. */
export const materializeOrder = async (engagementId: number) => {
  const rows = await prisma.workingItem.findMany({
    where: { engagement_id: engagementId },
    select: { working_id: true, sort_index: true, display_category: true, checklist_item: { select: { item_ref: true, phase_category: true } } },
  });
  rows.sort(compareWorkingItems);
  for (let i = 0; i < rows.length; i++) {
    const want = (i + 1) * 1024;
    if (rows[i].sort_index !== want) await prisma.workingItem.update({ where: { working_id: rows[i].working_id }, data: { sort_index: want } });
    rows[i].sort_index = want;
  }
  return rows;
};

/** sort_index for a row placed after `afterId` (or at the end of `category`). */
export const slotIndex = (rows: any[], category: string, afterId: number | null, excludeId?: number): number => {
  const list = rows.filter((r) => r.working_id !== excludeId && (r.display_category || r.checklist_item.phase_category) === category);
  const i = afterId ? list.findIndex((r) => r.working_id === afterId) : -1;
  if (i === -1) return (list.length ? list[list.length - 1].sort_index : 0) + 1024;
  const next = list[i + 1];
  return next ? (list[i].sort_index + next.sort_index) / 2 : list[i].sort_index + 1024;
};

// POST /working-items/paste  { mode, source_working_id, target_engagement_id, after_working_id?, category? }
export const pasteWorkingItem = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!canEditPredefined(req.user?.role)) {
      res.status(403).json({ error: 'Only a Partner, Admin or Manager can paste or move checklists.' });
      return;
    }
    const mode = req.body.mode === 'cut' ? 'cut' : 'copy';
    const sourceId = parseInt(req.body.source_working_id, 10);
    const engagementId = parseInt(req.body.target_engagement_id, 10);
    const afterId = req.body.after_working_id ? parseInt(req.body.after_working_id, 10) : null;

    const source = await prisma.workingItem.findUnique({ where: { working_id: sourceId }, include: { checklist_item: true } });
    const engagement = await prisma.auditEngagement.findUnique({ where: { engagement_id: engagementId }, select: { engagement_id: true } });
    if (!source) {
      res.status(404).json({ error: 'The copied checklist no longer exists.' });
      return;
    }
    if (!engagement) {
      res.status(404).json({ error: 'Engagement not found.' });
      return;
    }

    const rows = await materializeOrder(engagementId);
    const after = afterId ? rows.find((r) => r.working_id === afterId) : undefined;
    const category =
      String(req.body.category || '') ||
      (after ? after.display_category || after.checklist_item.phase_category : source.display_category || source.checklist_item.phase_category);
    const ownCategory = source.checklist_item.phase_category;

    if (mode === 'cut') {
      if (afterId === sourceId) {
        res.json({ success: true, working_id: sourceId });
        return;
      }
      const fromEngagement = source.engagement_id;
      const idx = slotIndex(rows, category, afterId, sourceId);
      await prisma.workingItem.update({
        where: { working_id: sourceId },
        data: { engagement_id: engagementId, sort_index: idx, display_category: category === ownCategory ? null : category },
      });
      await log(req, 'MOVE_CHECKLIST', 'WorkingItem', sourceId, `Moved checklist ${source.checklist_item.item_ref} (${sourceId}) from engagement ${fromEngagement} to engagement ${engagementId}.`);
      res.json({ success: true, working_id: sourceId });
      return;
    }

    await ensureSubItems(sourceId);
    const idx = slotIndex(rows, category, afterId);
    const copy = await prisma.workingItem.create({
      data: {
        engagement_id: engagementId,
        checklist_item_id: source.checklist_item_id,
        performed_by: source.performed_by,
        reviewed_by: source.reviewed_by,
        accounting_reference_snapshot: source.accounting_reference_snapshot,
        status: 'Not Started',
        observations_remarks: source.observations_remarks,
        working_paper_ref: source.working_paper_ref,
        custom_title: source.custom_title,
        custom_ref: source.custom_ref,
        sort_index: idx,
        display_category: category === ownCategory ? null : category,
      },
    });
    const roots = await prisma.subChecklistItem.findMany({
      where: { working_id: sourceId, parent_sub_id: null },
      orderBy: { sno: 'asc' },
      select: { sub_id: true, sno: true },
    });
    for (const r of roots) await copySubTree(req, r.sub_id, copy.working_id, null, r.sno);
    await recomputeParentStatus(copy.working_id);
    await log(req, 'PASTE_CHECKLIST', 'WorkingItem', copy.working_id, `Pasted a copy of checklist ${source.checklist_item.item_ref} (${sourceId}) into engagement ${engagementId}.`);
    res.status(201).json({ success: true, working_id: copy.working_id });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// DELETE /working-items/:id  (partners) — removes the checklist row and everything under it
export const deleteWorkingItem = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!canRemove(req.user?.role)) {
      res.status(403).json({ error: 'Only a Partner or Admin can delete checklists.' });
      return;
    }
    const id = parseInt(req.params.id, 10);
    const wi = await prisma.workingItem.findUnique({ where: { working_id: id }, include: { checklist_item: true } });
    if (!wi) {
      res.status(404).json({ error: 'Checklist not found.' });
      return;
    }
    const roots = await prisma.subChecklistItem.findMany({ where: { working_id: id, parent_sub_id: null }, select: { sub_id: true } });
    const keys = await subtreeStorageKeys(roots.map((r) => r.sub_id));
    const rowAtts = await prisma.attachment.findMany({ where: { working_id: id, sub_id: null }, select: { storage_key: true } });
    await prisma.workingItem.delete({ where: { working_id: id } });
    // A checklist created inside this engagement has its own master row: remove it once nothing uses it
    if (wi.checklist_item.kind === 'custom' && (await prisma.workingItem.count({ where: { checklist_item_id: wi.checklist_item_id } })) === 0) {
      await prisma.checklistItem.delete({ where: { checklist_item_id: wi.checklist_item_id } }).catch(() => undefined);
    }
    await Promise.all([...keys, ...rowAtts.map((a) => a.storage_key)].map((k) => storeDelete(k).catch(() => undefined)));
    await log(req, 'DELETE_CHECKLIST', 'WorkingItem', id, `Deleted checklist ${wi.checklist_item.item_ref} (${id}) from engagement ${wi.engagement_id}.`);
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// PUT /engagements/:id/checklist-order  { category, order: [working_id, ...] }
// Drag and drop on the engagement checklist: `order` is the complete new list of rows under one
// heading (hidden rows included). A row dragged in from another heading moves under this one.
export const reorderWorkingItems = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!canEditPredefined(req.user?.role)) {
      res.status(403).json({ error: 'Only a Partner, Admin or Manager can rearrange checklists.' });
      return;
    }
    const engagementId = parseInt(req.params.id, 10);
    const category = String(req.body.category || '').trim();
    const order: number[] = Array.isArray(req.body.order) ? req.body.order.map((n: any) => parseInt(n, 10)) : [];
    if (!category || !order.length || order.some((n) => !Number.isInteger(n)) || new Set(order).size !== order.length) {
      res.status(400).json({ error: 'Send the heading and the full list of its checklists.' });
      return;
    }
    const rows = await prisma.workingItem.findMany({
      where: { working_id: { in: order }, engagement_id: engagementId },
      select: { working_id: true, sort_index: true, display_category: true, checklist_item: { select: { phase_category: true, item_ref: true } } },
    });
    if (rows.length !== order.length) {
      res.status(400).json({ error: 'Some of these checklists are not part of this engagement any more. Refresh and try again.' });
      return;
    }
    const byId = new Map(rows.map((r) => [r.working_id, r]));
    const updates = order
      .map((id, i) => {
        const r = byId.get(id)!;
        const display_category = r.checklist_item.phase_category === category ? null : category;
        const sort_index = (i + 1) * 1024;
        return r.sort_index === sort_index && (r.display_category ?? null) === display_category
          ? null
          : prisma.workingItem.update({ where: { working_id: id }, data: { sort_index, display_category } });
      })
      .filter(Boolean) as any[];
    if (updates.length) await prisma.$transaction(updates);
    await log(req, 'REORDER_CHECKLIST', 'AuditEngagement', engagementId, `Re-ordered the checklists under "${category.slice(0, 120)}".`);
    res.json({ success: true, updated: updates.length });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

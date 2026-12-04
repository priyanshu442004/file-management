import { Response } from 'express';
import { prisma } from '../lib/prisma';
import { AuthenticatedRequest } from '../middleware/auth';
import { STRICT_STATUSES, WorkingItemStatus, REVIEWER_ROLES, MANAGEMENT_ROLES, hasRole } from '../../../shared/types';
import { persistUploadedFile, readUploadedFile, removeUploadedFile } from '../middleware/upload';

/**
 * Splits a master checklist procedure into a heading and its numbered points.
 * "Revenue from Operations: \n(i)Verify Ind AS 115 compliance, \n(ii) variable consideration, ..."
 *   -> heading "Revenue from Operations", points ["Verify Ind AS 115 compliance", "Variable consideration", ...]
 * Procedures without (i)/(ii) markers become a single point.
 */
export const parseProcedurePoints = (procedure: string): { heading: string; points: string[] } => {
  const text = (procedure || '').replace(/\r/g, '').trim();
  const marker = /\(\s*(?:i|ii|iii|iv|v|vi|vii|viii|ix|x|xi|xii)\s*\)/gi;
  const parts = text.split(marker);

  const clean = (s: string) => {
    let v = s.replace(/\s+/g, ' ').trim();
    v = v.replace(/^[,;:.\-\s]+/, '').replace(/[,;.\s]+$/, '').trim();
    if (v.length > 0) v = v.charAt(0).toUpperCase() + v.slice(1);
    return v;
  };

  if (parts.length > 1) {
    const heading = clean(parts[0]).replace(/:$/, '').replace(/:\s*/, ': ').trim();
    const points = parts.slice(1).map(clean).filter((p) => p.length > 0);
    return { heading: heading.replace(/:$/, ''), points };
  }

  // No numbered markers: "Title: body" -> heading = Title, single point = body
  const colonIdx = text.indexOf(':');
  if (colonIdx > 0 && colonIdx < 70) {
    const heading = clean(text.slice(0, colonIdx));
    const body = clean(text.slice(colonIdx + 1));
    return { heading, points: body ? [body] : [heading] };
  }
  return { heading: '', points: [clean(text)] };
};

const attachmentSelect = {
  attachment_id: true,
  file_name: true,
  file_size: true,
  mime_type: true,
  uploaded_at: true,
  uploaded_by: true,
  uploader: { select: { user_id: true, name: true } },
};

const subItemInclude = {
  creator: { select: { user_id: true, name: true, role: true } },
  query_user: { select: { user_id: true, name: true, role: true } },
  attachments: { select: attachmentSelect, orderBy: { uploaded_at: 'asc' as const } },
};

/** Creates the default (non-modifiable) sub-checklist points for a working item, once. */
export const ensureSubItems = async (workingId: number): Promise<void> => {
  const count = await prisma.subChecklistItem.count({ where: { working_id: workingId } });
  if (count > 0) return;

  const wi = await prisma.workingItem.findUnique({
    where: { working_id: workingId },
    include: { checklist_item: true },
  });
  if (!wi) return;

  const { points } = parseProcedurePoints(wi.checklist_item.procedure);

  // Serialize concurrent first loads of the same checklist row (prevents duplicate default points)
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('SELECT pg_advisory_xact_lock($1::bigint)', 918273000000 + workingId);
    const again = await tx.subChecklistItem.count({ where: { working_id: workingId } });
    if (again > 0) return;
    await tx.subChecklistItem.createMany({
      data: points.map((p, idx) => ({
        working_id: workingId,
        sno: idx + 1,
        description: p,
        is_default: true,
        status: 'Not Started',
      })),
    });
  });
};

/** Creates default points for every row of an engagement that has none, in one batched insert. */
export const ensureEngagementSubItems = async (engagementId: number): Promise<void> => {
  const missing = await prisma.workingItem.findMany({
    where: { engagement_id: engagementId, sub_items: { none: {} } },
    select: { working_id: true, checklist_item: { select: { procedure: true } } },
  });
  if (missing.length === 0) return;

  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('SELECT pg_advisory_xact_lock($1::bigint)', 918000000000 + engagementId);
    const stillMissing = await tx.workingItem.findMany({
      where: { engagement_id: engagementId, sub_items: { none: {} } },
      select: { working_id: true },
    });
    const ids = new Set(stillMissing.map((m) => m.working_id));
    const data = missing
      .filter((m) => ids.has(m.working_id))
      .flatMap((m) =>
        parseProcedurePoints(m.checklist_item.procedure).points.map((pt, idx) => ({
          working_id: m.working_id,
          sno: idx + 1,
          description: pt,
          is_default: true,
          status: 'Not Started',
        }))
      );
    if (data.length) await tx.subChecklistItem.createMany({ data });
  }, { timeout: 20000 });
};

/** Parent working item status is derived from its sub-checklist statuses. */
const recomputeParentStatus = async (workingId: number): Promise<void> => {
  const subs = await prisma.subChecklistItem.findMany({
    where: { working_id: workingId },
    select: { status: true },
  });
  if (subs.length === 0) return;

  let status: WorkingItemStatus = 'Not Started';
  const isDone = (st: string) => st === 'Pending' || st === 'Completed';
  if (subs.every((s) => s.status === 'Completed')) status = 'Completed';
  else if (subs.every((s) => isDone(s.status))) status = 'Pending';
  else if (subs.every((s) => s.status === 'Not Started')) status = 'Not Started';
  else if (subs.some((s) => s.status === 'In Progress' || isDone(s.status))) status = 'In Progress';
  else status = 'Started';

  await prisma.workingItem.update({
    where: { working_id: workingId },
    data: { status, ...(status === 'Pending' || status === 'Completed' ? { submitted_at: new Date() } : {}) },
  });
};

const logActivity = async (req: AuthenticatedRequest, action: string, entityId: number, details: string) => {
  if (!req.user) return;
  await prisma.auditActivityLog.create({
    data: {
      actor_id: req.user.user_id,
      action,
      entity_type: 'SubChecklistItem',
      entity_id: entityId,
      details,
    },
  });
};

// GET /working-items/:id/detail  -> checklist details + sub-checklist rows
export const getWorkingItemDetail = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const workingId = parseInt(req.params.id, 10);
    if (!workingId) {
      res.status(400).json({ error: 'Invalid checklist id.' });
      return;
    }

    await ensureSubItems(workingId);

    const item = await prisma.workingItem.findUnique({
      where: { working_id: workingId },
      include: {
        checklist_item: true,
        engagement: {
          include: {
            client: { select: { client_id: true, client_name: true } },
            audit_type: { select: { audit_type_id: true, audit_name: true } },
          },
        },
        performer: { select: { user_id: true, name: true, role: true } },
        reviewer: { select: { user_id: true, name: true, role: true } },
        sub_items: { orderBy: { sno: 'asc' }, include: subItemInclude },
      },
    });

    if (!item) {
      res.status(404).json({ error: 'Checklist not found.' });
      return;
    }

    const { heading } = parseProcedurePoints(item.checklist_item.procedure);
    res.json({ success: true, data: { ...item, heading } });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// POST /working-items/:id/sub-items  { description }
export const addSubItem = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const workingId = parseInt(req.params.id, 10);
    const description = String(req.body.description || '').trim();
    if (!description) {
      res.status(400).json({ error: 'Sub checklist text is required.' });
      return;
    }

    const parent = await prisma.workingItem.findUnique({ where: { working_id: workingId } });
    if (!parent) {
      res.status(404).json({ error: 'Checklist not found.' });
      return;
    }

    await ensureSubItems(workingId);
    const max = await prisma.subChecklistItem.aggregate({
      where: { working_id: workingId },
      _max: { sno: true },
    });

    const created = await prisma.subChecklistItem.create({
      data: {
        working_id: workingId,
        sno: (max._max.sno || 0) + 1,
        description,
        is_default: false,
        status: 'Not Started',
        created_by: req.user?.user_id || null,
      },
      include: subItemInclude,
    });

    await recomputeParentStatus(workingId);
    await logActivity(req, 'ADD_SUB_CHECKLIST', created.sub_id, `Added sub checklist #${created.sno} "${description}" to checklist ${workingId}.`);

    res.status(201).json({ success: true, data: created });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// PUT /sub-items/:subId
export const updateSubItem = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const subId = parseInt(req.params.subId, 10);
    const existing = await prisma.subChecklistItem.findUnique({ where: { sub_id: subId } });
    if (!existing) {
      res.status(404).json({ error: 'Sub checklist not found.' });
      return;
    }

    const { description, status, working_paper_ref, observations_remarks, query_comment } = req.body;
    const data: any = {};

    if (description !== undefined) {
      if (existing.is_default) {
        res.status(403).json({ error: 'Points from the master checklist cannot be modified.' });
        return;
      }
      const d = String(description).trim();
      if (!d) {
        res.status(400).json({ error: 'Sub checklist text cannot be empty.' });
        return;
      }
      data.description = d;
    }

    if (status !== undefined) {
      if (!STRICT_STATUSES.includes(status as WorkingItemStatus)) {
        res.status(400).json({ error: `Status must be one of: ${STRICT_STATUSES.join(', ')}` });
        return;
      }
      data.status = status;
    }

    if (working_paper_ref !== undefined) data.working_paper_ref = String(working_paper_ref);
    if (observations_remarks !== undefined) data.observations_remarks = String(observations_remarks);

    if (query_comment !== undefined) {
      if (!hasRole(req.user?.role, REVIEWER_ROLES)) {
        res.status(403).json({ error: 'Only reviewers can write in the Query Sheet.' });
        return;
      }
      data.query_comment = String(query_comment);
      data.query_by = req.user?.user_id || null;
      data.query_at = new Date();
    }

    const updated = await prisma.subChecklistItem.update({
      where: { sub_id: subId },
      data,
      include: subItemInclude,
    });

    if (data.status !== undefined) await recomputeParentStatus(existing.working_id);

    const changed = Object.keys(data).filter((k) => !['query_by', 'query_at'].includes(k));
    await logActivity(
      req,
      data.query_comment !== undefined ? 'QUERY_SHEET_COMMENT' : 'UPDATE_SUB_CHECKLIST',
      subId,
      `Updated sub checklist #${existing.sno} of checklist ${existing.working_id}: ${changed.join(', ')}${
        data.status ? ` (status → ${data.status})` : ''
      }.`
    );

    res.json({ success: true, data: updated });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// DELETE /sub-items/:subId (only user-added points)
export const deleteSubItem = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const subId = parseInt(req.params.subId, 10);
    const existing = await prisma.subChecklistItem.findUnique({ where: { sub_id: subId } });
    if (!existing) {
      res.status(404).json({ error: 'Sub checklist not found.' });
      return;
    }
    if (existing.is_default) {
      res.status(403).json({ error: 'Points from the master checklist cannot be removed.' });
      return;
    }

    await prisma.subChecklistItem.delete({ where: { sub_id: subId } });

    // Re-sequence S No.
    const rest = await prisma.subChecklistItem.findMany({
      where: { working_id: existing.working_id },
      orderBy: { sno: 'asc' },
      select: { sub_id: true, sno: true },
    });
    for (let i = 0; i < rest.length; i++) {
      if (rest[i].sno !== i + 1) {
        await prisma.subChecklistItem.update({ where: { sub_id: rest[i].sub_id }, data: { sno: i + 1 } });
      }
    }

    await recomputeParentStatus(existing.working_id);
    await logActivity(req, 'REMOVE_SUB_CHECKLIST', subId, `Removed sub checklist "${existing.description}" from checklist ${existing.working_id}.`);

    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// ---------------------------------------------------------------------------
// Working paper attachments on a sub checklist point (stored in Blob storage)
// ---------------------------------------------------------------------------

/** Vercel functions accept request bodies up to ~4.5 MB, so one file per request, max 4 MB. */
export const MAX_ATTACHMENT_BYTES = 4 * 1024 * 1024;

// POST /sub-items/:subId/attachments  (multipart, field "file")
export const uploadSubItemAttachment = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const subId = parseInt(req.params.subId, 10);
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'No file received.' });
      return;
    }
    if (file.size > MAX_ATTACHMENT_BYTES) {
      res.status(413).json({ error: 'File is larger than 4 MB.' });
      return;
    }
    const sub = await prisma.subChecklistItem.findUnique({ where: { sub_id: subId } });
    if (!sub) {
      res.status(404).json({ error: 'Sub checklist not found.' });
      return;
    }

    const storageKey = await persistUploadedFile(file);
    const created = await prisma.attachment.create({
      data: {
        working_id: sub.working_id,
        sub_id: subId,
        uploaded_by: req.user!.user_id,
        file_name: file.originalname,
        file_url: `/api/sub-items/attachments/PENDING/file`,
        storage_key: storageKey,
        file_size: file.size,
        mime_type: file.mimetype || null,
      },
    });
    const attachment = await prisma.attachment.update({
      where: { attachment_id: created.attachment_id },
      data: { file_url: `/api/sub-items/attachments/${created.attachment_id}/file` },
      select: attachmentSelect,
    });

    await logActivity(req, 'UPLOAD_ATTACHMENT', subId, `Attached "${file.originalname}" to sub checklist #${sub.sno} of checklist ${sub.working_id}.`);
    res.status(201).json({ success: true, data: attachment });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// GET /sub-items/attachments/:id/file[?download=1]  (signed-in users only)
export const getSubItemAttachmentFile = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const id = parseInt(req.params.id, 10);
    const att = await prisma.attachment.findUnique({ where: { attachment_id: id } });
    if (!att || !att.sub_id) {
      res.status(404).json({ error: 'Attachment not found.' });
      return;
    }
    const data = await readUploadedFile(att.storage_key);
    if (!data) {
      res.status(404).json({ error: 'File is missing from storage.' });
      return;
    }
    const disposition = req.query.download ? 'attachment' : 'inline';
    res.setHeader('Content-Disposition', `${disposition}; filename*=UTF-8''${encodeURIComponent(att.file_name)}`);
    res.setHeader('Content-Type', att.mime_type || data.mimeType || 'application/octet-stream');
    res.send(data.buffer);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// DELETE /sub-items/attachments/:id  (uploader, or management roles)
export const deleteSubItemAttachment = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const id = parseInt(req.params.id, 10);
    const att = await prisma.attachment.findUnique({ where: { attachment_id: id } });
    if (!att || !att.sub_id) {
      res.status(404).json({ error: 'Attachment not found.' });
      return;
    }
    if (att.uploaded_by !== req.user?.user_id && !hasRole(req.user?.role, MANAGEMENT_ROLES)) {
      res.status(403).json({ error: 'Only the person who attached this file or a manager can remove it.' });
      return;
    }
    await prisma.attachment.delete({ where: { attachment_id: id } });
    await removeUploadedFile(att.storage_key).catch(() => undefined);
    await logActivity(req, 'REMOVE_ATTACHMENT', att.sub_id, `Removed attachment "${att.file_name}" from sub checklist ${att.sub_id}.`);
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

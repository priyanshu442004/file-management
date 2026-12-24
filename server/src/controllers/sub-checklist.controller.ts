import { Response } from 'express';
import { prisma } from '../lib/prisma';
import { AuthenticatedRequest } from '../middleware/auth';
import {
  WorkingItemStatus,
  REVIEWER_ROLES,
  REVIEWED_STATUS,
  MODIFIED_SINCE_REVIEWED,
  hasRole,
  canRemove,
  canEditPredefined,
  isDoneStatus,
  statusDisplay,
  SUB_ITEM_STATUSES,
  naturalCompare,
} from '../../../shared/types';
import { Readable } from 'stream';
import { head as blobHead, get as blobGet } from '@vercel/blob';
import { generateClientTokenFromReadWriteToken } from '@vercel/blob/client';
import { persistUploadedFile, readUploadedFile, removeUploadedFile } from '../middleware/upload';
import { SPACES_ENABLED, presignUpload, headObject, getObject, storeDelete } from '../lib/storage';
import { convertInBackground, isRetiredTable, opensAsTable, resolveTableCell, syncLeadTable } from './checklist-tables.controller';
import { ensureLeadSchedule } from './trial-balance.controller';

const IS_VERCEL_RUNTIME = Boolean(process.env.VERCEL);

/** Visible text of a procedure that may carry editor formatting (HTML). */
const plainText = (v: string): string =>
  String(v || '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();

/** Formatted procedure text: drop scripts, event handlers and script URLs (the client also sanitises on display). */
const safeRichText = (v: string): string =>
  String(v || '')
    .replace(/<(script|style|iframe|object|embed|template)[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<\/?(script|style|iframe|object|embed|link|meta|template)\b[^>]*>/gi, '')
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src)\s*=\s*("|')?\s*(javascript|data|vbscript):[^"'\s>]*("|')?/gi, '')
    .trim();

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

/** The statutory framework works with Excel workbooks (new sub checklists start as an empty workbook). */
export const isStatutoryType = (auditName: string) => /statutory/i.test(auditName || '');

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
  // Files of a table cell belong to that cell, not to the point's own list
  attachments: { where: { table_row_id: null }, select: attachmentSelect, orderBy: { uploaded_at: 'asc' as const } },
};

/** Creates the default (non-modifiable) sub-checklist points for a working item, once. */
export const ensureSubItems = async (workingId: number): Promise<void> => {
  const count = await prisma.subChecklistItem.count({ where: { working_id: workingId } });
  if (count > 0) return;

  const wi = await prisma.workingItem.findUnique({
    where: { working_id: workingId },
    include: { checklist_item: true },
  });
  // A checklist created inside the engagement starts empty: its points are added by the user
  if (!wi || wi.checklist_item.kind === 'custom') return;

  const files = await loadTemplateFiles(wi.checklist_item_id);
  const { points } = parseProcedurePoints(wi.checklist_item.procedure);

  // Serialize concurrent first loads of the same checklist row (prevents duplicate default points)
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('SELECT pg_advisory_xact_lock($1::bigint)', 918273000000 + workingId);
    const again = await tx.subChecklistItem.count({ where: { working_id: workingId } });
    if (again > 0) return;
    if (files.length) {
      await createFromTemplate(tx, workingId, files);
      return;
    }
    await tx.subChecklistItem.createMany({
      data: points.map((p, idx) => ({
        working_id: workingId,
        sno: idx + 1,
        description: p,
        is_default: true,
        status: 'Not Started',
      })),
    });
  }, { timeout: 20000 });
};

type TemplateFile = { file_id: number; parent_id: number | null; kind: string; name: string; sort: number };

/** Folders and Excel files of a file-based checklist row (Word files are Guided Audit Procedures). */
const loadTemplateFiles = (checklistItemId: number): Promise<TemplateFile[]> =>
  prisma.checklistFile.findMany({
    where: { checklist_item_id: checklistItemId, kind: { in: ['folder', 'excel'] } },
    select: { file_id: true, parent_id: true, kind: true, name: true, sort: true },
  });

/** Point text of a library file: its name without the extension. */
export const templateTitle = (name: string) => name.replace(/\.(xlsx|xlsm|xltm|xls)$/i, '').replace(/\s+/g, ' ').trim();

/** Creates the default points of a file-based row: folders (nested) and Excel workbooks, level by level. */
const createFromTemplate = async (tx: any, workingId: number, files: TemplateFile[]) => {
  const byParent = new Map<number | null, TemplateFile[]>();
  files.forEach((f) => {
    const k = f.parent_id;
    if (!byParent.has(k)) byParent.set(k, []);
    byParent.get(k)!.push(f);
  });
  const level = async (parentFileId: number | null, parentSubId: number | null) => {
    const kids = (byParent.get(parentFileId) || []).sort((a, b) => a.sort - b.sort || naturalCompare(a.name, b.name));
    if (!kids.length) return;
    const created = await tx.subChecklistItem.createManyAndReturn({
      data: kids.map((f, idx) => ({
        working_id: workingId,
        parent_sub_id: parentSubId,
        sno: idx + 1,
        description: f.kind === 'excel' ? templateTitle(f.name) : f.name.replace(/\s+/g, ' ').trim(),
        is_default: true,
        item_kind: f.kind,
        template_id: f.file_id,
        status: 'Not Started',
      })),
      select: { sub_id: true, template_id: true, item_kind: true },
    });
    for (const c of created) if (c.item_kind === 'folder') await level(c.template_id, c.sub_id);
  };
  await level(null, null);
};

/** Creates default points for every row of an engagement that has none, in one batched insert. */
export const ensureEngagementSubItems = async (engagementId: number): Promise<void> => {
  const missingAll = await prisma.workingItem.findMany({
    where: { engagement_id: engagementId, sub_items: { none: {} }, checklist_item: { kind: { not: 'custom' } } },
    select: { working_id: true, checklist_item_id: true, checklist_item: { select: { procedure: true } } },
  });
  if (missingAll.length === 0) return;

  // File-based rows (statutory library) are built from their files, one row at a time
  const fileBased = new Set(
    (
      await prisma.checklistFile.findMany({
        where: { checklist_item_id: { in: [...new Set(missingAll.map((m) => m.checklist_item_id))] } },
        select: { checklist_item_id: true },
        distinct: ['checklist_item_id'],
      })
    ).map((f) => f.checklist_item_id)
  );
  for (const m of missingAll.filter((x) => fileBased.has(x.checklist_item_id))) await ensureSubItems(m.working_id);
  const missing = missingAll.filter((x) => !fileBased.has(x.checklist_item_id));
  if (missing.length === 0) return;

  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('SELECT pg_advisory_xact_lock($1::bigint)', 918000000000 + engagementId);
    const stillMissing = await tx.workingItem.findMany({
      where: { engagement_id: engagementId, sub_items: { none: {} }, checklist_item: { kind: { not: 'custom' } } },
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

/** Status of a group of points: Reviewed / Completed / Modified when all are done, In Progress when some are. */
const deriveStatus = (statuses: string[]): WorkingItemStatus => {
  if (statuses.length === 0) return 'Not Started';
  if (statuses.every((s) => s === REVIEWED_STATUS)) return REVIEWED_STATUS;
  if (statuses.every((s) => isDoneStatus(s)))
    return statuses.some((s) => s === MODIFIED_SINCE_REVIEWED) ? MODIFIED_SINCE_REVIEWED : 'Completed';
  if (statuses.every((s) => s === 'Not Started')) return 'Not Started';
  return 'In Progress';
};

/**
 * Parent working item status (and every folder's status) is derived from the points under it.
 * Folders only summarise: their own stored status is never picked by hand.
 */
export const recomputeParentStatus = async (workingId: number): Promise<void> => {
  const subs = await prisma.subChecklistItem.findMany({
    where: { working_id: workingId },
    select: { sub_id: true, parent_sub_id: true, item_kind: true, status: true, is_hidden: true },
  });
  if (subs.length === 0) return;

  const kids = new Map<number | null, typeof subs>();
  subs.forEach((s) => {
    if (!kids.has(s.parent_sub_id)) kids.set(s.parent_sub_id, []);
    kids.get(s.parent_sub_id)!.push(s);
  });
  // Hidden points (not applicable to this engagement) do not count
  const leafStatuses = (parent: number | null): string[] =>
    (kids.get(parent) || []).filter((s) => !s.is_hidden).flatMap((s) => (s.item_kind === 'folder' ? leafStatuses(s.sub_id) : [s.status]));

  for (const f of subs.filter((s) => s.item_kind === 'folder')) {
    const st = deriveStatus(leafStatuses(f.sub_id));
    if (st !== f.status) await prisma.subChecklistItem.update({ where: { sub_id: f.sub_id }, data: { status: st } });
  }

  const status = deriveStatus(leafStatuses(null));
  await prisma.workingItem.update({
    where: { working_id: workingId },
    data: { status, ...(isDoneStatus(status) ? { submitted_at: new Date() } : {}) },
  });
};

/** A point that was already reviewed and is changed again needs a fresh review. */
const flagIfReviewed = async (subId: number): Promise<void> => {
  const sub = await prisma.subChecklistItem.findUnique({ where: { sub_id: subId }, select: { status: true, working_id: true } });
  if (sub?.status === REVIEWED_STATUS) {
    await prisma.subChecklistItem.update({ where: { sub_id: subId }, data: { status: MODIFIED_SINCE_REVIEWED } });
    await recomputeParentStatus(sub.working_id);
  }
};

const cleanAssertion = (v: unknown): string | null => {
  const parts = String(v ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
  return parts.length ? Array.from(new Set(parts)).join(', ').slice(0, 500) : null;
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
    await ensureLeadSchedule(workingId, req.user?.user_id).catch(() => false);

    const item = await prisma.workingItem.findUnique({
      where: { working_id: workingId },
      include: {
        checklist_item: true,
        engagement: {
          include: {
            client: { select: { client_id: true, client_name: true } },
            audit_type: { select: { audit_type_id: true, audit_name: true } },
            team_members: {
              select: { assigned_role: true, user: { select: { user_id: true, name: true, role: true } } },
            },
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
    // The lead schedule the app adds from the trial balance is a table as well
    if (isStatutoryType(item.engagement.audit_type.audit_name)) {
      for (const s of item.sub_items.filter((x) => x.item_kind === 'excel' && !x.template_id && /^Lead Schedule - /.test(x.description))) {
        await syncLeadTable(s.sub_id).catch(() => undefined);
        const now = await prisma.subChecklistItem.findUnique({ where: { sub_id: s.sub_id }, select: { item_kind: true } });
        if (now) s.item_kind = now.item_kind;
      }
    }

    const templates = await prisma.checklistFile.findMany({
      where: { checklist_item_id: item.checklist_item_id },
      select: { file_id: true, parent_id: true, kind: true, name: true, mime_type: true, view_key: true, file_size: true },
    });
    const fileBased = templates.length > 0;
    const docsIn = new Map<number, number>();
    templates.forEach((t) => t.kind === 'doc' && t.parent_id && docsIn.set(t.parent_id, (docsIn.get(t.parent_id) || 0) + 1));
    const byId = new Map(templates.map((t) => [t.file_id, t]));
    const tableIds = item.sub_items.filter((s) => s.item_kind === 'table').map((s) => s.sub_id);
    const tableInfo = new Map<number, { pages: number; entries: number }>();
    if (tableIds.length) {
      const tables = await prisma.checklistTable.findMany({
        where: { sub_id: { in: tableIds } },
        select: { sub_id: true, name: true, columns: true, _count: { select: { rows: true } } },
      });
      tables.filter((t) => !isRetiredTable(t.name)).forEach((t) => {
        const cur = tableInfo.get(t.sub_id) || { pages: 0, entries: 0 };
        if ((t.columns as any[]).length) cur.pages += 1;
        cur.entries += t._count.rows;
        tableInfo.set(t.sub_id, cur);
      });
    }
    // Statutory workbooks open as tables; the ones not converted yet are prepared behind the screen
    const statutory = isStatutoryType(item.engagement.audit_type.audit_name);
    const waiting = item.sub_items.filter((s) => opensAsTable(s, statutory)).map((s) => s.sub_id);
    if (waiting.length) convertInBackground(waiting);
    const sub_items = item.sub_items.map((s) => {
      const t = s.template_id ? byId.get(s.template_id) : undefined;
      const table = s.item_kind === 'table' || opensAsTable(s, statutory);
      return {
        ...s,
        item_kind: table ? 'table' : s.item_kind,
        has_workbook: !!s.workbook_key,
        doc_count: s.item_kind === 'folder' && s.template_id ? docsIn.get(s.template_id) || 0 : 0,
        table_info: table ? tableInfo.get(s.sub_id) || null : null,
        template:
          t && t.kind === 'excel'
            ? { file_id: t.file_id, name: t.name, file_size: t.file_size, has_view: !!t.view_key }
            : null,
      };
    });
    const { heading } = parseProcedurePoints(item.checklist_item.procedure);
    res.json({
      success: true,
      data: {
        ...item,
        sub_items,
        heading: item.custom_title || (fileBased || item.checklist_item.kind === 'custom' ? item.checklist_item.procedure : heading),
        file_based: fileBased || isStatutoryType(item.engagement.audit_type.audit_name),
        guided_doc_count: templates.filter((t) => t.kind === 'doc' && !t.parent_id).length,
      },
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// POST /working-items/:id/sub-items
//   { description, sub_head?, assertion?, procedure_performed?, item_kind?: 'point' | 'excel' | 'folder', parent_sub_id? }
//   or { descriptions: string[], item_kind?, parent_sub_id? } to add several at once (Excel list import)
export const addSubItem = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const workingId = parseInt(req.params.id, 10);
    const many: string[] = (Array.isArray(req.body.descriptions) ? req.body.descriptions : [req.body.description])
      .map((d: any) => safeRichText(String(d ?? '')).trim())
      .filter((d: string) => plainText(d));
    if (!many.length) {
      res.status(400).json({ error: 'Type the name of the sub checklist.' });
      return;
    }
    if (many.length > 500) {
      res.status(400).json({ error: 'Add at most 500 sub checklists at a time.' });
      return;
    }
    const kind = ['excel', 'folder'].includes(req.body.item_kind) ? String(req.body.item_kind) : 'point';

    const parent = await prisma.workingItem.findUnique({ where: { working_id: workingId } });
    if (!parent) {
      res.status(404).json({ error: 'Checklist not found.' });
      return;
    }

    await ensureSubItems(workingId);
    const parentSubId = req.body.parent_sub_id ? parseInt(req.body.parent_sub_id, 10) : null;
    if (parentSubId) {
      const folder = await prisma.subChecklistItem.findUnique({ where: { sub_id: parentSubId } });
      if (!folder || folder.working_id !== workingId || folder.item_kind !== 'folder') {
        res.status(400).json({ error: 'That folder is not part of this checklist.' });
        return;
      }
    }
    const max = await prisma.subChecklistItem.aggregate({
      where: { working_id: workingId, parent_sub_id: parentSubId },
      _max: { sno: true },
    });
    const start = (max._max.sno || 0) + 1;
    const subHead = String(req.body.sub_head ?? '').trim().slice(0, 500) || null;
    const performed = req.body.procedure_performed ? safeRichText(String(req.body.procedure_performed)) : null;

    const createdAll = await prisma.$transaction(
      many.map((description, i) =>
        prisma.subChecklistItem.create({
          data: {
            working_id: workingId,
            parent_sub_id: parentSubId,
            sno: start + i,
            description: kind === 'point' ? description : plainText(description).slice(0, 300),
            sub_head: many.length === 1 ? subHead : null,
            procedure_performed: many.length === 1 && kind === 'point' ? performed : null,
            assertion: many.length === 1 ? cleanAssertion(req.body.assertion) : null,
            item_kind: kind,
            is_default: false,
            status: 'Not Started',
            created_by: req.user?.user_id || null,
          },
          include: subItemInclude,
        })
      )
    );
    const created = createdAll[0];

    await recomputeParentStatus(workingId);
    const what = kind === 'excel' ? 'Excel workbook' : kind === 'folder' ? 'folder' : 'sub checklist';
    await logActivity(
      req,
      many.length > 1 ? 'IMPORT_SUB_CHECKLIST' : 'ADD_SUB_CHECKLIST',
      created.sub_id,
      many.length > 1
        ? `Imported ${many.length} ${what}s into checklist ${workingId}.`
        : `Added ${what} #${created.sno} "${plainText(many[0]).slice(0, 200)}" to checklist ${workingId}.`
    );

    res.status(201).json({ success: true, data: { ...created, has_workbook: false, template: null }, created: createdAll.length });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// Fields whose change on a reviewed point means it has to be reviewed again
const CONTENT_FIELDS = ['description', 'sub_head', 'procedure_performed', 'assertion', 'working_paper_ref', 'observations_remarks'];

// PUT /sub-items/:subId
export const updateSubItem = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const subId = parseInt(req.params.subId, 10);
    const existing = await prisma.subChecklistItem.findUnique({ where: { sub_id: subId } });
    if (!existing) {
      res.status(404).json({ error: 'Sub checklist not found.' });
      return;
    }

    const { description, status, working_paper_ref, observations_remarks, query_comment, assertion, sub_head, procedure_performed, is_hidden, item_kind } =
      req.body;
    const data: any = {};

    if (sub_head !== undefined) {
      if (existing.is_default && !canEditPredefined(req.user?.role)) {
        res.status(403).json({ error: 'Only a Partner, Admin or Manager can edit predefined checklist points.' });
        return;
      }
      const v = String(sub_head || '').replace(/\s+/g, ' ').trim().slice(0, 500) || null;
      if (v !== existing.sub_head) data.sub_head = v;
    }
    if (procedure_performed !== undefined) {
      const v = safeRichText(String(procedure_performed || ''));
      const next = plainText(v) ? v : null;
      if (next !== existing.procedure_performed) data.procedure_performed = next;
    }
    if (is_hidden !== undefined) {
      if (!canEditPredefined(req.user?.role)) {
        res.status(403).json({ error: 'Only a Partner, Admin or Manager can hide sub checklists.' });
        return;
      }
      data.is_hidden = !!is_hidden;
    }
    // Excel workbook <-> Word document. An empty workbook can become a Word document; going back to
    // Excel drops the Word text (the screen asks first).
    if (item_kind !== undefined && item_kind !== existing.item_kind) {
      if (existing.item_kind === 'folder' || existing.item_kind === 'table' || !['point', 'excel'].includes(item_kind)) {
        res.status(400).json({ error: 'Only a workbook or a document can be switched between Excel and Word.' });
        return;
      }
      if (item_kind === 'point' && existing.workbook_key && !req.body.discard_workbook) {
        res.status(409).json({ error: 'This workbook has saved data. Clear it before switching to Word.' });
        return;
      }
      data.item_kind = item_kind;
      if (item_kind === 'point') {
        data.workbook_key = null;
        data.workbook_updated_at = null;
      } else {
        data.procedure_performed = null;
      }
    }

    if (description !== undefined) {
      // Predefined (master checklist) points: Partner, Admin and Manager levels may edit them
      if (existing.is_default && !canEditPredefined(req.user?.role)) {
        res.status(403).json({ error: 'Only a Partner, Admin or Manager can edit predefined checklist points.' });
        return;
      }
      const raw = safeRichText(String(description));
      // Folders and workbooks are named in plain text
      const d = existing.item_kind === 'point' ? raw : plainText(raw).slice(0, 300);
      if (!plainText(d)) {
        res.status(400).json({ error: 'Audit procedure text cannot be empty.' });
        return;
      }
      if (d !== existing.description) data.description = d;
    }

    if (assertion !== undefined) data.assertion = cleanAssertion(assertion);
    if (working_paper_ref !== undefined) data.working_paper_ref = String(working_paper_ref);
    if (observations_remarks !== undefined) data.observations_remarks = String(observations_remarks);

    if (status !== undefined) {
      if (!SUB_ITEM_STATUSES.includes(status as WorkingItemStatus)) {
        res.status(400).json({ error: `Status must be one of: ${SUB_ITEM_STATUSES.map(statusDisplay).join(', ')}` });
        return;
      }
      if (existing.item_kind === 'folder') {
        res.status(400).json({ error: "A folder's status follows the points inside it." });
        return;
      }
      if (status === REVIEWED_STATUS && !hasRole(req.user?.role, REVIEWER_ROLES)) {
        res.status(403).json({ error: 'Only reviewers (Senior and above) can mark a point as Reviewed.' });
        return;
      }
      data.status = status;
      if (status === REVIEWED_STATUS) data.reviewed_at = new Date();
    }

    if (query_comment !== undefined) {
      if (!hasRole(req.user?.role, REVIEWER_ROLES)) {
        res.status(403).json({ error: 'Only reviewers can write in the Query Sheet.' });
        return;
      }
      data.query_comment = String(query_comment);
      data.query_by = req.user?.user_id || null;
      data.query_at = new Date();
    }

    // Changing the work on a reviewed point flags it for re-review
    const contentChanged = CONTENT_FIELDS.some((f) => data[f] !== undefined && data[f] !== (existing as any)[f]);
    if (contentChanged && data.status === undefined && existing.status === REVIEWED_STATUS) {
      data.status = MODIFIED_SINCE_REVIEWED;
    }

    if (Object.keys(data).length === 0) {
      const same = await prisma.subChecklistItem.findUnique({ where: { sub_id: subId }, include: subItemInclude });
      res.json({ success: true, data: same });
      return;
    }

    const updated = await prisma.subChecklistItem.update({
      where: { sub_id: subId },
      data,
      include: subItemInclude,
    });
    if (data.item_kind === 'point' && existing.workbook_key) await storeDelete(existing.workbook_key).catch(() => undefined);

    if (data.status !== undefined || data.is_hidden !== undefined) await recomputeParentStatus(existing.working_id);

    const changed = Object.keys(data).filter((k) => !['query_by', 'query_at', 'reviewed_at', 'workbook_key', 'workbook_updated_at'].includes(k));
    await logActivity(
      req,
      data.query_comment !== undefined ? 'QUERY_SHEET_COMMENT' : 'UPDATE_SUB_CHECKLIST',
      subId,
      `Updated sub checklist #${existing.sno} of checklist ${existing.working_id}: ${changed.join(', ')}${
        data.status ? ` (status → ${statusDisplay(data.status)})` : ''
      }.`
    );

    res.json({ success: true, data: { ...updated, has_workbook: !!updated.workbook_key } });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// PUT /sub-items/bulk  { ids: number[], is_hidden }  (hide / show several points)
export const bulkUpdateSubItems = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!canEditPredefined(req.user?.role)) {
      res.status(403).json({ error: 'Only a Partner, Admin or Manager can hide sub checklists.' });
      return;
    }
    const ids = [...new Set((Array.isArray(req.body.ids) ? req.body.ids : []).map(Number).filter((n: number) => Number.isInteger(n) && n > 0))] as number[];
    if (!ids.length || req.body.is_hidden === undefined) {
      res.status(400).json({ error: 'Select at least one sub checklist.' });
      return;
    }
    const subs = await prisma.subChecklistItem.findMany({ where: { sub_id: { in: ids } }, select: { sub_id: true, working_id: true } });
    await prisma.subChecklistItem.updateMany({ where: { sub_id: { in: subs.map((x) => x.sub_id) } }, data: { is_hidden: !!req.body.is_hidden } });
    for (const w of new Set(subs.map((x) => x.working_id))) await recomputeParentStatus(w);
    await logActivity(req, 'UPDATE_SUB_CHECKLIST', subs[0]?.sub_id ?? 0, `${req.body.is_hidden ? 'Hid' : 'Showed'} ${subs.length} sub checklists (${subs.map((x) => x.sub_id).join(', ')}).`);
    res.json({ success: true, updated: subs.length });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

/**
 * PUT /working-items/:id/sub-items/import  { rows: [{ sno?, sub_head?, description?, procedure_performed?, assertion?, observations_remarks? }] }
 * Data from a completed working paper template (Excel). A row with the S No. of an existing point
 * updates it (only the cells that changed); a row without one adds a new point.
 */
export const importSubItemTemplate = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const workingId = parseInt(req.params.id, 10);
    const parentSubId = req.body.parent_sub_id ? parseInt(req.body.parent_sub_id, 10) : null;
    const rows: any[] = Array.isArray(req.body.rows) ? req.body.rows.slice(0, 1000) : [];
    if (!rows.length) {
      res.status(400).json({ error: 'The template has no rows to import.' });
      return;
    }
    await ensureSubItems(workingId);
    const current = await prisma.subChecklistItem.findMany({ where: { working_id: workingId, parent_sub_id: parentSubId } });
    const bySno = new Map(current.map((c) => [c.sno, c]));
    const mayEditDefaults = canEditPredefined(req.user?.role);
    const asHtml = (v: string) =>
      v.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]!)).replace(/\r?\n/g, '<br>');
    let updated = 0;
    let added = 0;
    let skipped = 0;
    let nextSno = Math.max(0, ...current.map((c) => c.sno)) + 1;
    for (const r of rows) {
      const val = (k: string) => (r[k] === undefined || r[k] === null ? undefined : String(r[k]).trim());
      const sno = parseInt(r.sno, 10);
      const target = Number.isInteger(sno) ? bySno.get(sno) : undefined;
      if (target) {
        const data: any = {};
        const desc = val('description');
        const head = val('sub_head');
        const perf = val('procedure_performed');
        const obs = val('observations_remarks');
        const asr = val('assertion');
        const editable = !target.is_default || mayEditDefaults;
        if (desc !== undefined && desc && plainText(desc) !== plainText(target.description) && editable && target.item_kind === 'point') data.description = asHtml(desc);
        if (head !== undefined && (head || null) !== (target.sub_head || null) && editable) data.sub_head = head || null;
        if (perf !== undefined && plainText(perf) !== plainText(target.procedure_performed || '')) data.procedure_performed = perf ? asHtml(perf) : null;
        if (obs !== undefined && plainText(obs) !== plainText(target.observations_remarks || '')) data.observations_remarks = obs ? asHtml(obs) : '';
        if (asr !== undefined && cleanAssertion(asr) !== (target.assertion || null)) data.assertion = cleanAssertion(asr);
        if (!Object.keys(data).length) continue;
        if (target.status === REVIEWED_STATUS) data.status = MODIFIED_SINCE_REVIEWED;
        await prisma.subChecklistItem.update({ where: { sub_id: target.sub_id }, data });
        updated++;
      } else {
        const desc = val('description') || val('sub_head');
        if (!desc) {
          skipped++;
          continue;
        }
        await prisma.subChecklistItem.create({
          data: {
            working_id: workingId,
            parent_sub_id: parentSubId,
            sno: nextSno++,
            description: asHtml(val('description') || desc),
            sub_head: val('sub_head') || null,
            procedure_performed: val('procedure_performed') ? asHtml(val('procedure_performed')!) : null,
            observations_remarks: val('observations_remarks') ? asHtml(val('observations_remarks')!) : null,
            assertion: cleanAssertion(val('assertion')),
            is_default: false,
            status: 'Not Started',
            created_by: req.user?.user_id || null,
          },
        });
        added++;
      }
    }
    await recomputeParentStatus(workingId);
    await logActivity(req, 'IMPORT_WORKING_PAPER_TEMPLATE', workingId, `Imported a working paper template into checklist ${workingId}: ${updated} updated, ${added} added.`);
    res.json({ success: true, updated, added, skipped });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// PUT /working-items/:id/sub-items/order  { order: [sub_id, ...] }  (drag & drop re-ordering)
export const reorderSubItems = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const workingId = parseInt(req.params.id, 10);
    const order: number[] = Array.isArray(req.body.order) ? req.body.order.map((n: any) => parseInt(n, 10)) : [];
    const parentSubId = req.body.parent_sub_id ? parseInt(req.body.parent_sub_id, 10) : null;
    const current = await prisma.subChecklistItem.findMany({
      where: { working_id: workingId, parent_sub_id: parentSubId },
      select: { sub_id: true, sno: true },
    });
    const ids = new Set(current.map((c) => c.sub_id));
    if (order.length !== current.length || new Set(order).size !== order.length || !order.every((id) => ids.has(id))) {
      res.status(400).json({ error: 'The new order must list every point of this list exactly once.' });
      return;
    }

    const snoById = new Map(current.map((c) => [c.sub_id, c.sno]));
    await prisma.$transaction(
      order
        .map((id, idx) => ({ id, sno: idx + 1 }))
        .filter(({ id, sno }) => snoById.get(id) !== sno)
        .map(({ id, sno }) => prisma.subChecklistItem.update({ where: { sub_id: id }, data: { sno } }))
    );

    await logActivity(req, 'REORDER_SUB_CHECKLIST', workingId, `Re-ordered the sub checklist of checklist ${workingId}.`);
    const items = await prisma.subChecklistItem.findMany({
      where: { working_id: workingId },
      orderBy: { sno: 'asc' },
      include: subItemInclude,
    });
    res.json({ success: true, data: items });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// Each action only moves points forward; it never undoes finished or reviewed work
const BULK_FROM: Record<string, string[]> = {
  Completed: ['Not Started', 'Started', 'In Progress'],
  [REVIEWED_STATUS]: ['Completed', MODIFIED_SINCE_REVIEWED],
};

/** Checks a bulk status request; sends the error and returns false when it is not allowed. */
const checkBulkStatus = (req: AuthenticatedRequest, res: Response, status: string): boolean => {
  if (!BULK_FROM[status]) {
    res.status(400).json({ error: 'Choose Completed or Reviewed.' });
    return false;
  }
  if (status === REVIEWED_STATUS && !hasRole(req.user?.role, REVIEWER_ROLES)) {
    res.status(403).json({ error: 'Only reviewers (Senior and above) can mark points as Reviewed.' });
    return false;
  }
  return true;
};

/** Moves every eligible point of one checklist to `status`; returns how many changed. */
const applyBulkStatus = async (workingId: number, status: string) => {
  await ensureSubItems(workingId);
  const result = await prisma.subChecklistItem.updateMany({
    where: { working_id: workingId, item_kind: { not: 'folder' }, is_hidden: false, status: { in: BULK_FROM[status] } },
    data: { status, ...(status === REVIEWED_STATUS ? { reviewed_at: new Date() } : {}) },
  });
  const total = await prisma.subChecklistItem.count({ where: { working_id: workingId, item_kind: { not: 'folder' }, is_hidden: false } });
  await recomputeParentStatus(workingId);
  return { updated: result.count, total };
};

// PUT /working-items/:id/sub-items/status  { status }  (one checklist)
export const bulkSetSubItemStatus = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const workingId = parseInt(req.params.id, 10);
    const status = String(req.body.status || '');
    if (!checkBulkStatus(req, res, status)) return;
    const { updated, total } = await applyBulkStatus(workingId, status);
    await logActivity(
      req,
      'BULK_SUB_CHECKLIST_STATUS',
      workingId,
      `Marked ${updated} of ${total} points of checklist ${workingId} as ${statusDisplay(status)}.`
    );
    res.json({ success: true, updated, total });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// PUT /working-items/sub-items/status  { working_ids: number[], status }  (parent checklist multi-select)
export const bulkSetChecklistsStatus = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const status = String(req.body.status || '');
    const raw: unknown[] = Array.isArray(req.body.working_ids) ? req.body.working_ids : [];
    const ids = [...new Set(raw.map((x) => Number(x)).filter((n) => Number.isInteger(n) && n > 0))];
    if (ids.length === 0) {
      res.status(400).json({ error: 'Select at least one checklist.' });
      return;
    }
    if (ids.length > 500) {
      res.status(400).json({ error: 'Select at most 500 checklists at a time.' });
      return;
    }
    if (!checkBulkStatus(req, res, status)) return;

    const existing = await prisma.workingItem.findMany({ where: { working_id: { in: ids } }, select: { working_id: true } });
    let updated = 0;
    let total = 0;
    for (const { working_id } of existing) {
      const r = await applyBulkStatus(working_id, status);
      updated += r.updated;
      total += r.total;
    }
    await logActivity(
      req,
      'BULK_SUB_CHECKLIST_STATUS',
      existing[0]?.working_id ?? 0,
      `Marked ${updated} of ${total} points across ${existing.length} checklists (${existing.map((e) => e.working_id).join(', ')}) as ${statusDisplay(status)}.`
    );
    res.json({ success: true, updated, total, checklists: existing.length });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

/** Ids of these points and everything nested under them. */
export const subtreeIds = async (rootIds: number[]): Promise<number[]> => {
  const all = [...rootIds];
  let frontier = rootIds;
  while (frontier.length) {
    const kids = await prisma.subChecklistItem.findMany({ where: { parent_sub_id: { in: frontier } }, select: { sub_id: true } });
    frontier = kids.map((k) => k.sub_id);
    all.push(...frontier);
  }
  return all;
};

/** Stored files (attachments, saved workbooks) of points that are about to be deleted. */
export const subtreeStorageKeys = async (rootIds: number[]): Promise<string[]> => {
  const ids = await subtreeIds(rootIds);
  const [atts, subs] = await Promise.all([
    prisma.attachment.findMany({ where: { sub_id: { in: ids } }, select: { storage_key: true, work_key: true } }),
    prisma.subChecklistItem.findMany({ where: { sub_id: { in: ids }, workbook_key: { not: null } }, select: { workbook_key: true } }),
  ]);
  return [...atts.flatMap((a) => [a.storage_key, a.work_key || '']), ...subs.map((s) => s.workbook_key!)].filter(Boolean);
};

export const deleteSubItem = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const subId = parseInt(req.params.subId, 10);
    const existing = await prisma.subChecklistItem.findUnique({ where: { sub_id: subId } });
    if (!existing) {
      res.status(404).json({ error: 'Sub checklist not found.' });
      return;
    }
    if (!canRemove(req.user?.role)) {
      res.status(403).json({ error: 'Only a Partner or Admin can remove sub checklist points.' });
      return;
    }

    const storageKeys = await subtreeStorageKeys([subId]);
    await prisma.subChecklistItem.delete({ where: { sub_id: subId } });
    await Promise.all(storageKeys.map((k) => storeDelete(k).catch(() => undefined)));

    // Re-sequence S No. of the list it was in
    const rest = await prisma.subChecklistItem.findMany({
      where: { working_id: existing.working_id, parent_sub_id: existing.parent_sub_id },
      orderBy: { sno: 'asc' },
      select: { sub_id: true, sno: true },
    });
    for (let i = 0; i < rest.length; i++) {
      if (rest[i].sno !== i + 1) {
        await prisma.subChecklistItem.update({ where: { sub_id: rest[i].sub_id }, data: { sno: i + 1 } });
      }
    }

    await recomputeParentStatus(existing.working_id);
    await logActivity(req, 'REMOVE_SUB_CHECKLIST', subId, `Removed sub checklist "${plainText(existing.description)}" from checklist ${existing.working_id}.`);

    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// ---------------------------------------------------------------------------
// Working paper attachments on a sub checklist point (stored in Blob storage).
// Any file type is accepted. Small files go through the API; on Vercel larger files are sent
// by the browser straight to Blob storage with a short-lived upload token, because a Vercel
// function only accepts request bodies up to ~4.5 MB.
// ---------------------------------------------------------------------------

export const MAX_SERVER_UPLOAD_BYTES = 4 * 1024 * 1024;
export const MAX_ATTACHMENT_BYTES = 500 * 1024 * 1024;

const safeName = (name: string) =>
  (name || 'file').replace(/[\\/]/g, '_').replace(/[^\w.\- ()]+/g, '_').slice(-120) || 'file';

const saveAttachmentRecord = async (
  req: AuthenticatedRequest,
  sub: { sub_id: number; sno: number; working_id: number },
  file: { name: string; key: string; size: number | null; mime: string | null },
  cell?: { table_row_id: number; cell_key: string } | null
) => {
  const created = await prisma.attachment.create({
    data: {
      working_id: sub.working_id,
      sub_id: sub.sub_id,
      table_row_id: cell?.table_row_id ?? null,
      cell_key: cell?.cell_key ?? null,
      uploaded_by: req.user!.user_id,
      file_name: file.name,
      file_url: `/api/sub-items/attachments/PENDING/file`,
      storage_key: file.key,
      file_size: file.size,
      mime_type: file.mime,
    },
  });
  const attachment = await prisma.attachment.update({
    where: { attachment_id: created.attachment_id },
    data: { file_url: `/api/sub-items/attachments/${created.attachment_id}/file` },
    select: { ...attachmentSelect, cell_key: true, work_updated_at: true },
  });
  await flagIfReviewed(sub.sub_id);
  await logActivity(
    req,
    'UPLOAD_ATTACHMENT',
    sub.sub_id,
    `Attached "${file.name}" to ${cell ? 'a table cell of ' : ''}sub checklist #${sub.sno} of checklist ${sub.working_id}.`
  );
  return attachment;
};

// POST /sub-items/:subId/attachments  (multipart, field "file"; up to 4 MB)
export const uploadSubItemAttachment = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const subId = parseInt(req.params.subId, 10);
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'No file received.' });
      return;
    }
    if (IS_VERCEL_RUNTIME && file.size > MAX_SERVER_UPLOAD_BYTES) {
      res.status(413).json({ error: 'Files over 4 MB must be uploaded directly to storage.' });
      return;
    }
    const sub = await prisma.subChecklistItem.findUnique({ where: { sub_id: subId } });
    if (!sub) {
      res.status(404).json({ error: 'Sub checklist not found.' });
      return;
    }

    const cell = await resolveTableCell(subId, req.body?.table_row_id, req.body?.cell_key);
    if (cell === 'invalid') {
      res.status(400).json({ error: 'That table entry no longer exists. Please refresh.' });
      return;
    }
    const storageKey = await persistUploadedFile(file);
    const attachment = await saveAttachmentRecord(
      req,
      sub,
      { name: file.originalname, key: storageKey, size: file.size, mime: file.mimetype || null },
      cell
    );
    res.status(201).json({ success: true, data: attachment });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// POST /sub-items/:subId/attachments/token  { file_name, size }
//   -> { mode: 'spaces', url, pathname } with DigitalOcean Spaces (browser PUTs to the presigned url),
//      { mode: 'direct', token, pathname } on Vercel Blob, { mode: 'server' } elsewhere
export const requestSubItemUploadToken = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const subId = parseInt(req.params.subId, 10);
    const size = Number(req.body.size) || 0;
    if (size > MAX_ATTACHMENT_BYTES) {
      res.status(413).json({ error: 'Files can be up to 500 MB each.' });
      return;
    }
    const sub = await prisma.subChecklistItem.findUnique({ where: { sub_id: subId }, select: { sub_id: true } });
    if (!sub) {
      res.status(404).json({ error: 'Sub checklist not found.' });
      return;
    }
    if (!SPACES_ENABLED && !IS_VERCEL_RUNTIME) {
      res.json({ success: true, mode: 'server' });
      return;
    }
    const pathname = `sub-items/${subId}/${Date.now()}-${Math.round(Math.random() * 1e9)}-${safeName(String(req.body.file_name || 'file'))}`;
    if (SPACES_ENABLED) {
      const contentType = String(req.body.mime_type || '') || 'application/octet-stream';
      const url = await presignUpload(pathname, contentType);
      res.json({ success: true, mode: 'spaces', url, pathname, contentType });
      return;
    }
    const token = await generateClientTokenFromReadWriteToken({
      pathname,
      maximumSizeInBytes: MAX_ATTACHMENT_BYTES,
      validUntil: Date.now() + 60 * 60 * 1000,
      addRandomSuffix: false,
    });
    res.json({ success: true, mode: 'direct', token, pathname });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// POST /sub-items/:subId/attachments/register  { pathname, file_name, mime_type }  (after a direct upload)
export const registerSubItemAttachment = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const subId = parseInt(req.params.subId, 10);
    const pathname = String(req.body.pathname || '');
    if (!pathname.startsWith(`sub-items/${subId}/`) || pathname.includes('..')) {
      res.status(400).json({ error: 'Invalid upload reference.' });
      return;
    }
    const sub = await prisma.subChecklistItem.findUnique({ where: { sub_id: subId } });
    if (!sub) {
      res.status(404).json({ error: 'Sub checklist not found.' });
      return;
    }
    const cell = await resolveTableCell(subId, req.body?.table_row_id, req.body?.cell_key);
    if (cell === 'invalid') {
      res.status(400).json({ error: 'That table entry no longer exists. Please refresh.' });
      return;
    }
    const already = await prisma.attachment.findFirst({ where: { storage_key: pathname }, select: { ...attachmentSelect, cell_key: true, work_updated_at: true } });
    if (already) {
      res.json({ success: true, data: already });
      return;
    }
    const blob = SPACES_ENABLED ? await headObject(pathname) : await blobHead(pathname).catch(() => null);
    if (!blob) {
      res.status(400).json({ error: 'The uploaded file was not found in storage.' });
      return;
    }
    const attachment = await saveAttachmentRecord(req, sub, {
      name: String(req.body.file_name || pathname.split('/').pop() || 'file').slice(0, 255),
      key: pathname,
      size: blob.size,
      mime: String(req.body.mime_type || blob.contentType || '') || null,
    }, cell);
    res.status(201).json({ success: true, data: attachment });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// GET /sub-items/attachments/:id/file[?download=1]  (signed-in users only; streamed so large files work)
export const getSubItemAttachmentFile = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const id = parseInt(req.params.id, 10);
    const att = await prisma.attachment.findUnique({ where: { attachment_id: id } });
    if (!att || !att.sub_id) {
      res.status(404).json({ error: 'Attachment not found.' });
      return;
    }
    const disposition = req.query.download ? 'attachment' : 'inline';
    res.setHeader('Content-Disposition', `${disposition}; filename*=UTF-8''${encodeURIComponent(att.file_name)}`);

    if (SPACES_ENABLED) {
      const obj = await getObject(att.storage_key);
      if (!obj) {
        res.status(404).json({ error: 'File is missing from storage.' });
        return;
      }
      res.setHeader('Content-Type', att.mime_type || obj.contentType || 'application/octet-stream');
      if (obj.size) res.setHeader('Content-Length', String(obj.size));
      obj.stream.on('error', () => res.destroy());
      obj.stream.pipe(res);
      return;
    }

    if (IS_VERCEL_RUNTIME) {
      const result = await blobGet(att.storage_key, { access: 'private' });
      if (!result || !result.stream) {
        res.status(404).json({ error: 'File is missing from storage.' });
        return;
      }
      res.setHeader('Content-Type', att.mime_type || result.blob?.contentType || 'application/octet-stream');
      if (result.blob?.size) res.setHeader('Content-Length', String(result.blob.size));
      Readable.fromWeb(result.stream as any).pipe(res);
      return;
    }

    const data = await readUploadedFile(att.storage_key);
    if (!data) {
      res.status(404).json({ error: 'File is missing from storage.' });
      return;
    }
    res.setHeader('Content-Type', att.mime_type || data.mimeType || 'application/octet-stream');
    res.send(data.buffer);
  } catch (error: any) {
    if (!res.headersSent) res.status(500).json({ error: error.message });
  }
};

// DELETE /sub-items/attachments/:id  (partners only)
export const deleteSubItemAttachment = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const id = parseInt(req.params.id, 10);
    const att = await prisma.attachment.findUnique({ where: { attachment_id: id } });
    if (!att || !att.sub_id) {
      res.status(404).json({ error: 'Attachment not found.' });
      return;
    }
    if (!canRemove(req.user?.role)) {
      res.status(403).json({ error: 'Only a Partner or Admin can remove attachments.' });
      return;
    }
    await prisma.attachment.delete({ where: { attachment_id: id } });
    await removeUploadedFile(att.storage_key).catch(() => undefined);
    await flagIfReviewed(att.sub_id);
    await logActivity(req, 'REMOVE_ATTACHMENT', att.sub_id, `Removed attachment "${att.file_name}" from sub checklist ${att.sub_id}.`);
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

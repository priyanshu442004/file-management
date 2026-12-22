import { Response } from 'express';
import { prisma } from '../lib/prisma';
import { AuthenticatedRequest } from '../middleware/auth';
import { storeGet, storePut, storeDelete, streamToBuffer } from '../lib/storage';
import { removeUploadedFile } from '../middleware/upload';
import { workbookToTables } from '../lib/checklist-tables';
import { canRemove, canEditPredefined, REVIEWED_STATUS, MODIFIED_SINCE_REVIEWED } from '../../../shared/types';
import { recomputeParentStatus } from './sub-checklist.controller';

/**
 * Checklist tables (client feedback, 16 Dec 2026).
 *
 * For the Analytx4t statutory engagement, the two Excel questionnaires of "Acceptance of Audit"
 * (A2 Client Acceptance-Continuance checklist and A9.01 Declaration of Independence) are filled in
 * as tables: every numbered point of a sheet is a column, every entry the team adds is a row, and
 * every cell can carry its own files. Each visible sheet is one table (one page in the app).
 *
 * The conversion happens once, the first time the checklist is opened, and only for those two
 * workbooks of that client. Every other Excel point keeps working as a workbook.
 */

const TABLE_CLIENT = /analytx/i;
const TABLE_TEMPLATES = [/^A2\s*Client Acceptance/i, /^A9\.01\b/i];
const MAX_CELL_TEXT = 5000;
const MAX_EXTRA_VALUES = 20;
/** The firm does not use the "Prospective Clients" page: it is not shown (anything stored in it is kept). */
export const isRetiredTable = (name: string) => /^\s*prospective\s+client/i.test(name);

const attachmentSelect = {
  attachment_id: true,
  file_name: true,
  file_size: true,
  mime_type: true,
  uploaded_at: true,
  uploaded_by: true,
  cell_key: true,
  work_updated_at: true,
  uploader: { select: { user_id: true, name: true } },
};

const rowSelect = {
  row_id: true,
  sort: true,
  cells: true,
  created_by: true,
  created_at: true,
  updated_at: true,
  attachments: { select: attachmentSelect, orderBy: { uploaded_at: 'asc' as const } },
};

const readTemplate = async (fileId: number): Promise<Buffer | null> => {
  const f = await prisma.checklistFile.findUnique({ where: { file_id: fileId } });
  if (!f) return null;
  // The original .xlsx/.xlsm carries the sheets; an older .xls only has a browser copy
  const key = f.storage_key && /\.xls[xm]$/i.test(f.storage_key) ? f.storage_key : f.view_key && /\.xls[xm]$/i.test(f.view_key) ? f.view_key : f.storage_key;
  if (!key) return null;
  const obj = await storeGet(key);
  return obj ? streamToBuffer(obj.stream as any) : null;
};

/**
 * Turns the two Acceptance workbooks of an Analytx4t statutory checklist row into tables (once).
 * Fail-safe: if the library file cannot be read the point simply stays an Excel workbook.
 */
export const ensureChecklistTables = async (workingId: number): Promise<void> => {
  const wi = await prisma.workingItem.findUnique({
    where: { working_id: workingId },
    select: {
      engagement_id: true,
      checklist_item: { select: { phase_category: true } },
      engagement: { select: { client: { select: { client_name: true } }, audit_type: { select: { audit_name: true } } } },
      sub_items: { select: { sub_id: true, item_kind: true, template_id: true, description: true } },
    },
  });
  if (!wi || !TABLE_CLIENT.test(wi.engagement.client.client_name) || !/statutory/i.test(wi.engagement.audit_type.audit_name)) return;

  // A single-workbook checklist row (the row opens straight into its workbook) ...
  if (wi.sub_items.length !== 1) return;
  const targets = wi.sub_items.filter((s) => s.item_kind === 'excel' && s.template_id && TABLE_TEMPLATES.some((re) => re.test(s.description)));
  if (!targets.length) return;
  // ... under a heading of exactly two rows (Section A, Acceptance of Audit)
  const siblings = await prisma.workingItem.count({
    where: { engagement_id: wi.engagement_id, checklist_item: { phase_category: wi.checklist_item.phase_category } },
  });
  if (siblings !== 2) return;

  for (const sub of targets) {
    try {
      const buf = await readTemplate(sub.template_id!);
      if (!buf) continue;
      const defs = (await workbookToTables(buf)).filter((d) => !isRetiredTable(d.name));
      if (!defs.some((d) => d.columns.length > 0)) continue;
      await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe('SELECT pg_advisory_xact_lock($1::bigint)', 918274000000 + sub.sub_id);
        const fresh = await tx.subChecklistItem.findUnique({ where: { sub_id: sub.sub_id }, select: { item_kind: true } });
        if (fresh?.item_kind !== 'excel') return;
        await tx.checklistTable.deleteMany({ where: { sub_id: sub.sub_id } });
        for (const [i, d] of defs.entries()) {
          await tx.checklistTable.create({
            data: { sub_id: sub.sub_id, sort: i + 1, name: d.name, intro: d.intro as any, columns: d.columns as any },
          });
        }
        await tx.subChecklistItem.update({ where: { sub_id: sub.sub_id }, data: { item_kind: 'table' } });
      });
    } catch (e: any) {
      console.warn(`[tables] could not convert sub item ${sub.sub_id}: ${e?.message || e}`);
    }
  }
};

const loadSub = (subId: number) =>
  prisma.subChecklistItem.findUnique({
    where: { sub_id: subId },
    select: { sub_id: true, working_id: true, item_kind: true, status: true, description: true, sno: true },
  });

/** A reviewed point that is filled in again needs a fresh review. */
const flagIfReviewed = async (sub: { sub_id: number; working_id: number; status: string }) => {
  if (sub.status !== REVIEWED_STATUS) return false;
  await prisma.subChecklistItem.update({ where: { sub_id: sub.sub_id }, data: { status: MODIFIED_SINCE_REVIEWED } });
  await recomputeParentStatus(sub.working_id);
  return true;
};

const log = async (req: AuthenticatedRequest, action: string, subId: number, details: string) => {
  if (!req.user) return;
  await prisma.auditActivityLog.create({
    data: { actor_id: req.user.user_id, action, entity_type: 'SubChecklistItem', entity_id: subId, details },
  });
};

/** a: chosen answer, t: text or date, x: further values added to the same cell. */
type CellValue = { a?: string; t?: string; x?: string[] };
/** Keeps only the cells of real columns, with trimmed text. `null` clears a cell. */
export const cleanCells = (input: any, columns: any[]): Record<string, CellValue | null> => {
  const out: Record<string, CellValue | null> = {};
  if (!input || typeof input !== 'object') return out;
  const cols = new Map(columns.map((c: any) => [c.key, c]));
  for (const [key, v] of Object.entries(input)) {
    const col: any = cols.get(key);
    if (!col) continue;
    if (v === null) {
      out[key] = null;
      continue;
    }
    const cell: CellValue = {};
    const x = (v as any)?.x;
    const a = (v as any)?.a;
    const t = (v as any)?.t;
    if (a !== undefined && a !== null && a !== '') {
      const s = String(a).trim();
      // Only a choice column has an answer, and only one of its own choices
      if (col.kind === 'choice' && (!Array.isArray(col.choices) || col.choices.includes(s))) cell.a = s.slice(0, 50);
      else if ((t === undefined || t === null) && !Array.isArray(x)) continue; // an answer that doesn't fit, and nothing else: leave the cell as it is
    }
    if (t !== undefined && t !== null) {
      const s = String(t).replace(/\r/g, '').slice(0, MAX_CELL_TEXT);
      if (s.trim()) cell.t = s;
    }
    if (Array.isArray(x)) {
      const more = x
        .slice(0, MAX_EXTRA_VALUES)
        .map((m) => String(m ?? '').replace(/\r/g, '').slice(0, MAX_CELL_TEXT))
        .filter((m) => m.trim());
      if (more.length) cell.x = more;
    }
    out[key] = Object.keys(cell).length ? cell : null;
  }
  return out;
};

const mergeCells = (prev: any, patch: Record<string, any>) => {
  const next: Record<string, any> = { ...(prev && typeof prev === 'object' ? prev : {}) };
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete next[k];
    else next[k] = v;
  }
  return next;
};

// GET /sub-items/:subId/tables  -> every page (sheet) with its rows and the files of each cell
export const getSubItemTables = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const subId = parseInt(req.params.subId, 10);
    const sub = await loadSub(subId);
    if (!sub || sub.item_kind !== 'table') {
      res.status(404).json({ error: 'This checklist is not a table.' });
      return;
    }
    const tables = await prisma.checklistTable.findMany({
      where: { sub_id: subId },
      orderBy: { sort: 'asc' },
      include: { rows: { select: rowSelect, orderBy: [{ sort: 'asc' }, { row_id: 'asc' }] } },
    });
    const userIds = Array.from(new Set(tables.flatMap((t) => t.rows.map((r) => r.created_by).filter(Boolean) as number[])));
    const users = await prisma.user.findMany({ where: { user_id: { in: userIds } }, select: { user_id: true, name: true } });
    const names = new Map(users.map((u) => [u.user_id, u.name]));
    res.json({
      success: true,
      data: {
        sub_id: sub.sub_id,
        status: sub.status,
        tables: tables.filter((t) => !isRetiredTable(t.name)).map((t) => ({
          ...t,
          rows: t.rows.map((r) => ({ ...r, created_by_name: r.created_by ? names.get(r.created_by) || null : null })),
        })),
      },
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// POST /checklist-tables/:tableId/rows  { cells?, after_row_id? }
export const addTableRow = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const tableId = parseInt(req.params.tableId, 10);
    const table = await prisma.checklistTable.findUnique({ where: { table_id: tableId }, include: { sub_item: true } });
    if (!table) {
      res.status(404).json({ error: 'Table not found.' });
      return;
    }
    const cells = mergeCells({}, cleanCells(req.body.cells, table.columns as any[]));
    const rows = await prisma.checklistTableRow.findMany({ where: { table_id: tableId }, select: { row_id: true, sort: true }, orderBy: { sort: 'asc' } });
    let sort = (rows.length ? rows[rows.length - 1].sort : 0) + 1024;
    const afterId = Number(req.body.after_row_id) || 0;
    if (afterId) {
      const i = rows.findIndex((r) => r.row_id === afterId);
      if (i >= 0) sort = i + 1 < rows.length ? (rows[i].sort + rows[i + 1].sort) / 2 : rows[i].sort + 1024;
    }
    const row = await prisma.checklistTableRow.create({
      data: { table_id: tableId, sort, cells, created_by: req.user?.user_id ?? null, updated_by: req.user?.user_id ?? null },
      select: rowSelect,
    });
    const flagged = await flagIfReviewed(table.sub_item);
    await log(req, 'ADD_TABLE_ROW', table.sub_id, `Added an entry to "${table.name}" of "${table.sub_item.description}" (checklist ${table.sub_item.working_id}).`);
    res.status(201).json({
      success: true,
      data: { ...row, created_by_name: req.user ? (await prisma.user.findUnique({ where: { user_id: req.user.user_id }, select: { name: true } }))?.name : null },
      status_changed: flagged,
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// PUT /checklist-table-rows/:rowId  { cells: { key: {a,t} | null } }  (only the cells sent change)
export const updateTableRow = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const rowId = parseInt(req.params.rowId, 10);
    const row = await prisma.checklistTableRow.findUnique({ where: { row_id: rowId }, include: { table: { include: { sub_item: true } } } });
    if (!row) {
      res.status(404).json({ error: 'Entry not found. It may have been deleted.' });
      return;
    }
    const patch = cleanCells(req.body.cells, row.table.columns as any[]);
    const cells = mergeCells(row.cells, patch);
    const updated = await prisma.checklistTableRow.update({
      where: { row_id: rowId },
      data: { cells, updated_by: req.user?.user_id ?? null },
      select: { row_id: true, cells: true, updated_at: true },
    });
    const flagged = Object.keys(patch).length ? await flagIfReviewed(row.table.sub_item) : false;
    res.json({ success: true, data: updated, status_changed: flagged });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// DELETE /checklist-table-rows/:rowId  (whoever added the entry, or a Partner / Admin / Manager)
export const deleteTableRow = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const rowId = parseInt(req.params.rowId, 10);
    const row = await prisma.checklistTableRow.findUnique({
      where: { row_id: rowId },
      include: { table: { include: { sub_item: true } }, attachments: { select: { storage_key: true, work_key: true } } },
    });
    if (!row) {
      res.json({ success: true });
      return;
    }
    const mine = row.created_by && row.created_by === req.user?.user_id;
    if (!mine && !canEditPredefined(req.user?.role) && !canRemove(req.user?.role)) {
      res.status(403).json({ error: 'Only the person who added this entry, or a Partner, Admin or Manager, can delete it.' });
      return;
    }
    await prisma.checklistTableRow.delete({ where: { row_id: rowId } });
    for (const a of row.attachments) {
      await removeUploadedFile(a.storage_key).catch(() => undefined);
      if (a.work_key) await storeDelete(a.work_key).catch(() => undefined);
    }
    const flagged = await flagIfReviewed(row.table.sub_item);
    await log(
      req,
      'DELETE_TABLE_ROW',
      row.table.sub_id,
      `Deleted an entry (with ${row.attachments.length} file(s)) from "${row.table.name}" of "${row.table.sub_item.description}".`
    );
    res.json({ success: true, status_changed: flagged });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// PUT /checklist-tables/:tableId/row-order  { order: [row ids] }
export const reorderTableRows = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const tableId = parseInt(req.params.tableId, 10);
    const order: number[] = Array.isArray(req.body.order) ? req.body.order.map(Number).filter(Boolean) : [];
    const rows = await prisma.checklistTableRow.findMany({ where: { table_id: tableId }, select: { row_id: true } });
    const ids = new Set(rows.map((r) => r.row_id));
    if (order.length !== ids.size || order.some((id) => !ids.has(id))) {
      res.status(400).json({ error: 'The entry list changed. Please refresh and try again.' });
      return;
    }
    await prisma.$transaction(order.map((id, i) => prisma.checklistTableRow.update({ where: { row_id: id }, data: { sort: (i + 1) * 1024 } })));
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

/** Checks that a cell upload names a real row and column of the point, before the file is stored. */
export const resolveTableCell = async (
  subId: number,
  rowIdRaw: unknown,
  cellKeyRaw: unknown
): Promise<{ table_row_id: number; cell_key: string } | null | 'invalid'> => {
  const rowId = Number(rowIdRaw) || 0;
  if (!rowId) return null;
  const cellKey = String(cellKeyRaw || '');
  const row = await prisma.checklistTableRow.findUnique({ where: { row_id: rowId }, include: { table: { select: { sub_id: true, columns: true } } } });
  if (!row || row.table.sub_id !== subId) return 'invalid';
  if (!(row.table.columns as any[]).some((c) => c.key === cellKey)) return 'invalid';
  return { table_row_id: rowId, cell_key: cellKey };
};

// DELETE /checklist-table-rows/attachments/:id  (whoever attached it, or a Partner / Admin)
export const deleteCellAttachment = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const id = parseInt(req.params.id, 10);
    const att = await prisma.attachment.findUnique({ where: { attachment_id: id } });
    if (!att || !att.table_row_id) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    if (att.uploaded_by !== req.user?.user_id && !canRemove(req.user?.role)) {
      res.status(403).json({ error: 'Only the person who attached this file, or a Partner or Admin, can remove it.' });
      return;
    }
    await prisma.attachment.delete({ where: { attachment_id: id } });
    await removeUploadedFile(att.storage_key).catch(() => undefined);
    if (att.work_key) await storeDelete(att.work_key).catch(() => undefined);
    if (att.sub_id) {
      const sub = await loadSub(att.sub_id);
      if (sub) await flagIfReviewed(sub);
      await log(req, 'REMOVE_ATTACHMENT', att.sub_id, `Removed "${att.file_name}" from a table cell.`);
    }
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// ---------------------------------------------------------------------------------------------
// Working copy of an attached Excel / Word file: edits are saved beside the original upload
// (gzip JSON of the sheets for Excel, gzip HTML for Word). The original file is never changed.
// ---------------------------------------------------------------------------------------------

// GET /sub-items/attachments/:id/working-copy  -> saved copy or 204 while the original is used
export const getAttachmentWorkingCopy = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const att = await prisma.attachment.findUnique({ where: { attachment_id: parseInt(req.params.id, 10) } });
    if (!att) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    const obj = att.work_key ? await storeGet(att.work_key) : null;
    if (!obj) {
      res.status(204).end();
      return;
    }
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');
    if (obj.size) res.setHeader('Content-Length', String(obj.size));
    obj.stream.on('error', () => res.destroy());
    obj.stream.pipe(res);
  } catch (error: any) {
    if (!res.headersSent) res.status(500).json({ error: error.message });
  }
};

// PUT /sub-items/attachments/:id/working-copy  (raw gzip body)
export const saveAttachmentWorkingCopy = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const id = parseInt(req.params.id, 10);
    const att = await prisma.attachment.findUnique({ where: { attachment_id: id } });
    if (!att || !att.sub_id) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    const body = req.body as Buffer;
    if (!Buffer.isBuffer(body) || body.length < 10 || body[0] !== 0x1f || body[1] !== 0x8b) {
      res.status(400).json({ error: 'The file data was not received.' });
      return;
    }
    const key = `attachment-copies/${att.working_id}/${id}/${Date.now()}.gz`;
    await storePut(key, body, 'application/gzip');
    const updated = await prisma.attachment.update({
      where: { attachment_id: id },
      data: { work_key: key, work_updated_at: new Date() },
      select: { attachment_id: true, work_updated_at: true },
    });
    if (att.work_key) await storeDelete(att.work_key).catch(() => undefined);
    const sub = await loadSub(att.sub_id);
    const flagged = sub ? await flagIfReviewed(sub) : false;
    await log(req, 'SAVE_ATTACHMENT_COPY', att.sub_id, `Saved changes to the attached file "${att.file_name}".`);
    res.json({ success: true, data: updated, status_changed: flagged });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

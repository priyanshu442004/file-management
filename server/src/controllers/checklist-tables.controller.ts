import { Response } from 'express';
import { prisma } from '../lib/prisma';
import { AuthenticatedRequest } from '../middleware/auth';
import { storeGet, storePut, storeDelete, streamToBuffer } from '../lib/storage';
import { removeUploadedFile } from '../middleware/upload';
import { guidesFirst, workbookTables } from '../lib/workbook-tables';
import { inputsFromWorkbook, leadCells, leadColumns, LEAD_SHEET } from '../lib/lead-table';
import { isLeadSchedule, pickLeadSchedule } from '../lib/trial-balance';
import { canRemove, canEditPredefined, REVIEWED_STATUS, MODIFIED_SINCE_REVIEWED } from '../../../shared/types';
import { isStatutoryType, recomputeParentStatus } from './sub-checklist.controller';

/**
 * Checklist tables (client feedback, 16 and 24 Dec 2026).
 *
 * In statutory engagements every library workbook is filled in as tables instead of a spreadsheet:
 * each visible sheet is a page, each heading or numbered point a field, each line an entry, and
 * every cell can carry its own files. The conversion happens once per engagement, the first time
 * the checklist is opened, and takes over whatever the team had already typed in the workbook (the
 * saved workbook itself is kept).
 */

const MAX_CELL_TEXT = 5000;
const MAX_EXTRA_VALUES = 20;
const MAX_ROWS_AT_ONCE = 600;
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

/** Excel points of a statutory engagement that open as tables: they come from a library workbook. */
export const opensAsTable = (sub: { item_kind: string; template_id: number | null }, statutory: boolean) =>
  statutory && sub.item_kind === 'excel' && !!sub.template_id;

/** Turns one library workbook into tables. False when the file cannot be read (it stays a workbook). */
const running = new Map<number, Promise<boolean>>();
export const convertToTables = (subId: number): Promise<boolean> => {
  if (!running.has(subId)) running.set(subId, convertOne(subId).finally(() => running.delete(subId)));
  return running.get(subId)!;
};
const convertOne = async (subId: number): Promise<boolean> => {
  const sub = await prisma.subChecklistItem.findUnique({ where: { sub_id: subId }, select: { item_kind: true, template_id: true, workbook_key: true, workbook_updated_by: true } });
  if (!sub) return false;
  if (sub.item_kind === 'table') return true;
  if (sub.item_kind !== 'excel' || !sub.template_id) return false;
  try {
    const buf = await readTemplate(sub.template_id);
    if (!buf) return false;
    let saved: Buffer | null = null;
    if (sub.workbook_key) {
      const obj = await storeGet(sub.workbook_key);
      if (!obj) return false; // the team's copy cannot be read now: leave the point as it is
      saved = await streamToBuffer(obj.stream as any);
    }
    const defs = await workbookTables(buf, saved);
    if (!defs.length) return false;
    await prisma.$transaction(
      async (tx) => {
        await tx.$executeRawUnsafe('SELECT pg_advisory_xact_lock($1::bigint)', 918274000000 + subId);
        const fresh = await tx.subChecklistItem.findUnique({ where: { sub_id: subId }, select: { item_kind: true } });
        if (fresh?.item_kind !== 'excel') return;
        await tx.checklistTable.deleteMany({ where: { sub_id: subId } });
        // In a few large statements: the biggest workbook has 80 pages and 7,000 lines
        const made = await tx.checklistTable.createManyAndReturn({
          data: defs.map((d, i) => ({ sub_id: subId, sort: i + 1, name: d.name, intro: d.intro as any, columns: d.columns as any })),
          select: { table_id: true, sort: true },
        });
        const idAt = new Map(made.map((m) => [m.sort, m.table_id]));
        const by = saved ? sub.workbook_updated_by : null;
        const rows = defs.flatMap((d, i) => (d.rows || []).map((cells, j) => ({ table_id: idAt.get(i + 1)!, sort: (j + 1) * 1024, cells: cells as any, created_by: by, updated_by: by })));
        for (let i = 0; i < rows.length; i += 2000) await tx.checklistTableRow.createMany({ data: rows.slice(i, i + 2000) });
        await tx.subChecklistItem.update({ where: { sub_id: subId }, data: { item_kind: 'table' } });
      },
      { timeout: 60000, maxWait: 20000 }
    );
    return true;
  } catch (e: any) {
    console.warn(`[tables] could not convert sub item ${subId}: ${e?.message || e}`);
    return false;
  }
};

// Workbooks of an opened checklist are converted one after the other, behind the screen, so the
// first click on any of them is quick. A click on one that is still waiting converts it right away.
let queue: Promise<unknown> = Promise.resolve();
const queued = new Set<number>();
export const convertInBackground = (subIds: number[]) => {
  for (const id of subIds) {
    if (queued.has(id)) continue;
    queued.add(id);
    queue = queue.then(() => new Promise((r) => setTimeout(r, 50))).then(() => convertToTables(id)).catch(() => undefined).finally(() => queued.delete(id));
  }
};

/**
 * Keeps the trial balance page of a lead schedule in step with the trial balance in use. What the
 * team typed beside a ledger (adjustments, references, remarks, files) stays with that ledger.
 */
export const syncLeadTable = async (subId: number): Promise<void> => {
  const sub = await prisma.subChecklistItem.findUnique({
    where: { sub_id: subId },
    select: { working_id: true, item_kind: true, description: true, template_id: true, workbook_key: true, working_item: { select: { engagement_id: true, engagement: { select: { audit_type: { select: { audit_name: true } } } } } } },
  });
  if (!sub || sub.item_kind === 'folder' || !isLeadSchedule(sub.description) || !isStatutoryType(sub.working_item.engagement.audit_type.audit_name)) return;
  const own = !sub.template_id; // the lead schedule the app added itself
  if (!own && sub.item_kind !== 'table') return;
  if (own && sub.item_kind !== 'table' && !/^Lead Schedule - /.test(sub.description)) return;
  const [imp, existing] = await Promise.all([
    prisma.trialBalanceImport.findUnique({ where: { engagement_id: sub.working_item.engagement_id } }),
    prisma.checklistTable.findMany({ where: { sub_id: subId }, select: { table_id: true, sort: true, meta: true } }),
  ]);
  const page = existing.find((t) => (t.meta as any)?.lead);
  if (own && sub.item_kind === 'table' && !page) return;
  const stamp = imp ? imp.imported_at.toISOString() : null;
  if (page ? (page.meta as any).imported_at === stamp : !imp) return;

  let lines: any[] = [];
  if (imp) {
    const [all, siblings] = await Promise.all([
      prisma.trialBalanceLine.findMany({ where: { working_id: sub.working_id }, orderBy: { sort: 'asc' } }),
      prisma.subChecklistItem.findMany({ where: { working_id: sub.working_id, item_kind: { not: 'folder' } }, select: { sub_id: true, description: true }, orderBy: { sno: 'asc' } }),
    ]);
    const leads = siblings.filter((s) => isLeadSchedule(s.description));
    lines = all.filter((l) => pickLeadSchedule(leads, l.group_name || '', l.sub_group)?.sub_id === subId);
  }
  if (!page && !lines.length) return;
  let typed = new Map<string, any>();
  if (!page && own && sub.workbook_key) {
    const obj = await storeGet(sub.workbook_key);
    if (!obj) return;
    typed = inputsFromWorkbook(await streamToBuffer(obj.stream as any));
  }
  const INPUT = ['adj', 'wp', 'rem'];
  await prisma.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe('SELECT pg_advisory_xact_lock($1::bigint)', 918276000000 + subId);
      const cur = (await tx.checklistTable.findMany({ where: { sub_id: subId } })).find((t) => (t.meta as any)?.lead);
      if (cur && (cur.meta as any).imported_at === stamp) return;
      const columns = imp ? leadColumns(imp.cur_label, imp.prev_label) : (cur!.columns as any);
      const intro = imp ? [`Balances from the trial balance "${imp.file_name}". Adjustments, references and remarks are kept when another trial balance is used.`] : ['No trial balance is in use for this engagement now.'];
      const data = { name: own ? LEAD_SHEET : 'Trial balance figures', intro, columns: columns as any, meta: { lead: true, imported_at: stamp } };
      const table = cur
        ? await tx.checklistTable.update({ where: { table_id: cur.table_id }, data })
        : await tx.checklistTable.create({ data: { ...data, sub_id: subId, sort: own ? 0 : Math.max(0, ...existing.map((t) => t.sort)) + 1 } });
      const rows = await tx.checklistTableRow.findMany({ where: { table_id: table.table_id }, include: { _count: { select: { attachments: true } } } });
      const byKey = new Map(rows.filter((r) => (r.cells as any)?._tb).map((r) => [(r.cells as any)._tb as string, r]));
      const fresh: any[] = [];
      const used = new Set<number>();
      for (const [i, l] of lines.entries()) {
        const cells: any = leadCells({ gl_code: l.gl_code, gl_description: l.gl_description, cur: l.amount_cur, prev: l.amount_prev });
        const old = byKey.get(cells._tb);
        if (old && !used.has(old.row_id)) {
          used.add(old.row_id);
          for (const k of INPUT) if ((old.cells as any)[k]) cells[k] = (old.cells as any)[k];
          await tx.checklistTableRow.update({ where: { row_id: old.row_id }, data: { cells, sort: (i + 1) * 1024 } });
        } else fresh.push({ table_id: table.table_id, sort: (i + 1) * 1024, cells: { ...cells, ...(typed.get(cells._tb) || {}) } });
      }
      if (fresh.length) await tx.checklistTableRow.createMany({ data: fresh });
      for (const r of rows) {
        const c = r.cells as any;
        if (!c?._tb || used.has(r.row_id)) continue;
        // A ledger that is no longer in the trial balance goes, unless the team wrote something beside it
        if (r._count.attachments || INPUT.some((k) => c[k])) {
          const { cur: _c, prev: _p, ...rest } = c;
          await tx.checklistTableRow.update({ where: { row_id: r.row_id }, data: { cells: rest, sort: (lines.length + 1) * 1024 + r.row_id } });
        } else await tx.checklistTableRow.delete({ where: { row_id: r.row_id } });
      }
      if (sub.item_kind !== 'table') await tx.subChecklistItem.update({ where: { sub_id: subId }, data: { item_kind: 'table' } });
    },
    { timeout: 60000, maxWait: 20000 }
  );
};

const loadSub = (subId: number) =>
  prisma.subChecklistItem.findUnique({
    where: { sub_id: subId },
    select: { sub_id: true, working_id: true, item_kind: true, status: true, description: true, sno: true, workbook_key: true },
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
    if (!col || col.calc || col.fixed) continue; // worked out by the app, or taken from the trial balance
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
    const pageId = Number(req.query.page) || 0;
    if (!pageId) {
      await convertToTables(subId);
      await syncLeadTable(subId).catch((e) => console.warn(`[lead] ${subId}: ${e?.message || e}`));
    }
    const sub = await loadSub(subId);
    if (!sub || sub.item_kind !== 'table') {
      // The library file could not be read: the screen opens the spreadsheet instead
      res.status(404).json({ error: 'This checklist is not a table.', code: 'NOT_A_TABLE' });
      return;
    }
    const pages = guidesFirst(
      (
        await prisma.checklistTable.findMany({
          where: { sub_id: subId, ...(pageId ? { table_id: pageId } : {}) },
          orderBy: { sort: 'asc' },
          include: { _count: { select: { rows: true } } },
        })
      ).filter((t) => !isRetiredTable(t.name))
    );
    // Workbooks with dozens of long pages: the entries of a page are sent when it is opened
    const heavy = !pageId && pages.reduce((n, t) => n + t._count.rows, 0) > MAX_ROWS_AT_ONCE;
    const withRows = heavy ? [] : pages.map((t) => t.table_id);
    const allRows = withRows.length
      ? await prisma.checklistTableRow.findMany({ where: { table_id: { in: withRows } }, select: { ...rowSelect, table_id: true }, orderBy: [{ sort: 'asc' }, { row_id: 'asc' }] })
      : [];
    const rowsOf = new Map<number, typeof allRows>();
    for (const r of allRows) {
      if (!rowsOf.has(r.table_id)) rowsOf.set(r.table_id, []);
      rowsOf.get(r.table_id)!.push(r);
    }
    const tables = pages.map(({ _count, ...t }) => ({ ...t, row_count: _count.rows, rows_pending: heavy, rows: rowsOf.get(t.table_id) || [] }));
    const userIds = Array.from(new Set(tables.flatMap((t) => t.rows.map((r) => r.created_by).filter(Boolean) as number[])));
    const users = await prisma.user.findMany({ where: { user_id: { in: userIds } }, select: { user_id: true, name: true } });
    const names = new Map(users.map((u) => [u.user_id, u.name]));
    res.json({
      success: true,
      data: {
        sub_id: sub.sub_id,
        status: sub.status,
        has_workbook: !!sub.workbook_key,
        tables: tables.map((t) => ({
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

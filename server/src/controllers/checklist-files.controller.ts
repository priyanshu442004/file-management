import { Response } from 'express';
import JSZip from 'jszip';
import { createHash } from 'crypto';
import { prisma } from '../lib/prisma';
import { AuthenticatedRequest } from '../middleware/auth';
import { storePut, storeGet, storeDelete } from '../lib/storage';
import { recomputeParentStatus } from './sub-checklist.controller';
import { clearAuditTypeCache } from './audit-types.controller';
import { REVIEWED_STATUS, MODIFIED_SINCE_REVIEWED, naturalCompare, sectionCategory } from '../../../shared/types';
import { restructureStatutoryLibrary, refsFor, entryTitle } from '../lib/statutory-restructure';

/**
 * File-based checklists (Statutory Audit, BGJC library).
 *
 * The library is uploaded as one or more zips, each holding a manifest.json and the files it names.
 * Every section in a zip (A, B, C, ...) becomes a heading of the statutory checklist; each top-level
 * folder or Excel file of the section becomes a checklist row under it (a folder's contents are the
 * row's sub checklist). Word files are Guided Audit Procedures: of the section (top level) or of the row.
 * Re-importing a section updates rows in place (matched by ref and path), so engagements that already
 * use the files keep their links.
 */

export const STATUTORY_AUDIT_NAME = 'Statutory Financial Audit (Ind AS)';

type ManifestNode = {
  kind: 'folder' | 'excel' | 'doc';
  name: string;
  file?: string; // path inside the zip of the original
  view?: string | null; // path inside the zip of the browser-friendly copy
  children?: ManifestNode[];
};
type ManifestSection = { ref: string; title: string; standard?: string; tree: ManifestNode[] };

const MIME: Record<string, string> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xlsm: 'application/vnd.ms-excel.sheet.macroEnabled.12',
  xltm: 'application/vnd.ms-excel.template.macroEnabled.12',
  xls: 'application/vnd.ms-excel',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  docm: 'application/vnd.ms-word.document.macroEnabled.12',
  dotm: 'application/vnd.ms-word.template.macroEnabled.12',
  doc: 'application/msword',
  pdf: 'application/pdf',
};
export const mimeFor = (name: string) => MIME[(name.split('.').pop() || '').toLowerCase()] || 'application/octet-stream';

const safeKeyPart = (s: string) => s.replace(/[^\w.\- ()&]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 120) || 'file';

/** Runs `fn` over `items` with at most `n` in flight. */
const pool = async <T>(items: T[], n: number, fn: (t: T) => Promise<void>) => {
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) await fn(items[i++]);
    })
  );
};

const statutoryType = async () => {
  const found = await prisma.auditType.findFirst({ where: { audit_name: STATUTORY_AUDIT_NAME } });
  if (found) return found;
  return prisma.auditType.create({
    data: {
      audit_name: STATUTORY_AUDIT_NAME,
      description: 'Annual statutory financial statement audit under Companies Act, 2013 and Ind AS framework.',
    },
  });
};

// POST /library/statutory/import  (multipart: file = zip with manifest.json)
export const importStatutoryLibrary = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'Choose the library zip file to upload.' });
      return;
    }
    let zip: JSZip;
    try {
      zip = await JSZip.loadAsync(req.file.buffer);
    } catch {
      res.status(400).json({ error: 'The file is not a valid zip.' });
      return;
    }
    const manifestFile = zip.file('manifest.json');
    if (!manifestFile) {
      res.status(400).json({ error: 'manifest.json is missing from the zip.' });
      return;
    }
    const manifest = JSON.parse(await manifestFile.async('string')) as { sections: ManifestSection[] };
    if (!Array.isArray(manifest.sections) || manifest.sections.length === 0) {
      res.status(400).json({ error: 'The manifest lists no sections.' });
      return;
    }

    // Every file the manifest names must be in the zip before anything is changed
    const missing: string[] = [];
    const walk = (nodes: ManifestNode[], cb: (n: ManifestNode) => void) =>
      nodes.forEach((n) => {
        cb(n);
        if (n.children) walk(n.children, cb);
      });
    manifest.sections.forEach((s) =>
      walk(s.tree, (n) => {
        if (n.kind !== 'folder' && (!n.file || !zip.file(n.file))) missing.push(n.file || n.name);
        if (n.view && !zip.file(n.view)) missing.push(n.view);
      })
    );
    if (missing.length) {
      res.status(400).json({ error: `Files listed in the manifest are missing from the zip: ${missing.slice(0, 5).join(', ')}` });
      return;
    }

    const auditType = await statutoryType();
    // Earlier imports used one row per section: bring them to the current layout first
    await restructureStatutoryLibrary();
    const summary: { ref: string; folders: number; excel: number; docs: number }[] = [];
    const staleKeys: string[] = [];

    for (const section of manifest.sections) {
      const ref = String(section.ref).trim();
      const cat = sectionCategory(ref, section.title);
      const counts = { ref, folders: 0, excel: 0, docs: 0 };

      // Master rows of the section: the holder (Word files at the top of the section) and one row per
      // top-level folder or workbook. Rows are matched by ref, so engagements keep their links.
      const typeRows = await prisma.checklistItem.findMany({ where: { audit_type_id: auditType.audit_type_id } });
      const upsertRow = async (itemRef: string, procedure: string, kind: 'item' | 'section') => {
        const found = typeRows.find((r) => r.item_ref === itemRef && r.kind !== 'custom');
        const data = { procedure, phase_category: cat, accounting_reference: section.standard || '', kind };
        return found
          ? prisma.checklistItem.update({ where: { checklist_item_id: found.checklist_item_id }, data })
          : prisma.checklistItem.create({ data: { ...data, audit_type_id: auditType.audit_type_id, item_ref: itemRef } });
      };
      const holder = await upsertRow(ref, section.title, 'section');
      const entries = [...section.tree].filter((n) => n.kind !== 'doc').sort((a, b) => naturalCompare(a.name, b.name));
      const taken = new Set(typeRows.filter((r) => !r.item_ref.startsWith(ref) || r.item_ref === ref).map((r) => r.item_ref));
      const refs = refsFor(entries, ref, taken);
      const rowOf = new Map<ManifestNode, number>();
      for (let i = 0; i < entries.length; i++) {
        const row = await upsertRow(refs[i], entryTitle(entries[i].name, ref), 'item');
        rowOf.set(entries[i], row.checklist_item_id);
      }

      // Every file of the section, matched by path across the type's rows (files may move between rows)
      const sectionRowIds = [holder.checklist_item_id, ...rowOf.values()];
      const existing = await prisma.checklistFile.findMany({
        where: { checklist_item: { audit_type_id: auditType.audit_type_id }, path: { startsWith: `${ref}/` } },
      });
      const byPath = new Map(existing.map((f) => [f.path, f]));
      const keep = new Set<number>();

      // Upload the files first (in parallel), then write the rows level by level
      const uploads: { node: ManifestNode; path: string; key?: string; viewKey?: string; size?: number }[] = [];
      const collect = (nodes: ManifestNode[], prefix: string) =>
        nodes.forEach((n) => {
          const p = `${prefix}/${n.name}`;
          if (n.kind !== 'folder') uploads.push({ node: n, path: p });
          if (n.children) collect(n.children, p);
        });
      collect(section.tree, ref);

      await pool(uploads, 8, async (u) => {
        const buf = await zip.file(u.node.file!)!.async('nodebuffer');
        const hash = createHash('sha1').update(buf).digest('hex').slice(0, 12);
        u.key = `library/statutory/${safeKeyPart(ref)}/${hash}/${safeKeyPart(u.node.name)}`;
        u.size = buf.length;
        const prev = byPath.get(u.path);
        if (!prev || prev.storage_key !== u.key) await storePut(u.key, buf, mimeFor(u.node.name));
        if (u.node.view) {
          const vbuf = await zip.file(u.node.view)!.async('nodebuffer');
          const vname = u.node.view.split('/').pop() || 'view';
          u.viewKey = `library/statutory/${safeKeyPart(ref)}/${hash}/view/${safeKeyPart(vname)}`;
          if (!prev || prev.view_key !== u.viewKey) await storePut(u.viewKey, vbuf, mimeFor(vname));
        }
      });
      const uploaded = new Map(uploads.map((u) => [u.path, u]));

      const writeLevel = async (nodes: ManifestNode[], itemId: number, parentId: number | null, prefix: string) => {
        const sorted = [...nodes].sort((a, b) => naturalCompare(a.name, b.name));
        for (let i = 0; i < sorted.length; i++) {
          const n = sorted[i];
          const p = `${prefix}/${n.name}`;
          const up = uploaded.get(p);
          const data = {
            checklist_item_id: itemId,
            parent_id: parentId,
            kind: n.kind,
            name: n.name,
            path: p,
            sort: i + 1,
            storage_key: up?.key || null,
            view_key: up?.viewKey || null,
            view_mime: n.view ? mimeFor(n.view) : null,
            mime_type: n.kind === 'folder' ? null : mimeFor(n.name),
            file_size: up?.size ?? null,
          };
          const prev = byPath.get(p);
          if (prev) {
            if (prev.storage_key && prev.storage_key !== data.storage_key) staleKeys.push(prev.storage_key);
            if (prev.view_key && prev.view_key !== data.view_key) staleKeys.push(prev.view_key);
          }
          const row = prev
            ? await prisma.checklistFile.update({ where: { file_id: prev.file_id }, data })
            : await prisma.checklistFile.create({ data });
          keep.add(row.file_id);
          if (n.kind === 'folder') counts.folders++;
          else if (n.kind === 'excel') counts.excel++;
          else counts.docs++;
          if (n.children) await writeLevel(n.children, itemId, row.file_id, p);
        }
      };
      // Word files at the top of the section belong to the holder
      await writeLevel(section.tree.filter((n) => n.kind === 'doc'), holder.checklist_item_id, null, ref);
      for (const e of entries) {
        const itemId = rowOf.get(e)!;
        if (e.kind === 'folder') {
          counts.folders++;
          // The folder itself is the row: its contents are the row's top level
          await writeLevel(e.children || [], itemId, null, `${ref}/${e.name}`);
        } else {
          await writeLevel([e], itemId, null, ref);
        }
      }

      const removed = existing.filter((f) => !keep.has(f.file_id));
      removed.forEach((f) => {
        if (f.storage_key) staleKeys.push(f.storage_key);
        if (f.view_key) staleKeys.push(f.view_key);
      });
      if (removed.length) await prisma.checklistFile.deleteMany({ where: { file_id: { in: removed.map((f) => f.file_id) } } });
      void sectionRowIds;
      summary.push(counts);
    }

    // Old copies of replaced files are no longer referenced by the library
    const stillUsed = new Set(
      (await prisma.checklistFile.findMany({ select: { storage_key: true, view_key: true } })).flatMap((f) => [f.storage_key, f.view_key])
    );
    await pool([...new Set(staleKeys)].filter((k) => !stillUsed.has(k)), 6, (k) => storeDelete(k).catch(() => undefined));

    clearAuditTypeCache();
    if (req.user) {
      await prisma.auditActivityLog.create({
        data: {
          actor_id: req.user.user_id,
          action: 'IMPORT_CHECKLIST_LIBRARY',
          entity_type: 'AuditType',
          entity_id: auditType.audit_type_id,
          details: `Imported statutory checklist sections ${summary.map((s) => s.ref).join(', ')} (${summary.reduce((n, s) => n + s.excel, 0)} Excel, ${summary.reduce((n, s) => n + s.docs, 0)} Word files).`,
        },
      });
    }
    res.json({ success: true, sections: summary });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// GET /library/statutory  -> what is in the library now (per section)
export const getStatutoryLibrary = async (_req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const type = await prisma.auditType.findFirst({ where: { audit_name: STATUTORY_AUDIT_NAME } });
    if (!type) {
      res.json({ success: true, data: { sections: [] } });
      return;
    }
    const items = await prisma.checklistItem.findMany({
      where: { audit_type_id: type.audit_type_id, kind: { in: ['item', 'section'] } },
      select: {
        item_ref: true,
        kind: true,
        procedure: true,
        phase_category: true,
        accounting_reference: true,
        files: { select: { kind: true, file_size: true } },
      },
    });
    const sections = items
      .filter((i) => i.kind === 'section')
      .sort((a, b) => naturalCompare(a.item_ref, b.item_ref))
      .map((h) => {
        const rows = items.filter((i) => i.phase_category === h.phase_category);
        const files = rows.flatMap((r) => r.files);
        return {
          ref: h.item_ref,
          title: h.procedure,
          standard: h.accounting_reference,
          rows: rows.filter((r) => r.kind === 'item').length,
          folders: files.filter((f) => f.kind === 'folder').length + rows.filter((r) => r.kind === 'item').length,
          excel: files.filter((f) => f.kind === 'excel').length,
          docs: files.filter((f) => f.kind === 'doc').length,
          bytes: files.reduce((n, f) => n + (f.file_size || 0), 0),
        };
      });
    res.json({ success: true, data: { audit_type_id: type.audit_type_id, sections } });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// GET /checklist-files/:fileId/file?variant=view|original&download=1
export const getChecklistFile = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const file = await prisma.checklistFile.findUnique({ where: { file_id: parseInt(req.params.fileId, 10) } });
    if (!file || file.kind === 'folder' || !file.storage_key) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    const wantView = req.query.variant === 'view' && !!file.view_key;
    const key = wantView ? file.view_key! : file.storage_key;
    const obj = await storeGet(key);
    if (!obj) {
      res.status(404).json({ error: 'File is missing from storage.' });
      return;
    }
    const name = wantView ? `${file.name.replace(/\.[^.]+$/, '')}.${(file.view_key!.split('.').pop() || 'bin').toLowerCase()}` : file.name;
    res.setHeader('Content-Type', (wantView ? file.view_mime : file.mime_type) || 'application/octet-stream');
    res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(name)}`);
    if (obj.size) res.setHeader('Content-Length', String(obj.size));
    res.setHeader('Cache-Control', 'private, max-age=3600');
    obj.stream.on('error', () => res.destroy());
    obj.stream.pipe(res);
  } catch (error: any) {
    if (!res.headersSent) res.status(500).json({ error: error.message });
  }
};

// GET /working-items/:id/guided-docs?folder=<sub_id>  -> Word files of the row (or of one of its folders)
export const listGuidedDocs = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const wi = await prisma.workingItem.findUnique({
      where: { working_id: parseInt(req.params.id, 10) },
      select: { checklist_item_id: true },
    });
    if (!wi) {
      res.status(404).json({ error: 'Checklist not found.' });
      return;
    }
    let parentId: number | null = null;
    const folderId = parseInt(String(req.query.folder || ''), 10);
    if (folderId) {
      const folder = await prisma.subChecklistItem.findUnique({ where: { sub_id: folderId }, select: { template_id: true } });
      parentId = folder?.template_id ?? -1;
    }
    const docs = await prisma.checklistFile.findMany({
      where: { checklist_item_id: wi.checklist_item_id, parent_id: parentId, kind: 'doc' },
      select: { file_id: true, name: true, file_size: true, mime_type: true, view_key: true, view_mime: true },
    });
    res.json({
      success: true,
      data: docs
        .sort((a, b) => naturalCompare(a.name, b.name))
        .map(({ view_key, ...d }) => ({ ...d, has_view: !!view_key })),
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// GET /checklist-items/:id/guided-docs  -> Word files at the top of a statutory section (its holder row)
export const listSectionDocs = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const docs = await prisma.checklistFile.findMany({
      where: { checklist_item_id: parseInt(req.params.id, 10), parent_id: null, kind: 'doc' },
      select: { file_id: true, name: true, file_size: true, mime_type: true, view_key: true, view_mime: true },
    });
    res.json({
      success: true,
      data: docs.sort((a, b) => naturalCompare(a.name, b.name)).map(({ view_key, ...d }) => ({ ...d, has_view: !!view_key })),
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// ---------------------------------------------------------------------------
// Workbook of an Excel point: the engagement's working copy is saved as gzipped sheet JSON.
// Until the first save the point opens its library template.
// ---------------------------------------------------------------------------

// GET /sub-items/:subId/workbook  -> saved copy (gzip JSON) or 204 when it still uses the template
export const getWorkbook = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    // A table keeps the workbook the team had saved before: it can still be opened (read only)
    const sub = await prisma.subChecklistItem.findUnique({ where: { sub_id: parseInt(req.params.subId, 10) } });
    if (!sub || !['excel', 'table'].includes(sub.item_kind)) {
      res.status(404).json({ error: 'Workbook not found.' });
      return;
    }
    if (!sub.workbook_key) {
      res.status(204).end();
      return;
    }
    const obj = await storeGet(sub.workbook_key);
    if (!obj) {
      res.status(204).end();
      return;
    }
    res.setHeader('Content-Type', 'application/octet-stream');
    if (obj.size) res.setHeader('Content-Length', String(obj.size));
    obj.stream.on('error', () => res.destroy());
    obj.stream.pipe(res);
  } catch (error: any) {
    if (!res.headersSent) res.status(500).json({ error: error.message });
  }
};

// PUT /sub-items/:subId/workbook  (raw gzip JSON body)
export const saveWorkbook = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const subId = parseInt(req.params.subId, 10);
    const sub = await prisma.subChecklistItem.findUnique({ where: { sub_id: subId } });
    if (!sub || sub.item_kind !== 'excel') {
      res.status(404).json({ error: 'Workbook not found.' });
      return;
    }
    const body = req.body as Buffer;
    if (!Buffer.isBuffer(body) || body.length < 10 || body[0] !== 0x1f || body[1] !== 0x8b) {
      res.status(400).json({ error: 'The workbook data was not received.' });
      return;
    }
    const key = `workbooks/${sub.working_id}/${subId}/${Date.now()}.json.gz`;
    await storePut(key, body, 'application/gzip');
    const data: any = { workbook_key: key, workbook_updated_at: new Date(), workbook_updated_by: req.user?.user_id || null };
    if (sub.status === REVIEWED_STATUS) data.status = MODIFIED_SINCE_REVIEWED;
    const updated = await prisma.subChecklistItem.update({ where: { sub_id: subId }, data });
    if (data.status) await recomputeParentStatus(sub.working_id);
    if (sub.workbook_key) await storeDelete(sub.workbook_key).catch(() => undefined);
    if (req.user) {
      await prisma.auditActivityLog.create({
        data: {
          actor_id: req.user.user_id,
          action: 'SAVE_WORKBOOK',
          entity_type: 'SubChecklistItem',
          entity_id: subId,
          details: `Saved workbook "${sub.description}" of checklist ${sub.working_id}${data.status ? ' (marked Modified Since Reviewed)' : ''}.`,
        },
      });
    }
    res.json({
      success: true,
      data: { workbook_updated_at: updated.workbook_updated_at, status: updated.status, has_workbook: true },
      status_changed: !!data.status,
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

import { gunzipSync, gzipSync } from 'zlib';
import { Response } from 'express';
import { prisma } from '../lib/prisma';
import { AuthenticatedRequest } from '../middleware/auth';
import { storeGet, storePut, streamToBuffer } from '../lib/storage';
import { compareWorkingItems, isDoneStatus } from '../../../shared/types';
import { rowTitle } from '../lib/trial-balance';
import { ensureSubItems } from './sub-checklist.controller';
import { materializeOrder, slotIndex } from './clipboard.controller';

/**
 * Roll forward (client feedback, 24 Dec 2026): a new engagement can start from the checklists of an
 * earlier one. Whole checklists are chosen; everything under them comes along. What is copied is
 * the structure: names, references, headings, order, hidden items, folders, sub checklists,
 * sub-heads, assertions, table pages with their columns and printed lines. What the team filled in
 * (answers, documents, remarks, files, queries, statuses, trial balance) is not.
 */

const plain = (s: string) => s.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

// GET /engagements/:id/roll-forward  -> its checklists by heading, for the picker
export const getRollForwardSource = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const id = parseInt(req.params.id, 10);
    const eng = await prisma.auditEngagement.findUnique({
      where: { engagement_id: id },
      select: {
        engagement_id: true,
        audit_type_id: true,
        checklist_layout: true,
        client: { select: { client_name: true } },
        audit_type: { select: { audit_name: true } },
        working_items: {
          select: {
            working_id: true, sort_index: true, display_category: true, custom_title: true, custom_ref: true, is_hidden: true, status: true,
            checklist_item: { select: { item_ref: true, phase_category: true, procedure: true, checklist_item_id: true } },
            sub_items: { select: { item_kind: true, is_hidden: true } },
          },
        },
      },
    });
    if (!eng) {
      res.status(404).json({ error: 'Engagement not found.' });
      return;
    }
    const layout = (Array.isArray(eng.checklist_layout) ? eng.checklist_layout : []) as any[];
    const place = new Map(layout.map((h) => [String(h?.name), h]));
    const rows = [...eng.working_items].sort(compareWorkingItems as any);
    const headings = new Map<string, any>();
    for (const r of rows) {
      const name = r.display_category || r.checklist_item.phase_category;
      if (!headings.has(name)) headings.set(name, { name, hidden: !!place.get(name)?.hidden, order: place.get(name)?.order ?? null, checklists: [] });
      headings.get(name).checklists.push({
        working_id: r.working_id,
        ref: r.custom_ref || r.checklist_item.item_ref,
        title: plain(rowTitle(r.custom_title, r.checklist_item.procedure)),
        hidden: r.is_hidden,
        status: r.status,
        done: isDoneStatus(r.status),
        sub_count: r.sub_items.filter((s) => s.item_kind !== 'folder').length,
      });
    }
    const list = [...headings.values()];
    list.forEach((h, i) => (h.at = h.order ?? i));
    list.sort((a, b) => a.at - b.at);
    res.json({ success: true, data: { engagement_id: id, client_name: eng.client.client_name, audit_name: eng.audit_type.audit_name, audit_type_id: eng.audit_type_id, headings: list } });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

/** A workbook the team made itself: the sheets, their layout and the heading rows, without the figures. */
const emptyWorkbook = async (key: string): Promise<Buffer | null> => {
  const obj = await storeGet(key);
  if (!obj) return null;
  const sheets = JSON.parse(gunzipSync(await streamToBuffer(obj.stream as any)).toString('utf8'));
  if (!Array.isArray(sheets)) return null;
  const isText = (v: any) => {
    const raw = v && typeof v === 'object' ? v.v ?? v.m ?? (Array.isArray(v.ct?.s) ? v.ct.s.map((x: any) => x?.v).join('') : '') : v;
    return raw !== null && raw !== undefined && String(raw).trim() !== '' && !Number.isFinite(Number(String(raw).replace(/,/g, '')));
  };
  for (const s of sheets) {
    const cells: any[] = Array.isArray(s.celldata) ? s.celldata : [];
    const perRow = new Map<number, number>();
    for (const c of cells) if (isText(c.v)) perRow.set(c.r, (perRow.get(c.r) || 0) + 1);
    const rows = [...perRow.keys()].sort((a, b) => a - b);
    // The heading row: the first with two or more names; a sheet without one keeps its first line
    const head = rows.find((r) => (perRow.get(r) || 0) >= 2) ?? rows[0] ?? -1;
    s.celldata = cells.filter((c) => c.r <= head);
    s.calcChain = [];
    delete s.data;
  }
  return gzipSync(Buffer.from(JSON.stringify(sheets), 'utf8'));
};

const MAX_COPIED_LINES = 400;

const copyStructure = async (userId: number | null, sourceId: number, targetId: number) => {
  const subs = await prisma.subChecklistItem.findMany({
    where: { working_id: sourceId },
    orderBy: { sno: 'asc' },
    include: { tables: { orderBy: { sort: 'asc' }, include: { _count: { select: { rows: true } } } } },
  });
  // A lead schedule the app made from the old trial balance comes back with the new one
  const keep = subs.filter((s) => !(s.item_kind !== 'folder' && !s.template_id && /^Lead Schedule - /.test(s.description) && (s.item_kind === 'excel' || s.tables.some((t) => (t.meta as any)?.lead))));
  // Written in batches, one per level: the database is remote and an engagement has hundreds of points
  const level = async (parents: Map<number | null, number | null>) => {
    const here = keep.filter((x) => parents.has(x.parent_sub_id));
    if (!here.length) return;
    const count = new Map<number | null, number>();
    const plan: { s: (typeof here)[number]; again: boolean; data: any }[] = [];
    for (const s of here) {
      const lines = s.tables.reduce((n, t) => n + t._count.rows, 0);
      // Large library workbooks are read again from the library when they are first opened
      const again = s.item_kind === 'table' && !!s.template_id && lines > MAX_COPIED_LINES;
      let workbook: string | null = null;
      if (s.item_kind === 'excel' && !s.template_id && s.workbook_key) {
        const body = await emptyWorkbook(s.workbook_key).catch(() => null);
        if (body) {
          workbook = `workbooks/${targetId}/rf-${s.sub_id}-${Date.now()}.json.gz`;
          await storePut(workbook, body, 'application/gzip');
        }
      }
      const sno = (count.get(s.parent_sub_id) || 0) + 1;
      count.set(s.parent_sub_id, sno);
      plan.push({
        s,
        again,
        data: {
          working_id: targetId,
          parent_sub_id: parents.get(s.parent_sub_id) ?? null,
          sno,
          description: s.description,
          sub_head: s.sub_head,
          assertion: s.assertion,
          is_hidden: s.is_hidden,
          is_default: s.is_default,
          status: 'Not Started',
          item_kind: again ? 'excel' : s.item_kind,
          template_id: s.template_id,
          workbook_key: workbook,
          workbook_updated_at: workbook ? new Date() : null,
          workbook_updated_by: workbook ? userId : null,
          created_by: s.is_default ? null : userId,
        },
      });
    }
    const made = await prisma.subChecklistItem.createManyAndReturn({ data: plan.map((x) => x.data), select: { sub_id: true, parent_sub_id: true, sno: true } });
    const idOf = new Map(made.map((m) => [`${m.parent_sub_id}|${m.sno}`, m.sub_id]));
    const newId = (x: (typeof plan)[number]) => idOf.get(`${x.data.parent_sub_id}|${x.data.sno}`)!;

    const pages = plan.filter((x) => x.s.item_kind === 'table' && !x.again).flatMap((x) => x.s.tables.filter((t) => !(t.meta as any)?.lead).map((t) => ({ t, sub_id: newId(x) })));
    if (pages.length) {
      const tables = await prisma.checklistTable.createManyAndReturn({
        data: pages.map(({ t, sub_id }) => ({ sub_id, sort: t.sort, name: t.name, intro: t.intro as any, columns: t.columns as any })),
        select: { table_id: true, sub_id: true, sort: true, name: true },
      });
      const tableOf = new Map(tables.map((t) => [`${t.sub_id}|${t.sort}|${t.name}`, t.table_id]));
      const target = new Map(pages.map(({ t, sub_id }) => [t.table_id, tableOf.get(`${sub_id}|${t.sort}|${t.name}`)!]));
      const labels = new Map(pages.map(({ t }) => [t.table_id, (t.columns as any[]).filter((c) => c.role).map((c) => c.key as string)]));
      const rows = await prisma.checklistTableRow.findMany({
        where: { table_id: { in: pages.filter(({ t }) => t._count.rows).map(({ t }) => t.table_id) } },
        orderBy: { sort: 'asc' },
        select: { table_id: true, sort: true, cells: true },
      });
      const data = rows
        .filter((r) => (r.cells as any)?._p)
        .map((r) => {
          const c = r.cells as Record<string, any>;
          const cells: Record<string, any> = { _p: 1 };
          if (c._s) cells._s = c._s;
          for (const k of labels.get(r.table_id) || []) if (c[k]) cells[k] = c[k];
          if (c._d) Object.assign(cells, c._d, { _d: c._d });
          return { table_id: target.get(r.table_id)!, sort: r.sort, cells };
        })
        .filter((r) => Object.keys(r.cells).length > 1);
      for (let i = 0; i < data.length; i += 1000) await prisma.checklistTableRow.createMany({ data: data.slice(i, i + 1000) });
    }
    await level(new Map(plan.filter((x) => x.s.item_kind === 'folder').map((x) => [x.s.sub_id, newId(x)])));
  };
  await level(new Map([[null, null]]));
};

/** Puts the chosen checklists of `sourceId` into a new engagement. Returns how many were copied. */
export const rollForward = async (userId: number | null, sourceId: number, targetId: number, chosen: number[]): Promise<number> => {
  const [source, target] = await Promise.all([
    prisma.auditEngagement.findUnique({ where: { engagement_id: sourceId }, select: { checklist_layout: true } }),
    prisma.auditEngagement.findUnique({ where: { engagement_id: targetId }, select: { checklist_layout: true } }),
  ]);
  if (!source || !target) throw new Error('The engagement to roll forward from was not found.');
  const items = (await prisma.workingItem.findMany({ where: { engagement_id: sourceId, working_id: { in: chosen } }, include: { checklist_item: true } })).sort(compareWorkingItems as any);
  const existing = await prisma.workingItem.findMany({
    where: { engagement_id: targetId },
    select: { working_id: true, checklist_item_id: true, performed_by: true, reviewed_by: true, checklist_item: { select: { phase_category: true } } },
  });
  const team = existing[0];
  if (!team || !items.length) return 0;

  let order: any[] | null = null;
  const taken = new Set<number>();
  const usedHeadings = new Set<string>();
  const lastIn = new Map<string, number>();
  const copies: [number, number][] = [];
  for (const src of items) {
    const category = src.display_category || src.checklist_item.phase_category;
    usedHeadings.add(category);
    const names = {
      custom_title: src.custom_title,
      custom_ref: src.custom_ref,
      is_hidden: src.is_hidden,
      display_category: category === src.checklist_item.phase_category ? null : category,
    };
    const match = existing.find((e) => e.checklist_item_id === src.checklist_item_id && !taken.has(e.working_id));
    let id: number;
    if (match) {
      id = match.working_id;
      const moved = names.display_category !== null;
      if (moved) order ||= await materializeOrder(targetId);
      await prisma.workingItem.update({ where: { working_id: id }, data: { ...names, ...(moved ? { sort_index: slotIndex(order!, category, lastIn.get(category) ?? null, id) } : {}) } });
      if (moved) order = await materializeOrder(targetId);
    } else {
      order ||= await materializeOrder(targetId);
      const made = await prisma.workingItem.create({
        data: {
          engagement_id: targetId,
          checklist_item_id: src.checklist_item_id,
          performed_by: team.performed_by,
          reviewed_by: team.reviewed_by,
          accounting_reference_snapshot: src.accounting_reference_snapshot,
          status: 'Not Started',
          ...names,
          sort_index: slotIndex(order, category, lastIn.get(category) ?? null),
        },
        select: { working_id: true },
      });
      id = made.working_id;
      order = await materializeOrder(targetId);
    }
    taken.add(id);
    lastIn.set(category, id);
    copies.push([src.working_id, id]);
  }
  // Three checklists at a time
  await Promise.all(
    [0, 1, 2].map(async () => {
      for (let next = copies.shift(); next; next = copies.shift()) {
        await ensureSubItems(next[0]);
        await copyStructure(userId, next[0], next[1]);
      }
    })
  );

  // Headings made or hidden in the earlier engagement come along with their checklists
  const from = (Array.isArray(source.checklist_layout) ? source.checklist_layout : []) as any[];
  const now = (Array.isArray(target.checklist_layout) ? target.checklist_layout : []) as any[];
  const add = from.filter((h) => h && usedHeadings.has(String(h.name)) && !now.some((x) => x?.name === h.name));
  if (add.length) await prisma.auditEngagement.update({ where: { engagement_id: targetId }, data: { checklist_layout: [...now, ...add] as any } });
  return items.length;
};

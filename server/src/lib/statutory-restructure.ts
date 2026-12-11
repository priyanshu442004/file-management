import { prisma } from './prisma';
import { STATUTORY_CATEGORY, naturalCompare, sectionCategory } from '../../../shared/types';

/**
 * Statutory Audit (BGJC library) layout, Dec 2026 client feedback: the sections (A Acceptance of Audit,
 * B Pre Field Work, ...) are the headings of the engagement checklist, and each top-level folder or
 * Excel workbook of a section is a checklist row ("one level up" from the first import, where a whole
 * section was a single row under a "Statutory Audit Checklist" heading).
 *
 * A section keeps a master row of kind 'section': it is never copied into an engagement and only holds
 * the section's own Word files (its Guided Audit Procedures).
 */

/** Ref of a library entry from its name: "B1 Risk Evaluation" -> B1, "D 1.01 Review" -> D1.01, "D.1.05.01 x" -> D1.05.01. */
export const entryRef = (name: string, sectionRef: string): string | null => {
  const m = name.match(/^\s*([A-Za-z])[\s.]*(\d+(?:\.\d+)*)/);
  if (!m || m[1].toUpperCase() !== sectionRef.toUpperCase()) return null;
  return `${m[1].toUpperCase()}${m[2]}`;
};

/** Title of a library entry: its name without the ref and the file extension. */
export const entryTitle = (name: string, sectionRef: string): string => {
  const base = name.replace(/\.(xlsx|xlsm|xltm|xltx|xls)$/i, '').replace(/\s+/g, ' ').trim();
  const m = base.match(/^\s*([A-Za-z])[\s.]*(\d+(?:\.\d+)*)\s*[-–:.]?\s*/);
  const rest = m && m[1].toUpperCase() === sectionRef.toUpperCase() ? base.slice(m[0].length).trim() : base;
  return rest || base;
};

type FileRow = { file_id: number; parent_id: number | null; kind: string; name: string; sort: number };

/** Unique refs for the entries of one section, in display order. */
export const refsFor = (entries: { name: string }[], sectionRef: string, taken: Set<string>): string[] =>
  entries.map((e, i) => {
    let ref = entryRef(e.name, sectionRef) || `${sectionRef}-${i + 1}`;
    if (taken.has(ref)) {
      let n = 2;
      while (taken.has(`${ref}-${n}`)) n++;
      ref = `${ref}-${n}`;
    }
    taken.add(ref);
    return ref;
  });

/**
 * One-time migration of data imported with the old layout. Idempotent: a section already turned into a
 * holder (kind 'section') is skipped. Work already done in engagements moves with the files: a folder's
 * contents become the new row's sub checklist, a workbook becomes the new row's only point.
 */
export const restructureStatutoryLibrary = async (): Promise<string[]> => {
  const done: string[] = [];
  const sections = await prisma.checklistItem.findMany({
    where: { phase_category: STATUTORY_CATEGORY, kind: 'item', files: { some: {} } },
    orderBy: { item_ref: 'asc' },
  });
  if (!sections.length) return done;

  const touchedRows: number[] = [];
  for (const S of sections) {
    await prisma.$transaction(
      async (tx) => {
        const cat = sectionCategory(S.item_ref, S.procedure);
        const files: FileRow[] = await tx.checklistFile.findMany({
          where: { checklist_item_id: S.checklist_item_id },
          select: { file_id: true, parent_id: true, kind: true, name: true, sort: true },
        });
        const kids = new Map<number | null, FileRow[]>();
        files.forEach((f) => {
          if (!kids.has(f.parent_id)) kids.set(f.parent_id, []);
          kids.get(f.parent_id)!.push(f);
        });
        const descendants = (id: number): number[] => (kids.get(id) || []).flatMap((c) => [c.file_id, ...descendants(c.file_id)]);
        const entries = (kids.get(null) || [])
          .filter((f) => f.kind === 'folder' || f.kind === 'excel')
          .sort((a, b) => a.sort - b.sort || naturalCompare(a.name, b.name));

        const taken = new Set(
          (await tx.checklistItem.findMany({ where: { audit_type_id: S.audit_type_id }, select: { item_ref: true } })).map((c) => c.item_ref)
        );
        const refs = refsFor(entries, S.item_ref, taken);
        const newItems: { entry: FileRow; ci: number }[] = [];
        for (let i = 0; i < entries.length; i++) {
          const e = entries[i];
          const ci = await tx.checklistItem.create({
            data: {
              audit_type_id: S.audit_type_id,
              item_ref: refs[i],
              phase_category: cat,
              procedure: entryTitle(e.name, S.item_ref),
              accounting_reference: S.accounting_reference,
              kind: 'item',
            },
          });
          if (e.kind === 'folder') {
            const sub = descendants(e.file_id);
            if (sub.length) await tx.checklistFile.updateMany({ where: { file_id: { in: sub } }, data: { checklist_item_id: ci.checklist_item_id } });
            await tx.checklistFile.updateMany({ where: { parent_id: e.file_id }, data: { parent_id: null } });
            await tx.checklistFile.delete({ where: { file_id: e.file_id } });
          } else {
            await tx.checklistFile.update({ where: { file_id: e.file_id }, data: { checklist_item_id: ci.checklist_item_id, sort: 1 } });
          }
          newItems.push({ entry: e, ci: ci.checklist_item_id });
        }
        await tx.checklistItem.update({ where: { checklist_item_id: S.checklist_item_id }, data: { kind: 'section', phase_category: cat } });

        // Engagements that already use the section
        const rows = await tx.workingItem.findMany({ where: { checklist_item_id: S.checklist_item_id } });
        for (const W of rows) {
          const roots = await tx.subChecklistItem.findMany({ where: { working_id: W.working_id, parent_sub_id: null } });
          const used = new Set<number>();
          for (let i = 0; i < newItems.length; i++) {
            const { entry, ci } = newItems[i];
            const NW = await tx.workingItem.create({
              data: {
                engagement_id: W.engagement_id,
                checklist_item_id: ci,
                performed_by: W.performed_by,
                reviewed_by: W.reviewed_by,
                accounting_reference_snapshot: W.accounting_reference_snapshot,
                status: 'Not Started',
                is_hidden: W.is_hidden,
                display_category: W.display_category,
                sort_index: (W.sort_index ?? 0) + (i + 1),
              },
            });
            touchedRows.push(NW.working_id);
            const X = roots.find((r) => r.template_id === entry.file_id);
            if (!X) continue;
            used.add(X.sub_id);
            // Everything under X moves to the new row
            const ids: number[] = [];
            let frontier = [X.sub_id];
            while (frontier.length) {
              const next = await tx.subChecklistItem.findMany({ where: { parent_sub_id: { in: frontier } }, select: { sub_id: true } });
              frontier = next.map((n) => n.sub_id);
              ids.push(...frontier);
            }
            const xAtts = await tx.attachment.count({ where: { sub_id: X.sub_id } });
            if (entry.kind === 'folder' && xAtts === 0 && !X.observations_remarks && !X.query_comment) {
              // Unwrap the folder: its contents are the new row's sub checklist
              if (ids.length) {
                await tx.subChecklistItem.updateMany({ where: { sub_id: { in: ids } }, data: { working_id: NW.working_id } });
                await tx.attachment.updateMany({ where: { sub_id: { in: ids } }, data: { working_id: NW.working_id } });
              }
              await tx.subChecklistItem.updateMany({ where: { parent_sub_id: X.sub_id }, data: { parent_sub_id: null } });
              await tx.subChecklistItem.delete({ where: { sub_id: X.sub_id } });
            } else {
              const all = [X.sub_id, ...ids];
              await tx.subChecklistItem.updateMany({ where: { sub_id: { in: all } }, data: { working_id: NW.working_id } });
              await tx.subChecklistItem.update({ where: { sub_id: X.sub_id }, data: { sno: 1 } });
              await tx.attachment.updateMany({ where: { sub_id: { in: all } }, data: { working_id: NW.working_id } });
            }
          }
          // Points users added at the section level stay on the old row; an empty old row goes
          const left = roots.filter((r) => !used.has(r.sub_id));
          if (left.length === 0 && (await tx.attachment.count({ where: { working_id: W.working_id } })) === 0) {
            await tx.workingItem.delete({ where: { working_id: W.working_id } });
          } else {
            await tx.workingItem.update({ where: { working_id: W.working_id }, data: { custom_title: `${S.procedure} — other points` } });
            touchedRows.push(W.working_id);
          }
        }
        done.push(`${S.item_ref}: ${entries.length} rows, ${rows.length} engagement(s)`);
      },
      { timeout: 120000, maxWait: 20000 }
    );
  }

  // Number the moved points 1..n and refresh the derived statuses
  const { recomputeParentStatus } = await import('../controllers/sub-checklist.controller');
  for (const w of touchedRows) {
    const exists = await prisma.workingItem.findUnique({ where: { working_id: w }, select: { working_id: true } });
    if (!exists) continue;
    const roots = await prisma.subChecklistItem.findMany({ where: { working_id: w, parent_sub_id: null }, orderBy: [{ sno: 'asc' }, { sub_id: 'asc' }] });
    for (let i = 0; i < roots.length; i++) if (roots[i].sno !== i + 1) await prisma.subChecklistItem.update({ where: { sub_id: roots[i].sub_id }, data: { sno: i + 1 } });
    await recomputeParentStatus(w);
  }
  return done;
};

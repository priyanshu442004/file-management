import { savedWorkbookGrids } from './workbook-tables';
import { TableColumn, TableRowSeed } from './checklist-tables';

/**
 * The trial balance page of a lead schedule (statutory engagements): one entry per ledger, with the
 * balances from the trial balance in use and the team's adjustments, references and remarks.
 */
export const LEAD_SHEET = 'Lead Schedule';
export type LeadLineData = { gl_code: string | null; gl_description: string | null; cur: number | null; prev: number | null };

export const leadColumns = (curLabel: string, prevLabel: string): TableColumn[] => [
  { key: 'code', ref: 'GL code', label: 'GL code', kind: 'text', role: 'label', fixed: true },
  { key: 'name', ref: 'Ledger', label: 'Ledger', kind: 'text', role: 'main', fixed: true },
  { key: 'cur', ref: `${curLabel} (as per TB)`, label: `${curLabel} (as per TB)`, kind: 'text', num: true, sum: true, fixed: true },
  { key: 'adj', ref: 'Adjustments', label: 'Adjustments', kind: 'text', num: true, sum: true },
  { key: 'final', ref: 'Final balance', label: 'Final balance', kind: 'text', num: true, sum: true, calc: '{cur}+{adj}' },
  { key: 'prev', ref: prevLabel, label: prevLabel, kind: 'text', num: true, sum: true, fixed: true },
  { key: 'mov', ref: 'Movement', label: 'Movement', kind: 'text', num: true, sum: true, calc: '{cur}+{adj}-{prev}' },
  { key: 'movp', ref: 'Movement %', label: 'Movement %', kind: 'text', num: true, pct: true, calc: '({cur}+{adj}-{prev})/ABS({prev})' },
  { key: 'wp', ref: 'W.P. Ref', label: 'W.P. Ref', kind: 'text' },
  { key: 'rem', ref: 'Remarks', label: 'Remarks', kind: 'text' },
];

export const ledgerKey = (code: unknown, name: unknown) => `${String(code ?? '').trim()}|${String(name ?? '').trim().toLowerCase()}`;
const amount = (n: number | null) => (n === null || n === undefined ? undefined : { t: String(Math.round(n * 100) / 100) });

export const leadCells = (l: LeadLineData): TableRowSeed => {
  const cells: TableRowSeed = { _tb: ledgerKey(l.gl_code, l.gl_description) };
  if (l.gl_code) cells.code = { t: l.gl_code };
  if (l.gl_description) cells.name = { t: l.gl_description };
  const cur = amount(l.cur);
  const prev = amount(l.prev);
  if (cur) cells.cur = cur;
  if (prev) cells.prev = prev;
  return cells;
};

/** What the team typed in a lead schedule saved as a workbook: adjustments, references, remarks by ledger. */
export const inputsFromWorkbook = (gz: Buffer): Map<string, TableRowSeed> => {
  const out = new Map<string, TableRowSeed>();
  const g = savedWorkbookGrids(gz).find((s) => s.name === LEAD_SHEET);
  if (!g) return out;
  for (const [r, cells] of g.rows) {
    if (r < 6 || /^total$/i.test(cells.get(1) || '')) continue;
    const mine: TableRowSeed = {};
    if (cells.get(3)) mine.adj = { t: cells.get(3)!.replace(/,/g, '') };
    if (cells.get(8)) mine.wp = { t: cells.get(8) };
    if (cells.get(9)) mine.rem = { t: cells.get(9) };
    if (Object.keys(mine).length) out.set(ledgerKey(cells.get(0), cells.get(1)), mine);
  }
  return out;
};

import { readSheetRows } from './sheet';

/**
 * Reads a trial balance (Excel / CSV). The header row is the one with a "Group" column; the
 * figures are the last two columns of the header (e.g. "FY 26-27" and "FY 25-26").
 */

export type TbLine = { gl_code: string; gl_description: string; sch: string; group: string; sub_group: string; cur: number | null; prev: number | null };
export type TbGroup = { group: string; lines: number; cur: number; prev: number };
export type ParsedTb = { cur_label: string; prev_label: string; lines: TbLine[]; groups: TbGroup[] };

const norm = (s: string) => String(s || '').replace(/\s+/g, ' ').trim();
const findCol = (head: string[], re: RegExp, not?: RegExp) => head.findIndex((h) => re.test(h) && !(not && not.test(h)));

/** "1,23,456.50", "(1,200)", "-", "" -> number | null */
export const parseAmount = (v: string): number | null => {
  const s = norm(v).replace(/[₹$,\s]/g, '');
  if (!s || s === '-' || s === '–') return null;
  const neg = /^\(.*\)$/.test(s) || /cr$/i.test(s);
  const n = Number(s.replace(/^\((.*)\)$/, '$1').replace(/(dr|cr)$/i, ''));
  if (!Number.isFinite(n)) return null;
  return neg ? -Math.abs(n) : n;
};

export const parseTrialBalance = async (file: File): Promise<ParsedTb> => {
  if (!/\.(xlsx|xlsm|csv|tsv|txt)$/i.test(file.name)) throw new Error('Choose an Excel (.xlsx) or CSV file.');
  const rows = await readSheetRows(file);
  const headerIdx = rows.findIndex((r) => r.some((c) => /^group(s)?(\s*name)?$/i.test(norm(c))));
  if (headerIdx < 0) throw new Error('No "Group" column was found. The trial balance needs a header row with a Group column.');
  const head = rows[headerIdx].map(norm);
  const gCol = findCol(head, /^group(s)?(\s*name)?$/i);
  const sgCol = findCol(head, /^sub[\s-]*group/i);
  const codeCol = findCol(head, /(gl|ledger|account|a\/c)\s*(code|no|number)|^code$/i);
  const descCol = findCol(head, /description|ledger\s*name|account\s*name|particular|^name$/i, /sub[\s-]*group/i);
  const schCol = findCol(head, /^sch/i);
  // The figures: the last two filled header cells
  const filled = head.map((h, i) => (h ? i : -1)).filter((i) => i >= 0 && i !== gCol && i !== sgCol);
  const [curCol, prevCol] = filled.slice(-2);
  if (curCol === undefined || prevCol === undefined || curCol <= gCol) throw new Error('The last two columns should hold the figures (e.g. FY 26-27 and FY 25-26).');

  const lines: TbLine[] = [];
  for (const r of rows.slice(headerIdx + 1)) {
    if (!r || !r.some((c) => norm(c))) continue;
    // A repeated header row (long TBs printed in pages)
    if (/^group(s)?(\s*name)?$/i.test(norm(r[gCol]))) continue;
    const cur = parseAmount(r[curCol] ?? '');
    const prev = parseAmount(r[prevCol] ?? '');
    const line: TbLine = {
      gl_code: codeCol >= 0 ? norm(r[codeCol]) : '',
      gl_description: descCol >= 0 ? norm(r[descCol]) : '',
      sch: schCol >= 0 ? norm(r[schCol]) : '',
      group: norm(r[gCol]),
      sub_group: sgCol >= 0 ? norm(r[sgCol]) : '',
      cur,
      prev,
    };
    // A total line without a ledger or group is skipped
    if (!line.gl_code && !line.gl_description && !line.group) continue;
    lines.push(line);
  }
  if (!lines.length) throw new Error('No lines were found under the header row.');

  const byGroup = new Map<string, TbGroup>();
  for (const l of lines) {
    const g = byGroup.get(l.group) || { group: l.group, lines: 0, cur: 0, prev: 0 };
    g.lines += 1;
    g.cur += l.cur || 0;
    g.prev += l.prev || 0;
    byGroup.set(l.group, g);
  }
  return { cur_label: head[curCol], prev_label: head[prevCol], lines, groups: Array.from(byGroup.values()) };
};

const fmt = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Indian grouping, negatives in brackets (as in a TB). */
export const formatAmount = (n: number | null | undefined) => (n === null || n === undefined ? '' : n < 0 ? `(${fmt.format(-n)})` : fmt.format(n));

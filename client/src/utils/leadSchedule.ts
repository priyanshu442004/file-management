/**
 * The "Lead Schedule" sheet the app builds from the trial balance, for a checklist that has no
 * lead schedule of its own (client feedback, 22 Dec 2026).
 *
 * One row per ledger: balance as per TB, audit adjustments, final balance, previous year, movement
 * and movement %, working paper reference and remarks. Totals and movements are live formulas.
 */

export type LeadLine = { gl_code: string | null; gl_description: string | null; cur: number | null; prev: number | null };
export type LeadInfo = {
  client: string;
  area: string;
  curLabel: string;
  prevLabel: string;
  importedAt: string;
  lines: LeadLine[];
};

export const LEAD_SHEET = 'Lead Schedule';
const COLS = ['GL Code', 'Particulars', '', 'Adjustments', 'Final balance', '', 'Movement', 'Movement %', 'W.P. Ref', 'Remarks'];
/** Columns the team fills in: kept when a new trial balance is imported. */
const INPUT_COLS = [3, 8, 9];
const HEAD_ROW = 4;
const TITLE_COLS = 5;
const MONEY = '#,##0.00';
const money = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

type Cell = { r: number; c: number; v: any };
const round = (n: number) => Math.round(n * 100) / 100;
const text = (s: string, extra: object = {}) => ({ v: s, m: s, ct: { fa: 'General', t: 'g' }, ...extra });
const amount = (n: number | null, extra: object = {}) =>
  n === null ? null : { v: round(n), m: money.format(round(n)), ct: { fa: MONEY, t: 'n' }, ht: 2, ...extra };
const percent = (n: number | null, extra: object = {}) =>
  n === null ? text('', { ht: 2, ...extra }) : { v: n, m: `${(n * 100).toFixed(1)}%`, ct: { fa: '0.0%', t: 'n' }, ht: 2, ...extra };

const numberIn = (cell: any): number => {
  const n = Number(String(cell?.v ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : 0;
};
const lineKey = (code: unknown, name: unknown) => `${String(code ?? '').trim()}|${String(name ?? '').trim().toLowerCase()}`;

/** Ledger rows and the total row. `kept`: what the team typed in the input columns, by ledger. */
const bodyCells = (info: LeadInfo, kept: Map<string, Record<number, any>>) => {
  const cells: Cell[] = [];
  const first = HEAD_ROW + 1;
  const formula = (r: number, c: number, f: string, value: any) => cells.push({ r, c, v: { ...value, f } });
  const total = { cur: 0, adj: 0, prev: 0 };
  info.lines.forEach((l, i) => {
    const r = first + i;
    const x = r + 1;
    const mine = kept.get(lineKey(l.gl_code, l.gl_description)) || {};
    const cur = l.cur || 0;
    const prev = l.prev || 0;
    const adj = numberIn(mine[3]);
    total.cur += cur;
    total.adj += adj;
    total.prev += prev;
    if (l.gl_code) cells.push({ r, c: 0, v: text(l.gl_code) });
    cells.push({ r, c: 1, v: text(l.gl_description || '') });
    cells.push({ r, c: 2, v: amount(cur) });
    // An empty adjustment cell carries the number format, so what is typed there reads as an amount
    INPUT_COLS.forEach((c) => (mine[c] ? cells.push({ r, c, v: mine[c] }) : c === 3 && cells.push({ r, c, v: { ct: { fa: MONEY, t: 'n' }, ht: 2 } })));
    formula(r, 4, `=C${x}+D${x}`, amount(cur + adj));
    cells.push({ r, c: 5, v: amount(prev) });
    formula(r, 6, `=E${x}-F${x}`, amount(cur + adj - prev));
    formula(r, 7, `=IF(F${x}=0,"",G${x}/ABS(F${x}))`, percent(prev ? (cur + adj - prev) / Math.abs(prev) : null));
  });
  const t = first + info.lines.length;
  const x = t + 1;
  const look = { bl: 1, bg: '#f1f5f9' };
  cells.push({ r: t, c: 0, v: text('', look) }, { r: t, c: 1, v: text('Total', look) });
  const sums: [number, string, number][] = [
    [2, 'C', total.cur],
    [3, 'D', total.adj],
    [4, 'E', total.cur + total.adj],
    [5, 'F', total.prev],
    [6, 'G', total.cur + total.adj - total.prev],
  ];
  sums.forEach(([c, L, n]) => formula(t, c, `=SUM(${L}${first + 1}:${L}${t})`, amount(n, look)));
  formula(t, 7, `=IF(F${x}=0,"",G${x}/ABS(F${x}))`, percent(total.prev ? (total.cur + total.adj - total.prev) / Math.abs(total.prev) : null, look));
  cells.push({ r: t, c: 8, v: text('', look) }, { r: t, c: 9, v: text('', look) });
  return { cells, totalRow: t };
};

const headCells = (info: LeadInfo): Cell[] => [
  // The two title lines run across A:E, so a long name is not cut at the first column
  ...[text(info.client, { bl: 1, fs: 14 }), text(`Lead Schedule - ${info.area}`, { bl: 1, fs: 11 })].flatMap((v, r) => [
    { r, c: 0, v: { ...v, mc: { r, c: 0, rs: 1, cs: TITLE_COLS } } },
    ...Array.from({ length: TITLE_COLS - 1 }, (_, i) => ({ r, c: i + 1, v: { mc: { r, c: 0 } } })),
  ]),
  { r: 2, c: 0, v: text('Prepared by:', { fc: '#475569' }) },
  { r: 2, c: 4, v: text('Reviewed by:', { fc: '#475569' }) },
  ...COLS.map((label, c) => ({
    r: HEAD_ROW,
    c,
    v: text(c === 2 ? `${info.curLabel} (as per TB)` : c === 5 ? info.prevLabel : label, { bl: 1, bg: '#1e3a5f', fc: '#ffffff', tb: 2, vt: 0, ht: c >= 2 && c <= 7 ? 2 : 1 }),
  })),
];

const chain = (cells: Cell[], id: string) => cells.filter((x) => x.v?.f).map((x) => ({ r: x.r, c: x.c, id }));

/**
 * Lakh / crore commas on the sheet's amounts. The grid writes recalculated figures as 1,234,567.00;
 * a number format for Indian grouping would lose the minus sign on some figures, so only the shown
 * text is set here, each time the sheet is opened.
 */
export const showIndianFigures = (sheet: any) => {
  const fix = (v: any) => {
    if (v && typeof v.v === 'number' && v.ct?.fa === MONEY) v.m = money.format(v.v);
  };
  if (Array.isArray(sheet?.data)) sheet.data.forEach((row: any[]) => row?.forEach(fix));
  (sheet?.celldata || []).forEach((x: any) => fix(x?.v));
};

/** A new lead schedule sheet. */
export const buildLeadSheet = (info: LeadInfo) => {
  const id = `lead-${Date.now()}`;
  const { cells, totalRow } = bodyCells(info, new Map());
  const celldata = [...headCells(info), ...cells];
  return {
    name: LEAD_SHEET,
    id,
    status: 1,
    order: 0,
    celldata,
    calcChain: chain(celldata, id),
    luckysheet_select_save: [{ row: [0, 0], column: [0, 0], row_focus: 0, column_focus: 0 }],
    row: Math.max(100, totalRow + 40),
    column: 26,
    config: {
      merge: Object.fromEntries([0, 1].map((r) => [`${r}_0`, { r, c: 0, rs: 1, cs: TITLE_COLS }])),
      columnlen: Object.fromEntries([120, 300, 140, 130, 140, 140, 130, 100, 100, 240].map((w, i) => [i, w])),
      rowlen: { 0: 26, [HEAD_ROW]: 38 },
      borderInfo: [
        {
          rangeType: 'range',
          borderType: 'border-all',
          style: '1',
          color: '#cbd5e1',
          range: [{ row: [HEAD_ROW, totalRow], column: [0, COLS.length - 1] }],
        },
      ],
    },
  };
};

/**
 * Puts a newer trial balance into a saved lead schedule: figures and ledgers are replaced, what the
 * team typed (adjustments, references, remarks, anything above or below the table) stays.
 * Returns null when the sheet no longer has the app's layout; it is then left as the team made it.
 */
export const refreshLeadSheet = (sheet: any, info: LeadInfo): any | null => {
  const cells: Cell[] = [];
  if (Array.isArray(sheet?.data)) sheet.data.forEach((row: any[], r: number) => row?.forEach((v, c) => v != null && cells.push({ r, c, v })));
  else for (const x of sheet?.celldata || []) cells.push({ r: x.r, c: x.c, v: x.v });
  const at = new Map(cells.map((x) => [`${x.r}_${x.c}`, x.v]));
  const value = (r: number, c: number) => String(at.get(`${r}_${c}`)?.v ?? '').trim();
  if (value(HEAD_ROW, 0) !== COLS[0] || value(HEAD_ROW, 1) !== COLS[1] || value(HEAD_ROW, 3) !== COLS[3] || value(HEAD_ROW, 8) !== COLS[8]) return null;
  const lastRow = cells.reduce((m, x) => Math.max(m, x.r), 0);
  let oldTotal = -1;
  for (let r = HEAD_ROW + 1; r <= lastRow; r++) {
    if (value(r, 1) === 'Total' && /^=SUM\(/i.test(String(at.get(`${r}_2`)?.f || ''))) {
      oldTotal = r;
      break;
    }
  }
  if (oldTotal < 0) return null;

  const wanted = new Set(info.lines.map((l) => lineKey(l.gl_code, l.gl_description)));
  const kept = new Map<string, Record<number, any>>();
  for (let r = HEAD_ROW + 1; r < oldTotal; r++) {
    const mine: Record<number, any> = {};
    INPUT_COLS.forEach((c) => {
      const v = at.get(`${r}_${c}`);
      if (v && String(v.v ?? v.m ?? '').trim()) mine[c] = v;
      else if (Array.isArray(v?.ct?.s)) mine[c] = v;
    });
    const key = lineKey(value(r, 0), value(r, 1));
    // The team's own formulas point at cells that may move: leave the sheet as it is
    if (Object.values(mine).some((v) => v?.f)) return null;
    // A ledger with the team's work on it is no longer in the trial balance: don't drop it silently
    if (Object.keys(mine).length && !wanted.has(key)) return null;
    if (Object.keys(mine).length) kept.set(key, mine);
  }
  const { cells: body, totalRow } = bodyCells(info, kept);
  const shift = totalRow - oldTotal;
  if (shift && cells.some((x) => x.r > oldTotal && x.v?.f)) return null;
  const labels: Record<number, string> = { 2: `${info.curLabel} (as per TB)`, 5: info.prevLabel };
  const next: Cell[] = [
    ...cells
      .filter((x) => x.r <= HEAD_ROW)
      .map((x) => (x.r === HEAD_ROW && labels[x.c] ? { ...x, v: { ...x.v, v: labels[x.c], m: labels[x.c] } } : x)),
    ...body,
    ...cells.filter((x) => x.r > oldTotal).map((x) => ({ ...x, r: x.r + shift })),
  ];
  const { data: _data, ...rest } = sheet;
  return {
    ...rest,
    celldata: next,
    calcChain: chain(next, sheet.id),
    row: Math.max(Number(sheet.row) || 100, totalRow + 40),
  };
};

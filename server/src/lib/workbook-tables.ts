import { gunzipSync } from 'zlib';
import { readWorkbookGrids, sheetToTable, SheetGrid, TableColumn, TableDef, TableRowSeed } from './checklist-tables';

/**
 * Any statutory workbook -> tables (client feedback, 24 Dec 2026: "all Excel files in statutory").
 *
 * Three kinds of sheet are recognised:
 *  - questionnaire ("Particulars | Yes/No | Comments"): every point is a field (as A2 / A9.01);
 *  - register (a header row with several columns: control sheets, lead schedules, audit procedures,
 *    accounting standard checklists): every header is a field and every printed line is an entry;
 *  - form (numbered points without a header row): every point is a field.
 * A sheet with nothing to fill in is a guide page. Guides come first.
 */

const clean = (s: string) => s.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
const oneLine = (s: string) => clean(s).replace(/\s*\n\s*/g, ' ');
const isNumber = (s: string) => /^\s*[(-]?\s*[\d,]*\.?\d+(e[-+]?\d+)?\s*%?\)?\s*$/i.test(s);
const isError = (s: string) => /^#(DIV\/0!|REF!|N\/A|VALUE!|NAME\?|NUM!|NULL!)$/.test(s.trim());
const SIGN_RE = /^\s*(a?approved|prepared|reviewed|archived|authori[sz]ed|checked|signed)\s*(by|on)\b.{0,12}$|^\s*(name|date|signatures?|sign|designation|initials?)\s*:?\s*_*\s*$/i;
const PLACEHOLDER_RE = /^\s*(x{2,}(-y+)?|_{2,}|`|₹|rs\.?|dd[\/-]mm.*|mm[\/-]dd.*|\[?_+\]?)\s*$/i;
const FILL_RE = /^\s*(document (the|your)\b.{0,60}|\(?\s*yes\s*\/\s*no.{0,12}\)?)\s*:?\s*$/i;
const NOTE_RE = /^\s*notes?\b\s*[:.\-–]/i;
const TOTAL_RE = /^\s*(sub|grand|net)?\s*-?\s*total\b/i;
const KEY_RE =
  /^\s*(s(r|l)?\.?\s*no|sl\b|reference$|ref\b|particulars?\b|descriptions?\b|month$|account\b|fsa$|area\s*$|standard$|clause|assessment year|voucher|as\s*$|name of|test title|results? on|audit procedure|remarks|requirements?$|amount|as (at|on)\b|for the (year|period)|wp ref|working paper|sample statistics|tests?$|statistics$|volume$|value$|number$|quantity|issued$|type of|fixed assets$|gross block|net block|doc\.?\s*no|prepared by$)/i;
const GUIDE_NAME = /instruct|guid|overview|introduct|read\s*me|how to|applicability chart/i;
export const isGuide = (t: { name: string; columns: unknown }) => !Array.isArray(t.columns) || t.columns.length === 0;

/** Instruction pages first, everything else in the workbook's order. */
export const guidesFirst = <T extends { name: string; columns: unknown }>(tables: T[]): T[] => {
  const first = (t: T) => isGuide(t) && GUIDE_NAME.test(t.name);
  return [...tables.filter(first), ...tables.filter((t) => !first(t))];
};

const choicesOf = (header: string): string[] | null => {
  const t = oneLine(header).replace(/\bn\s*[./]\s*a\b\.?/gi, 'NA');
  const m = t.match(/\(?\s*(yes\s*[\/,]\s*no(?:\s*[\/,]\s*(?:na|not applicable))?)\b/i);
  if (!m) return null;
  return /na|not applicable/i.test(m[1].replace(/^yes\s*[\/,]\s*no/i, '')) ? ['Yes', 'No', 'N.A.'] : ['Yes', 'No'];
};
const toIso = (serial: number) => new Date(Math.round((serial - 25569) * 86400000)).toISOString().slice(0, 10);
const showDate = (iso: string) => iso.split('-').reverse().join('-');
const isDateLabel = (l: string) => /\bdate\b/i.test(l) && !/&|venue|\/|update/i.test(l) && l.length < 60;

type Header = { r: number; cols: { c: number; end: number; label: string; ticks?: { c: number; label: string }[] }[]; last: number };

const sorted = (g: SheetGrid) => [...g.rows.keys()].sort((a, b) => a - b);
const texts = (g: SheetGrid, r: number) => [...(g.rows.get(r) || new Map<number, string>()).entries()].sort((a, b) => a[0] - b[0]);
const spanEnd = (g: SheetGrid, r: number, c: number) => g.merges?.find((m) => m.r1 <= r && r <= m.r2 && m.c1 === c)?.c2 ?? c;
/** Drop-down source lists parked beside the sheet ("Yes", "No" in column P). */
const isHelper = (v: string) => /^\s*(yes|no|n\.?\/?a\.?|0)\s*$/i.test(v);

const looksLikeHeader = (g: SheetGrid, r: number): boolean => {
  let t = texts(g, r);
  while (t.length && isHelper(t[t.length - 1][1])) t = t.slice(0, -1);
  if (t.length < 2) return false;
  if (t.some(([, v]) => isNumber(v) || v.length > 320 || /^\s*(prepared|approved|reviewed) by\s*:/i.test(v))) return false;
  if (t.every(([, v]) => SIGN_RE.test(v)) && t.length < 3) return false;
  const keys = t.filter(([, v]) => KEY_RE.test(v)).length;
  return t.length >= 3 ? keys >= 1 : keys === 2;
};

const readHeader = (g: SheetGrid, r: number): { header: Header; bodyFrom: number } => {
  let t = texts(g, r);
  while (t.length && isHelper(t[t.length - 1][1])) t = t.slice(0, -1);
  // Lists parked far to the right of the sheet are not columns of it
  const gap = t.findIndex(([c], i) => i > 0 && c - spanEnd(g, r, t[i - 1][0]) > 5);
  if (gap > 1 && t.slice(gap).every(([, v]) => v.trim().length <= 14)) t = t.slice(0, gap);
  const cols: Header['cols'] = t.map(([c, v], i) => ({ c, end: Math.min(spanEnd(g, r, c), i + 1 < t.length ? t[i + 1][0] - 1 : Infinity), label: oneLine(v).replace(/[:\s]+$/, '') }));
  // Header cells that span two rows start lower or higher: pick up neighbours of a merged header
  let next = r + 1;
  for (let k = 0; k < 3; k++, next++) {
    const s = texts(g, next).filter(([, v]) => !isHelper(v));
    if (!s.length) {
      if (g.rows.has(next) || k === 0) continue;
      break;
    }
    if (s.every(([, v]) => PLACEHOLDER_RE.test(v))) continue; // the currency line
    if (s.length >= 3 && s.every(([, v], i) => oneLine(v) === String(i + 1) || oneLine(v) === String.fromCharCode(65 + i))) continue; // 1 | 2 | 3 ...
    const under = s.map(([c, v]) => ({ c, v: oneLine(v), parent: cols.find((x) => c >= x.c && c <= x.end) }));
    const last = cols[cols.length - 1];
    // Headings one line lower than the rest ("Balance Sheet | Profit & Loss" beside "Particulars")
    if (s.length >= 2 && s.every(([c, v]) => v.length <= 60 && !isNumber(v) && c > cols[0].c && c < last.c && !isHelper(v)) && under.every((u) => !u.parent || u.parent.end > u.parent.c + 3) && last.c - cols[1]?.c > 8) {
      for (const u of under) if (u.parent) u.parent.end = Math.min(u.parent.end, s[0][0] - 1);
      for (const u of under) cols.push({ c: u.c, end: spanEnd(g, next, u.c), label: u.v });
      cols.sort((a, b) => a.c - b.c);
      continue;
    }
    const sub =
      s.length >= 2 &&
      under.some((u) => u.parent && u.parent !== cols[0]) &&
      !under.some((u) => u.parent === cols[0]) &&
      under.every((u) => u.v.length <= 40 && !isNumber(u.v)) &&
      under.every((u) => (u.parent ? u.parent.end > u.parent.c : u.c > cols[0].c)) &&
      under.some((u) => u.parent && u.parent.end > u.parent.c);
    // A line under the headings that explains them ("(1)-(2)"): part of the heading
    if (!sub && s.length >= 4 && s[0][0] > cols[0].c && s.every(([, v]) => !isNumber(v)) && g.merges?.some((m) => m.r1 === r && m.r2 >= next && m.c1 === cols[0].c)) {
      for (const u of under) {
        const at = [...cols].reverse().find((x) => x.c <= u.c)!;
        at.label = `${at.label} – ${u.v}`.slice(0, 120);
      }
      continue;
    }
    if (!sub) break;
    if (under.every((u) => u.v.length <= 2)) {
      for (const u of under) if (u.parent) (u.parent.ticks ||= []).push({ c: u.c, label: u.v });
      continue;
    }
    for (const p of cols.filter((x) => under.some((u) => u.parent === x))) {
      const kids = under.filter((u) => u.parent === p);
      const base = p.label;
      const at = cols.indexOf(p);
      cols.splice(at, 1, ...kids.map((u, i) => ({ c: u.c, end: i + 1 < kids.length ? kids[i + 1].c - 1 : p.end, label: `${base} – ${u.v}` })));
    }
  }
  // A band of merged headings above ("Name of the ratio" over six companies)
  const band = texts(g, r - 1).filter(([c, v]) => !isNumber(v) && spanEnd(g, r - 1, c) > c && spanEnd(g, r - 1, c) - c < cols.length - 1);
  if (band.length >= 2) for (const c of cols) {
    const over = band.find(([b]) => c.c >= b && c.c <= spanEnd(g, r - 1, b));
    if (over) c.label = `${oneLine(over[1])} – ${c.label}`;
  }
  // Two columns with the same heading (Debit / Debit) stay apart
  const seen = new Map<string, number>();
  for (const c of cols) {
    const n = (seen.get(c.label) || 0) + 1;
    seen.set(c.label, n);
    if (n > 1) c.label = `${c.label} (${n})`;
  }
  return { header: { r, cols, last: Math.max(...cols.map((c) => Math.max(c.end === Infinity ? c.c : c.end, ...(c.ticks || []).map((x) => x.c)))) }, bodyFrom: next };
};

const SERIAL_LABEL = /^\s*(s(r|l)?\.?\s*(no|number)?\.?|sl\.?|no\.?|number|#|reference|ref\.?|clause no\.?|as|item no\.?|[a-z]\))\s*$/i;
const shortSerial = (v: string) => /^[\s(]*([\divxlc]{1,6}|[a-z])[\s).]*$/i.test(v);

/** A calculation inside one entry as "{c4}-{c5}", or null when it reaches outside the entry. */
const rowFormula = (f: string, r: number, keyAt: (c: number) => string | null): string | null => {
  let x = f.replace(/^=/, '').replace(/\s+/g, '');
  const inner = x.match(/^IF(?:ERROR)?\((.*)\)$/i);
  if (inner) {
    const parts: string[] = [];
    let depth = 0;
    let cur = '';
    for (const ch of inner[1]) {
      if (ch === '(') depth++;
      if (ch === ')') depth--;
      if (ch === ',' && depth === 0) {
        parts.push(cur);
        cur = '';
      } else cur += ch;
    }
    parts.push(cur);
    const useful = (/^IFERROR/i.test(x) ? parts.slice(0, 1) : parts.slice(1)).filter((p) => /[A-Z]\$?\d/i.test(p));
    if (useful.length !== 1) return null;
    x = useful[0];
  }
  x = x.replace(/^ROUND\(\(?(.*?)\)?,\d\)$/i, '$1').replace(/^\+/, '');
  let bad = false;
  const col = (s: string) => [...s].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  x = x.replace(/SUM\(\$?([A-Z]+)\$?(\d+):\$?([A-Z]+)\$?(\d+)\)/gi, (_m, a, r1, b, r2) => {
    if (Number(r1) !== r || Number(r2) !== r) bad = true;
    const ks: string[] = [];
    for (let c = col(a); c <= col(b); c++) {
      const k = keyAt(c);
      if (k && !ks.includes(`{${k}}`)) ks.push(`{${k}}`);
    }
    return `(${ks.join('+') || '0'})`;
  });
  x = x.replace(/\{[^}]*\}|\$?\b([A-Z]{1,3})\$?(\d+)\b/g, (m, c, n) => {
    if (!c) return m;
    const k = keyAt(col(c));
    if (!k || Number(n) !== r) bad = true;
    return `{${k}}`;
  });
  if (bad || !x.includes('{')) return null;
  const bare = x.replace(/\{\w+\}/g, '1').replace(/ABS\(/gi, '(');
  return /^[\d.+\-*/()%]+$/.test(bare) && /[+\-*/]/.test(bare) ? x.replace(/abs\(/gi, 'ABS(') : null;
};

type Built = { def: TableDef; next: number; form?: boolean };

const buildRegister = (g: SheetGrid, headerRow: number, title: string, hint?: TableDef): Built => {
  const { header, bodyFrom } = readHeader(g, headerRow);
  const all = sorted(g).filter((r) => r >= bodyFrom);
  const first = header.cols[0].c;
  const intro: string[] = [];

  // Text to the left of the first heading belongs to an unnamed first column
  const leftText = all.filter((r) => texts(g, r).some(([c, v]) => c < first && !isNumber(v) && !SIGN_RE.test(v))).length;
  if (first > 0 && leftText >= 2 && leftText >= all.length * 0.25) {
    header.cols.unshift({ c: Math.min(...all.flatMap((r) => texts(g, r).map(([c]) => c))), end: first - 1, label: 'Particulars' });
  }
  const spec = header.cols;
  const colOf = (c: number) => {
    let hit: (typeof spec)[number] | null = null;
    for (const x of spec) if (x.c <= c) hit = x;
    return hit || spec[0];
  };
  const keyOf = (x: { c: number }) => `c${x.c}`;

  type Raw = { r: number; vals: Map<string, string>; formula: Set<string>; section: string };
  const raws: Raw[] = [];
  let section = '';
  let end = Infinity;
  let form = false;
  const headerText = spec.map((c) => c.label).join('|');
  const sums = new Set<string>();
  const boldRows = all.filter((r) => texts(g, r).some(([c]) => g.bold?.has(`${r},${c}`))).length;
  const boldMeans = boldRows > 0 && boldRows < all.length * 0.5;

  for (const r of all) {
    if (r !== headerRow && looksLikeHeader(g, r)) {
      const other = readHeader(g, r).header.cols.map((c) => c.label).join('|');
      const own = texts(g, r);
      const strong = own.length >= 3 && own.every(([c]) => g.bold?.has(`${r},${c}`));
      if (other === headerText) continue;
      if (strong || /^\s*(s(r|l)?\.?\s*no|month|particulars|account)/i.test(own[0][1])) {
        end = r;
        break;
      }
    }
    const vals = new Map<string, string>();
    const formula = new Set<string>();
    let any = false;
    for (const [c, v0] of texts(g, r)) {
      if (c > header.last + 1 || (c > header.last && isHelper(v0))) continue;
      const at = `${r},${c}`;
      let v = clean(v0);
      const x = colOf(c);
      const k = keyOf(x);
      if (g.formulas?.has(at)) {
        formula.add(k);
        if (isNumber(v) || isError(v)) continue; // worked out again in the app
      }
      if (isError(v) || PLACEHOLDER_RE.test(v) || (v === '0' && !hint)) continue;
      if (g.dates?.has(at) && isNumber(v)) v = toIso(Number(v));
      const tick = x.ticks?.find((q) => q.c === c);
      if (tick) v = /^[a✓✔xy1ü]\s*$|^yes$/i.test(v) ? tick.label : `${tick.label}: ${v}`;
      vals.set(k, vals.has(k) ? `${vals.get(k)}${tick ? ', ' : shortSerial(vals.get(k)!) ? ' ' : '\n'}${v}` : v);
      any = true;
    }
    if (!any) continue;
    const cells = [...vals.entries()];
    if (cells.every(([, v]) => SIGN_RE.test(v))) continue;
    const words = cells.filter(([, v]) => !shortSerial(v));
    // Numbered questions under the table (their own numbering, one long text each) are a form
    const typed = raws.map((w) => Math.max(0, ...[...w.vals.values()].map((v) => v.length)));
    if (words.length === 1 && raws.length >= 3 && cells.length === 2 && /^\(?1[).]?$/.test(cells[0][1]) && words[0][1].length > 60 && typed.reduce((a, b) => a + b, 0) / typed.length < 40) {
      end = r;
      form = true;
      break;
    }
    if (!words.length) continue; // a line with only its number: an empty entry
    const lone = words.length === 1 ? oneLine(words[0][1]) : '';
    if (words.length === 1 && TOTAL_RE.test(lone)) {
      formula.forEach((k) => sums.add(k));
      continue;
    }
    if (lone && !formula.size) {
      if (NOTE_RE.test(lone)) {
        if (lone.length > 12) intro.push(lone);
        continue;
      }
      const bold = texts(g, r).some(([c]) => g.bold?.has(`${r},${c}`));
      const caps = lone.length > 3 && lone === lone.toUpperCase() && /[A-Z]/.test(lone);
      if (lone.length <= 140 && !/\?\s*$/.test(lone) && ((boldMeans && bold) || caps || (/:\s*-?$/.test(lone) && lone.length < 80))) {
        section = lone.replace(/[:\-\s]+$/, '');
        continue;
      }
    }
    raws.push({ r, vals, formula, section });
  }

  // Cells merged down several lines ("Share Capital" beside eight tests) apply to each line
  for (const m of g.merges || []) {
    if (m.r2 <= m.r1 || m.r1 < bodyFrom) continue;
    const k = keyOf(colOf(m.c1));
    const v = g.rows.get(m.r1)?.get(m.c1);
    if (v && m.c1 <= header.last) for (const raw of raws) if (raw.r > m.r1 && raw.r <= m.r2 && !raw.vals.has(k)) raw.vals.set(k, clean(v));
  }

  const n = raws.length;
  const stat = spec.map((x) => {
    const k = keyOf(x);
    const vs = raws.map((w) => (w.vals.get(k) || '').trim()).filter(Boolean);
    return { x, k, fill: n ? vs.length / n : 0, len: vs.reduce((a, v) => a + v.length, 0), vs, words: vs.filter((v) => !isNumber(v) && !shortSerial(v)).length };
  });
  const serial = SERIAL_LABEL.test(spec[0].label) ? stat[0] : null;
  const candidates = stat.filter((s) => s !== serial && !s.x.ticks && s.fill >= 0.4 && s.vs.length >= 2 && s.words >= s.vs.length * 0.6 && !choicesOf(s.x.label));
  const main = candidates.sort((a, b) => b.len - a.len)[0] || null;
  const hinted = (k: string) => hint?.columns.find((c) => c.key === k);

  const columns: TableColumn[] = stat.map((s): TableColumn => {
    const known = hinted(s.k);
    if (known) return known;
    const label = s.x.label;
    const at = spec.indexOf(s.x);
    const base = { key: s.k, ref: label, label };
    if (s === serial && (main || s.vs.length)) return { ...base, kind: 'text', role: 'serial' };
    if (main && s === main) return { ...base, kind: 'text', role: 'main' };
    if (main && ((at < spec.indexOf(main.x) && s.words > 0) || (s.x.ticks && s.vs.length > 0))) return { ...base, kind: 'text', role: 'label' };
    const inCol = (l: { c1: number; c2: number; r1: number; r2: number }) => l.c1 <= s.x.c && l.c2 >= s.x.c && l.r2 >= bodyFrom && l.r1 < end;
    const choices = choicesOf(label) || g.lists?.find(inCol)?.choices || null;
    if (choices && s.vs.every((v) => choices.some((c) => c.toLowerCase() === v.toLowerCase()) || v.length < 40)) return { ...base, kind: 'choice', choices, comment: 'Comments' };
    // Calculated columns stay calculated
    const fs: string[] = [];
    for (let r = bodyFrom; r < Math.min(end, bodyFrom + 400); r++) {
      const f = g.formulas?.get(`${r},${s.x.c}`);
      if (f) {
        const calc = rowFormula(f, r, (c) => (c >= spec[0].c && c <= header.last ? keyOf(colOf(c)) : null));
        if (calc && !calc.includes(`{${s.k}}`)) fs.push(calc);
      }
    }
    const calc = [...new Set(fs)].sort((a, b) => fs.filter((f) => f === b).length - fs.filter((f) => f === a).length)[0];
    const pct = /%|percent/i.test(label);
    if (calc && fs.length >= 2 && s.vs.length === 0) return { ...base, kind: 'text', num: true, calc, ...(pct ? { pct: true } : {}), ...(sums.has(s.k) && !pct ? { sum: true } : {}) };
    if (isDateLabel(label) && s.vs.every((v) => /^\d{4}-\d\d-\d\d$/.test(v))) return { ...base, kind: 'date' };
    const amount = /amount|balance|value\b|total|as (at|on)\b|\btax\b(?! nature)|paid$|contribution|closing|year ended/i.test(label) && !/date|period|whether/i.test(label);
    const num = (s.vs.length > 0 && s.vs.every(isNumber)) || (amount && s.vs.length === 0);
    return { ...base, kind: 'text', ...(num ? { num: true } : {}), ...(num && !pct && sums.has(s.k) ? { sum: true } : {}) };
  });
  const byKey = new Map(columns.map((c) => [c.key, c]));

  const rows: TableRowSeed[] = [];
  for (const w of raws) {
    const cells: TableRowSeed = {};
    const own: Record<string, any> = {};
    for (const [k, v0] of w.vals) {
      const col = byKey.get(k);
      if (!col || col.calc) continue;
      let cell: any;
      if (col.kind === 'choice') {
        const hit = col.choices!.find((c) => c.toLowerCase().replace(/[^a-z]/g, '') === v0.toLowerCase().replace(/[^a-z]/g, ''));
        cell = hit ? { a: hit } : { t: v0 };
      } else cell = { t: col.kind === 'date' ? v0 : /^\d{4}-\d\d-\d\d$/.test(v0) ? showDate(v0) : v0.slice(0, 5000) };
      cells[k] = cell;
      if (!col.role) own[k] = cell;
    }
    if (!Object.keys(cells).length) continue;
    if (w.section) cells._s = w.section;
    cells._p = 1;
    if (Object.keys(own).length) cells._d = own;
    rows.push(cells);
  }
  return { def: { name: title, intro, columns, rows }, next: end, form };
};

/** Numbered points without a header row: one field per point. */
const buildForm = (g: SheetGrid, from: number, to: number, title: string): TableDef => {
  const rs = sorted(g).filter((r) => r >= from && r < to);
  const columns: TableColumn[] = [];
  const entry: TableRowSeed = {};
  const intro: string[] = [];
  let group = '';
  let last: TableColumn | null = null;
  const boldRows = rs.filter((r) => texts(g, r).some(([c]) => g.bold?.has(`${r},${c}`))).length;
  const boldMeans = boldRows > 0 && boldRows < rs.length * 0.5;
  const maxText = 60;
  for (const r of rs) {
    let t = texts(g, r);
    while (t.length && t[t.length - 1][0] > 8 && isHelper(t[t.length - 1][1])) t = t.slice(0, -1);
    const list = g.lists?.find((l) => l.r1 <= r && l.r2 >= r)?.choices;
    const setKind = (c: TableColumn, choices: string[]) => {
      c.kind = 'choice';
      c.choices = choices;
      c.comment = 'Comments';
    };
    if (!t.length) continue;
    const joined = oneLine(t.map(([, v]) => v).join(' '));
    if (FILL_RE.test(joined)) {
      if (last && last.kind === 'text' && (/yes/i.test(joined) || list)) setKind(last, list || ['Yes', 'No']);
      continue;
    }
    if (t.every(([, v]) => SIGN_RE.test(v)) || (r <= 6 && /name of (the )?client|period\s*\/|year ended|^statutory audit|\(version/i.test(joined) && joined.length < 90)) continue;
    const serial = t.length > 1 && shortSerial(t[0][1]) ? oneLine(t[0][1]).replace(/[).\s]+$/, '').replace(/^\(/, '') : '';
    const rest = (serial ? t.slice(1) : t).filter(([, v]) => !isError(v) && !PLACEHOLDER_RE.test(v));
    if (!rest.length || /^\W*\w{0,2}\W*$/.test(oneLine(rest[0][1]))) continue;
    const [lc, ltext] = rest[0];
    const text = oneLine(ltext);
    const values = rest.slice(1).filter(([c]) => !g.formulas?.has(`${r},${c}`));
    if (/^please go through the instruction/i.test(text)) continue;
    if (NOTE_RE.test(text) || (!serial && !list && text.length > 220)) {
      if (text.length > 12) intro.push(text);
      continue;
    }
    const caps = text.length > 3 && text === text.toUpperCase() && /[A-Z]/.test(text);
    if (!serial && !list && !values.length && text.length <= 140 && !/\?$/.test(text) && (caps || (boldMeans && g.bold?.has(`${r},${lc}`)))) {
      group = text.replace(/[:\s]+$/, '');
      last = null;
      continue;
    }
    const cut = text.length > 170 ? text.match(/^(.{40,170}?[?.:])\s+(.*)$/) : null;
    const label = (cut ? cut[1] : text).replace(/[:\s]+$/, '');
    const col: TableColumn = { key: `r${r}`, ref: serial || label.slice(0, maxText), label, ...(cut ? { help: cut[2] } : {}), ...(group ? { group } : {}), kind: 'text' };
    if (list || /\(?\s*yes\s*\/\s*no/i.test(text)) setKind(col, list || choicesOf(text) || ['Yes', 'No']);
    else if (/^date\b/i.test(label) && label.length < 40) col.kind = 'date';
    else if (rest.slice(1).some(([c]) => g.formulas?.has(`${r},${c}`)) || (values.length === 1 && isNumber(values[0][1]))) col.num = true;
    columns.push(col);
    last = col;
    const v = values.map(([, x]) => clean(x)).filter((x) => x !== '0').join('\n');
    if (v) {
      const hit = col.choices?.find((c) => c.toLowerCase() === v.split('\n')[0].toLowerCase());
      const more = hit ? v.split('\n').slice(1).join('\n') : v;
      entry[col.key] = { ...(hit ? { a: hit } : {}), ...(more ? { t: more } : {}) };
    }
  }
  return { name: title, intro, columns, rows: Object.keys(entry).length ? [{ ...entry, _p: 1, _d: { ...entry } }] : [] };
};

/** Answers already typed beside the points of a questionnaire (a saved copy of the workbook). */
const questionnaireEntry = (g: SheetGrid, def: TableDef): TableRowSeed[] => {
  const entry: TableRowSeed = {};
  const head = sorted(g).find((r) => texts(g, r).some(([, v]) => /^\s*particulars\s*$/i.test(v)));
  const pCol = head === undefined ? 2 : texts(g, head).find(([, v]) => /^\s*particulars\s*$/i.test(v))![0];
  for (const c of def.columns) {
    const r = Number(c.key.match(/^r(\d+)/)?.[1]);
    if (!r) continue;
    const vs = texts(g, r)
      .filter(([k, v]) => k > pCol && k <= pCol + 4 && !g.formulas?.has(`${r},${k}`) && !PLACEHOLDER_RE.test(v) && !SIGN_RE.test(v))
      .map(([k, v]) => (g.dates?.has(`${r},${k}`) && isNumber(v) ? toIso(Number(v)) : clean(v)));
    if (!vs.length) continue;
    const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '');
    const hit = c.choices?.find((x) => norm(x) === norm(vs[0]));
    const t = (hit ? vs.slice(1) : vs).join('\n');
    if (c.kind === 'date' && !/^\d{4}-/.test(t)) continue;
    entry[c.key] = { ...(hit ? { a: hit } : {}), ...(t ? { t } : {}) };
  }
  return Object.keys(entry).length ? [entry] : [];
};

const particularsFits = (g: SheetGrid, def: TableDef): boolean => {
  if (!def.columns.some((c) => !/^(name|date|designation)$/i.test(c.label))) return false;
  for (const r of sorted(g)) {
    const t = texts(g, r);
    const p = t.find(([, v]) => /^\s*particulars\s*$/i.test(v));
    if (!p) continue;
    const ans = t.filter(([c, v]) => c > p[0] && !isHelper(v));
    // Amount columns under a merged heading ("Gross block": opening, additions, closing ...)
    if ([1, 2, 3].some((k) => texts(g, r + k).filter(([c, v]) => c > p[0] && !isHelper(v)).length > 2)) return false;
    if (ans.length > 2 || (ans.length === 2 && !ans.some(([, v]) => choicesOf(v)))) return false;
  }
  // Every printed line must have found a place
  const words = sorted(g).filter((r) => texts(g, r).some(([, v]) => v.length > 25)).length;
  return def.columns.length + def.intro.length >= words * 0.5;
};

export const sheetToTables = (g: SheetGrid, hints?: TableDef[]): TableDef[] => {
  const classic = sheetToTable(g);
  if (particularsFits(g, classic)) return [{ ...classic, rows: hints ? questionnaireEntry(g, classic) : [] }];
  const rs = sorted(g);
  const all = rs.flatMap((r) => texts(g, r));
  const fillable =
    (g.lists?.length || 0) > 0 || (g.formulas?.size || 0) > 1 || all.some(([, v]) => FILL_RE.test(v)) || all.filter(([, v]) => PLACEHOLDER_RE.test(v)).length > 1;
  const guide = (): TableDef => ({ name: g.name, intro: rs.map((r) => oneLine(texts(g, r).filter(([, v]) => !isHelper(v)).map(([, v]) => oneLine(v)).join(' '))).filter((l) => l && !/^\(?version \d\)?$/i.test(l)), columns: [] });
  if (GUIDE_NAME.test(g.name)) return [guide()];

  const heads = rs.filter((r) => looksLikeHeader(g, r));
  if (!heads.length) {
    const form = fillable ? buildForm(g, 0, Infinity, g.name) : null;
    return [form && form.columns.length >= 2 ? form : guide()];
  }
  const out: TableDef[] = [];
  let at = heads[0];
  const before = rs.filter((r) => r < at);
  const lead = before
    .map((r) => ({ r, line: oneLine(texts(g, r).filter(([, v]) => !isHelper(v)).map(([, v]) => v).join(' ')) }))
    .filter(({ line }) => line.length > 24 && !/name of (the )?client|period\s*\/|year ended|\(version|^please go through/i.test(line));
  const taken = new Set<string>();
  let asForm = false;
  while (Number.isFinite(at)) {
    let name = g.name.trim();
    if (out.length) {
      const above = rs.filter((r) => r < at && r >= at - 3).map((r) => texts(g, r)).find((t) => t.filter(([, v]) => !isHelper(v)).length === 1 && !NOTE_RE.test(t[0][1]) && !TOTAL_RE.test(t[0][1]));
      name = `${name} – ${above ? oneLine(above[0][1]).slice(0, 50) : `Part ${out.length + 1}`}`;
      while (taken.has(name)) name += ' ';
    }
    taken.add(name);
    const hint = hints?.find((h) => h.name === name);
    if (asForm) {
      const to = heads.find((h) => h > at) ?? Infinity;
      const def = buildForm(g, at, to, name);
      if (def.columns.length) out.push(def);
      at = to;
      asForm = false;
      continue;
    }
    const { def, next, form } = buildRegister(g, at, name, hint);
    out.push(def);
    at = next;
    asForm = !!form;
  }
  out[0].intro = [...lead.map((l) => l.line), ...out[0].intro];
  // A heading that belongs to the following table is not an entry of the one before it
  for (let i = 0; i + 1 < out.length; i++) {
    const tail = out[i + 1].name.split(' – ').pop();
    out[i].rows = (out[i].rows || []).filter((r) => !Object.values(r).some((v: any) => v?.t && oneLine(v.t).slice(0, 50) === tail));
  }
  return out;
};

const visible = (grids: SheetGrid[]) => grids.filter((g) => !g.hidden && g.rows.size > 0);

/** The engagement's saved copy (gzipped sheet JSON of the Excel view) as grids. */
export const savedWorkbookGrids = (gz: Buffer): SheetGrid[] => {
  const sheets = JSON.parse(gunzipSync(gz).toString('utf8'));
  if (!Array.isArray(sheets)) return [];
  return [...sheets]
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .map((s: any): SheetGrid => {
      const g: SheetGrid = { name: String(s.name || 'Sheet'), hidden: !!s.hide, rows: new Map(), bold: new Set(), formulas: new Map(), dates: new Set(), merges: [], lists: [] };
      for (const { r, c, v } of s.celldata || []) {
        if (v === null || v === undefined) continue;
        const cell = typeof v === 'object' ? v : { v };
        const rich = Array.isArray(cell.ct?.s) ? cell.ct.s.map((x: any) => x?.v ?? '').join('') : '';
        const raw = cell.v ?? (rich || cell.m);
        const row = r + 1;
        if (cell.f) g.formulas!.set(`${row},${c}`, String(cell.f).replace(/^=/, ''));
        if (raw === undefined || raw === null || !String(raw).trim()) continue;
        if (cell.bl) g.bold!.add(`${row},${c}`);
        if (cell.ct?.t === 'd') g.dates!.add(`${row},${c}`);
        if (!g.rows.has(row)) g.rows.set(row, new Map());
        g.rows.get(row)!.set(c, String(raw).replace(/\u00a0/g, ' ').replace(/\r\n?/g, '\n'));
      }
      for (const m of Object.values<any>(s.config?.merge || {})) g.merges!.push({ r1: m.r + 1, c1: m.c, r2: m.r + m.rs, c2: m.c + m.cs - 1 });
      return g;
    });
};

const cellName = (r: number, c: number): string => {
  let n = c + 1;
  let s = '';
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s + r;
};
/** What the team typed in a sheet that found no place in its pages. Shown on a page of its own: nothing is dropped. */
const unplaced = (g: SheetGrid, tpl: SheetGrid, pages: TableDef[]): TableRowSeed[] => {
  const flat = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const kept = new Set<string>();
  const long: string[] = [];
  for (const d of pages)
    for (const row of d.rows || [])
      for (const [k, v] of Object.entries<any>(row)) {
        if (k.startsWith('_')) {
          if (typeof v === 'string') kept.add(flat(v));
          continue;
        }
        for (const x of [v?.a, v?.t, ...(v?.x || []), ...String(v?.t || '').split('\n')]) if (x) kept.add(flat(String(x)));
        if (String(v?.t || '').includes('\n')) long.push(flat(v.t));
      }
  const rows: TableRowSeed[] = [];
  for (const [r, m] of g.rows)
    for (const [c, v] of m) {
      const was = tpl.rows.get(r)?.get(c);
      if ((was && flat(was) === flat(v)) || g.formulas?.has(`${r},${c}`) || !flat(v) || /^0+$/.test(flat(v))) continue;
      const date = g.dates?.has(`${r},${c}`) && isNumber(v) ? toIso(Number(v)) : '';
      const id = flat(v);
      if (kept.has(id) || (date && (kept.has(flat(date)) || kept.has(flat(showDate(date))))) || (isNumber(v) && kept.has(flat(String(Number(v)))))) continue;
      if (id.length > 3 && long.some((l) => l.includes(id))) continue;
      const beside = [...m].filter(([k, x]) => k < c && flat(x).length > 2).pop()?.[1];
      rows.push({ where: { t: `${g.name}, ${cellName(r, c)}` }, ...(beside ? { beside: { t: oneLine(beside).slice(0, 300) } } : {}), note: { t: date ? showDate(date) : v.slice(0, 5000) } });
    }
  return rows;
};

/**
 * Every page of a workbook. With a saved copy, the page layout still comes from the library file
 * and the entries from what the team typed, so nothing entered before the change is lost.
 */
export const workbookTables = async (template: Buffer | null, saved?: Buffer | null): Promise<TableDef[]> => {
  const base = template ? visible(await readWorkbookGrids(template)) : [];
  if (!saved) return guidesFirst(base.flatMap((g) => sheetToTables(g)));
  const tpl = new Map(base.map((g) => [g.name, g]));
  const out: TableDef[] = [];
  const left: TableRowSeed[] = [];
  for (const g of visible(savedWorkbookGrids(saved))) {
    const t = tpl.get(g.name);
    if (!t) {
      out.push(...sheetToTables(g, []));
      continue;
    }
    g.lists = t.lists; // drop-downs are not part of the saved copy
    if (!g.bold?.size) g.bold = t.bold;
    const defs = sheetToTables(t);
    const mine = sheetToTables(g, defs);
    const same = defs.length === mine.length && defs.every((d, i) => d.columns.map((c) => c.key).join() === mine[i].columns.map((c) => c.key).join());
    const pages = same ? defs.map((d, i) => ({ ...d, rows: mine[i].rows })) : mine;
    out.push(...pages);
    left.push(...unplaced(g, t, pages));
  }
  if (left.length) {
    out.push({
      name: 'Other notes',
      intro: ['Text the team had typed in the Excel file outside its columns.'],
      columns: [
        { key: 'where', ref: 'Where it was', label: 'Where it was', kind: 'text', role: 'label', fixed: true },
        { key: 'beside', ref: 'Beside', label: 'Beside', kind: 'text', role: 'main', fixed: true },
        { key: 'note', ref: 'Note', label: 'Note', kind: 'text' },
      ],
      rows: left,
    });
  }
  return guidesFirst(out);
};

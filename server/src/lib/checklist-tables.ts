import JSZip from 'jszip';

/**
 * Excel checklist -> tables (client feedback, 16 Dec 2026).
 *
 * The library workbooks are questionnaires: each sheet lists numbered points (1, 2, 3(a), ...) down
 * the rows, grouped under lettered sections ("A. BACKGROUND INFORMATION"), with answer columns such
 * as "Yes/No/NA" and "Comments". In table form every numbered point becomes a COLUMN, and every
 * entry the team fills in (one review, one team member's declaration, ...) is a ROW.
 *
 * The column list is read from the library file at conversion time (the library content itself is
 * never stored in the code repository).
 */

export type TableColumn = {
  key: string; // stable id inside the table (the sheet row it came from)
  ref: string; // "3(a)", "2 – Address"
  label: string; // first line of the point
  help?: string; // the rest of the text (guidance in brackets etc.)
  group?: string; // section, e.g. "A. Background information"
  subgroup?: string; // heading inside the section, e.g. "Independence"
  lead?: string; // text of the numbered point this sub-point belongs to
  kind: 'choice' | 'text' | 'date';
  choices?: string[]; // for 'choice': e.g. Yes / No / N.A.
  comment?: string; // label of the comment box next to a choice
};
export type TableDef = { name: string; intro: string[]; columns: TableColumn[] };

// ---------------------------------------------------------------------------------------------
// Minimal .xlsx reader: sheet name -> { rowNumber -> { columnIndex -> text } }
// ---------------------------------------------------------------------------------------------
const decodeXml = (s: string) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_m, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&');
const textOfSi = (si: string) => Array.from(si.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)).map((m) => decodeXml(m[1])).join('');
const colIndex = (letters: string) => {
  let n = 0;
  for (let i = 0; i < letters.length; i++) n = n * 26 + (letters.charCodeAt(i) - 64);
  return n - 1;
};

export type SheetGrid = { name: string; hidden: boolean; rows: Map<number, Map<number, string>> };

export const readWorkbookGrids = async (buf: Buffer | ArrayBuffer): Promise<SheetGrid[]> => {
  const zip = await JSZip.loadAsync(buf);
  const shared: string[] = [];
  const ss = await zip.file('xl/sharedStrings.xml')?.async('string');
  if (ss) for (const m of ss.matchAll(/<si>([\s\S]*?)<\/si>/g)) shared.push(textOfSi(m[1]));
  const wb = (await zip.file('xl/workbook.xml')?.async('string')) || '';
  const rels = (await zip.file('xl/_rels/workbook.xml.rels')?.async('string')) || '';
  const target = (rid: string) => {
    const m =
      rels.match(new RegExp(`<Relationship\\b[^>]*Id="${rid}"[^>]*Target="([^"]+)"`)) ||
      rels.match(new RegExp(`<Relationship\\b[^>]*Target="([^"]+)"[^>]*Id="${rid}"`));
    if (!m) return null;
    return m[1].startsWith('/') ? m[1].slice(1) : `xl/${m[1].replace(/^\.\//, '')}`;
  };
  const out: SheetGrid[] = [];
  for (const sm of wb.matchAll(/<sheet\b([^>]*)\/?>/g)) {
    const attrs = sm[1];
    const name = decodeXml(attrs.match(/\bname="([^"]*)"/)?.[1] || `Sheet${out.length + 1}`);
    const rid = attrs.match(/\br:id="([^"]+)"/)?.[1];
    const hidden = /\bstate="(hidden|veryHidden)"/.test(attrs);
    const path = rid ? target(rid) : null;
    const xml = path ? await zip.file(path)?.async('string') : null;
    const rows = new Map<number, Map<number, string>>();
    if (xml) {
      for (const cm of xml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const a = cm[1];
        const ref = a.match(/\br="([A-Z]+)(\d+)"/);
        if (!ref) continue;
        const t = a.match(/\bt="([^"]+)"/)?.[1];
        const inner = cm[2] || '';
        let v = '';
        if (t === 's') v = shared[Number(inner.match(/<v>([\s\S]*?)<\/v>/)?.[1])] ?? '';
        else if (t === 'inlineStr') v = textOfSi(inner);
        else v = decodeXml(inner.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? '');
        v = v.replace(/ /g, ' ').replace(/\r\n?/g, '\n');
        if (!v.trim()) continue;
        const r = Number(ref[2]);
        if (!rows.has(r)) rows.set(r, new Map());
        rows.get(r)!.set(colIndex(ref[1]), v);
      }
    }
    out.push({ name, hidden, rows });
  }
  return out;
};

// ---------------------------------------------------------------------------------------------
// Questionnaire sheet -> table definition
// ---------------------------------------------------------------------------------------------
const clean = (s: string) => s.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
const oneLine = (s: string) => clean(s).replace(/\s*\n\s*/g, ' ');
const isRoman = (s: string) => /^(i|ii|iii|iv|v|vi|vii|viii|ix|x)$/i.test(s.trim());
const subLetter = (s?: string) => {
  const m = (s || '').trim().match(/^([a-z])\s*\)/i);
  return m ? m[1].toLowerCase() : null;
};
/** "Description of business\n[guidance]" -> label "Description of business", help "[guidance]". */
const splitText = (text: string) => {
  const t = clean(text);
  const lines = t.split('\n').map((l) => l.trim()).filter(Boolean);
  let label = lines[0] || '';
  let rest = lines.slice(1);
  // Very long single paragraphs: keep the first sentence as the label
  if (label.length > 160) {
    const m = label.match(/^(.{40,160}?[?.:])\s+(.*)$/);
    if (m) {
      label = m[1];
      rest = [m[2], ...rest];
    }
  }
  return { label: label.replace(/[:\s]+$/, ''), help: rest.join('\n') || undefined };
};
const titleCase = (s: string) => {
  const t = oneLine(s);
  // "A. BACKGROUND INFORMATION" -> "A. Background information" (keep short words like EQCR)
  if (t !== t.toUpperCase()) return t;
  return t.toLowerCase().replace(/^([a-h])\.\s*/, (m) => m.toUpperCase()).replace(/^(.{0,4}?)([a-z])/, (_m, p, c) => p + c.toUpperCase());
};
const parseChoices = (header: string): string[] | null => {
  const t = oneLine(header);
  if (!/yes/i.test(t) || !/no/i.test(t)) return null;
  const parts = t
    .split('/')
    .map((p) => p.trim().replace(/\.$/, ''))
    .filter(Boolean)
    .map((p) => (/^n\.?\s*a\.?$/i.test(p) ? 'N.A.' : /^yes$/i.test(p) ? 'Yes' : /^no$/i.test(p) ? 'No' : p));
  return parts.length >= 2 ? Array.from(new Set(parts)) : null;
};
const SECTION_RE = /^\s*([A-H])\s*\.\s*\S/;
const NOTE_RE = /^\s*(note\b|q\s*\d+\s*to\s*q\s*\d+)/i;

export const sheetToTable = (grid: SheetGrid): TableDef => {
  const rowNums = [...grid.rows.keys()].sort((a, b) => a - b);
  const cells = (r: number) => grid.rows.get(r) || new Map<number, string>();
  const texts = (r: number) => [...cells(r).entries()].sort((a, b) => a[0] - b[0]);
  const has = (r: number) => grid.rows.has(r);

  // Header rows: a cell reading "Particulars"
  const headerAt = new Map<number, { pCol: number; answers: { col: number; label: string }[] }>();
  for (const r of rowNums) {
    const t = texts(r);
    const p = t.find(([, v]) => /^\s*particulars\s*$/i.test(v));
    if (p) headerAt.set(r, { pCol: p[0], answers: t.filter(([c]) => c > p[0]).map(([col, label]) => ({ col, label: oneLine(label) })) });
  }
  const firstHeader = headerAt.size ? Math.min(...headerAt.keys()) : Infinity;
  const pColOf = headerAt.size ? headerAt.get(firstHeader)!.pCol : 2;

  const intro: string[] = [];
  const columns: TableColumn[] = [];
  const usedKeys = new Set<string>();
  const push = (c: TableColumn) => {
    if (usedKeys.has(c.key)) return;
    usedKeys.add(c.key);
    columns.push(c);
  };

  // 1. Before the first table: numbered instructions go to the guidance; short labels in the
  //    particulars column (e.g. "Name", "Designation") are filled per entry, so they become columns.
  let num = '';
  for (const r of rowNums) {
    if (r >= firstHeader) break;
    const t = texts(r);
    const first = t[0];
    if (!first) continue;
    const label = t.find(([c]) => c === pColOf)?.[1];
    if (first[0] === 0 && /^\d+$/.test(first[1].trim())) num = first[1].trim();
    if (label && first[0] === pColOf && oneLine(label).length <= 40 && !NOTE_RE.test(label) && !/^\[|^\(|version/i.test(label) && t.length === 1) {
      push({ key: `r${r}`, ref: oneLine(label).replace(/[:\s]+$/, ''), label: oneLine(label).replace(/[:\s]+$/, ''), kind: 'text' });
      continue;
    }
    const numbered = first[0] === 0 && /^\d+$/.test(first[1].trim());
    // Letter markers ("a)", "A:\nB:") and labels like "Note:" carry no guidance of their own
    const body = t
      .filter(([c, v]) => c >= 1 || (!numbered && !/^\s*note\s*:?\s*$/i.test(v)))
      .map(([, v]) => oneLine(v))
      .filter((v) => !/^([a-h]\s*[):]\s*)+$/i.test(v) && !/^\s*note\s*:?\s*$/i.test(v));
    const line = body.join(' ').trim();
    if (line && (numbered || line.length > 40 || headerAt.size === 0)) intro.push((numbered ? `${first[1].trim()}. ` : '') + line);
  }
  if (!headerAt.size) {
    // A sheet with no table (e.g. "Instruction"): guidance only
    return { name: grid.name, intro: intro.length ? intro : rowNums.map((r) => texts(r).map(([, v]) => oneLine(v)).join(' ')).filter(Boolean), columns: [] };
  }

  // 2. Tables: from each header row until the next section / header
  let group = '';
  let subgroup = '';
  let header: { pCol: number; answers: { col: number; label: string }[] } | null = null;
  let lead: { ref: string; text: string } | null = null;
  let lastKind: 'question' | 'lead' | 'field' | 'other' = 'other';
  let fieldN = 0;
  let signRole = '';

  const answerSpec = () => {
    const ans = header?.answers || [];
    const choiceCol = ans.find((a) => parseChoices(a.label));
    if (choiceCol) {
      const comment = ans.find((a) => a !== choiceCol);
      return { kind: 'choice' as const, choices: parseChoices(choiceCol.label)!, comment: comment ? comment.label.replace(/\s*\(.*$/, '') : 'Comments' };
    }
    return { kind: 'text' as const, comment: undefined, choices: undefined };
  };

  for (let i = 0; i < rowNums.length; i++) {
    const r = rowNums[i];
    if (r < firstHeader) {
      const t = texts(r);
      // A section title above the first header (e.g. "A. BACKGROUND INFORMATION")
      if (t.length === 1 && SECTION_RE.test(t[0][1]) && oneLine(t[0][1]).length < 90) group = titleCase(t[0][1]);
      continue;
    }
    const t = texts(r);
    if (headerAt.has(r)) {
      header = headerAt.get(r)!;
      lastKind = 'other';
      subgroup = '';
      lead = null;
      continue;
    }
    const only = t.length === 1 ? oneLine(t[0][1]) : '';
    if (only && /^section\s+[ivx]+$/i.test(only)) continue;
    if (only && SECTION_RE.test(only) && only.length < 90) {
      group = titleCase(only);
      header = null;
      subgroup = '';
      lead = null;
      lastKind = 'other';
      continue;
    }
    const pText = header ? t.find(([c]) => c === header!.pCol)?.[1] : undefined;
    const a = cells(r).get(0)?.trim() || '';
    const b = cells(r).get(1)?.trim() || '';

    if (!header) {
      // Sign-off block after the last table: "<role>   Date" then "Name:"
      const roleCell = t.find(([, v]) => /partner|approver|manager|prepared|reviewed/i.test(v) && !/^i have|based on/i.test(v.trim()));
      if (roleCell && t.some(([, v]) => /^\s*date\s*$/i.test(v))) {
        signRole = oneLine(roleCell[1]).replace(/\s{2,}.*/, '');
        push({ key: `r${r}d`, ref: `${signRole} – Date`, label: `${signRole}: date of approval`, group, kind: 'date' });
      } else if (t.some(([, v]) => /^\s*name\s*:?\s*$/i.test(v)) && signRole) {
        push({ key: `r${r}n`, ref: `${signRole} – Name`, label: `${signRole}: name`, group, kind: 'text' });
      } else if (t.some(([, v]) => /^\s*date\s*:?\s*$/i.test(v)) && !usedKeys.has('date')) {
        usedKeys.add('date');
        columns.push({ key: 'date', ref: 'Date', label: 'Date', kind: 'date' });
      }
      continue;
    }
    if (!pText) continue;
    const text = clean(pText);
    const prevContiguous = has(r - 1) && ['question', 'lead', 'field'].includes(lastKind);
    const nextNumbered = (() => {
      const n = rowNums[i + 1];
      return n !== undefined && !!cells(n).get(0)?.trim() && !isRoman(cells(n).get(0)!.trim());
    })();
    const nextIsSub = (() => {
      const n = rowNums[i + 1];
      if (n === undefined || n !== r + 1) return false;
      const na = cells(n).get(0)?.trim();
      const nb = cells(n).get(1)?.trim();
      const nt = cells(n).get(header!.pCol) || '';
      return !na && (!!subLetter(nb) || (!nb && !!nt && !NOTE_RE.test(nt) && nt.length <= 160));
    })();
    const spec = answerSpec();

    if (a && isRoman(a)) {
      subgroup = oneLine(text).replace(/[:\s]+$/, '');
      lastKind = 'other';
      continue;
    }
    if (a) {
      num = a.replace(/\.$/, '');
      const letter = subLetter(b);
      if (letter) {
        const { label, help } = splitText(text);
        push({ key: `r${r}`, ref: `${num}(${letter})`, label, help, group, subgroup: subgroup || undefined, ...spec });
        lead = { ref: num, text: '' };
        lastKind = 'question';
      } else if (nextIsSub) {
        lead = { ref: num, text: oneLine(text).replace(/[:\s]+$/, '') };
        fieldN = 0;
        lastKind = 'lead';
      } else {
        const { label, help } = splitText(text);
        push({ key: `r${r}`, ref: num, label, help, group, subgroup: subgroup || undefined, ...spec });
        lead = null;
        lastKind = 'question';
      }
      continue;
    }
    const letter = subLetter(b);
    if (letter && num) {
      const { label, help } = splitText(text);
      push({ key: `r${r}`, ref: `${num}(${letter})`, label, help, group, subgroup: subgroup || undefined, lead: lead?.text || undefined, ...spec });
      lastKind = 'question';
      continue;
    }
    // Unnumbered rows: notes go to the guidance shown above the table
    if (NOTE_RE.test(text) || text.length > 160 || /^["“]/.test(text.trim())) {
      intro.push(`${group ? `${group}: ` : ''}${oneLine(text).replace(/^note\s*:\s*/i, 'Note: ')}`);
      lastKind = 'other';
      continue;
    }
    // Sign-off lines under the table ("Signature:", "Name:", "Date:")
    if (/^\s*(signature|name|date)\s*:?\s*$/i.test(text)) {
      const what = text.trim().replace(/[:\s]+$/, '').toLowerCase();
      if (what === 'date' && !usedKeys.has('date')) {
        usedKeys.add('date');
        columns.push({ key: 'date', ref: 'Date', label: 'Date', kind: 'date' });
      } else if (what === 'name' && !columns.some((c) => /^name$/i.test(c.label))) {
        push({ key: `r${r}`, ref: 'Name', label: 'Name', kind: 'text' });
      }
      lastKind = 'other';
      continue;
    }
    if (prevContiguous && lead && (lastKind === 'lead' || lastKind === 'field')) {
      fieldN++;
      const label = oneLine(text).replace(/^[-–•]\s*/, '').replace(/[:\s]+$/, '');
      push({ key: `r${r}`, ref: `${lead.ref}.${fieldN}`, label, lead: lead.text, group, subgroup: subgroup || undefined, ...spec });
      lastKind = 'field';
      continue;
    }
    if (nextNumbered || !prevContiguous) {
      subgroup = oneLine(text).replace(/[:\s]+$/, '');
      lastKind = 'other';
      continue;
    }
    // A loose line inside a numbered block: its own column
    const { label, help } = splitText(text);
    push({ key: `r${r}`, ref: num ? `${num} – ${label.slice(0, 30)}` : label.slice(0, 30), label, help, group, subgroup: subgroup || undefined, ...spec });
    lastKind = 'question';
  }
  return { name: grid.name, intro, columns };
};

/** Every visible sheet of a workbook as a table definition (in sheet order). */
export const workbookToTables = async (buf: Buffer | ArrayBuffer): Promise<TableDef[]> => {
  const grids = await readWorkbookGrids(buf);
  return grids.filter((g) => !g.hidden && g.rows.size > 0).map(sheetToTable);
};

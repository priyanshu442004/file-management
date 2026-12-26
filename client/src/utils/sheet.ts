/**
 * Minimal spreadsheet reading for list imports and working paper uploads:
 * the first sheet of an .xlsx, or a .csv, as rows of text.
 */
import JSZip from 'jszip';

const colIndex = (ref: string) => {
  const letters = ref.replace(/\d+/g, '');
  let n = 0;
  for (let i = 0; i < letters.length; i++) n = n * 26 + (letters.charCodeAt(i) - 64);
  return n - 1;
};
const decodeXml = (s: string) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, '&');
const textOfSi = (si: string) => Array.from(si.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)).map((m) => decodeXml(m[1])).join('');

/** CSV (comma, semicolon or tab separated, quoted fields) -> rows. */
export const parseCsv = (text: string): string[][] => {
  const src = text.replace(/^﻿/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] || '';
  const sep = (firstLine.match(/\t/g) || []).length > (firstLine.match(/,/g) || []).length ? '\t' : (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === sep) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
};

/** First worksheet of an .xlsx (or a .csv) as rows of cell text. */
export const readSheetRows = async (file: File): Promise<string[][]> => {
  if (/\.(csv|txt|tsv)$/i.test(file.name)) return parseCsv(await file.text());
  if (/\.xls$/i.test(file.name)) throw new Error('Old .xls files are not supported here: save it as .xlsx or .csv in Excel first.');
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const shared: string[] = [];
  const ss = await zip.file('xl/sharedStrings.xml')?.async('string');
  if (ss) for (const m of ss.matchAll(/<si>([\s\S]*?)<\/si>/g)) shared.push(textOfSi(m[1]));
  // First sheet in workbook order
  let sheetPath = 'xl/worksheets/sheet1.xml';
  const wb = await zip.file('xl/workbook.xml')?.async('string');
  const rels = await zip.file('xl/_rels/workbook.xml.rels')?.async('string');
  const firstRid = wb?.match(/<sheet\b[^>]*\br:id="([^"]+)"/)?.[1];
  if (firstRid && rels) {
    const target = rels.match(new RegExp(`<Relationship\\b[^>]*Id="${firstRid}"[^>]*Target="([^"]+)"`))?.[1] || rels.match(new RegExp(`<Relationship\\b[^>]*Target="([^"]+)"[^>]*Id="${firstRid}"`))?.[1];
    if (target) sheetPath = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
  }
  const xml = await zip.file(sheetPath)?.async('string');
  if (!xml) throw new Error('The workbook has no readable sheet.');
  const rows: string[][] = [];
  for (const rm of xml.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const rNum = Number(rm[0].match(/\br="(\d+)"/)?.[1] || rows.length + 1) - 1;
    const row: string[] = [];
    for (const cm of (rm[1] || '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1];
      const ref = attrs.match(/\br="([A-Z]+\d+)"/)?.[1];
      const t = attrs.match(/\bt="([^"]+)"/)?.[1];
      const inner = cm[2] || '';
      let v = '';
      if (t === 's') v = shared[Number(inner.match(/<v>([\s\S]*?)<\/v>/)?.[1])] ?? '';
      else if (t === 'inlineStr') v = textOfSi(inner);
      else v = decodeXml(inner.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? '');
      row[ref ? colIndex(ref) : row.length] = v;
    }
    rows[rNum] = Array.from(row, (x) => x ?? '');
  }
  return Array.from(rows, (r) => r ?? []);
};

/** Names in the first non-empty column, skipping a header row ("Name", "Checklist", ...). */
export const namesFromRows = (rows: string[][]): string[] => {
  const col = (() => {
    for (let c = 0; c < 10; c++) if (rows.some((r) => (r[c] || '').trim())) return c;
    return 0;
  })();
  const names = rows.map((r) => (r[col] || '').replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (names.length > 1 && /^(s\.?\s*no\.?|name|names|title|checklist|sub[\s-]?checklist|particulars?|description|audit procedure)s?$/i.test(names[0])) names.shift();
  return names;
};

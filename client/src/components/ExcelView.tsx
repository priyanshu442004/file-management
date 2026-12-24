import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Workbook } from '@fortune-sheet/react';
import '@fortune-sheet/react/dist/index.css';
import { transformExcelToFortune, transformFortuneToExcel } from '@corbe30/fortune-excel';
import * as feConstants from '@corbe30/fortune-excel/dist/common/constant';
import * as feEmf from '@corbe30/fortune-excel/dist/common/emf';
import JSZip from 'jszip';
import { LEAD_SHEET, LeadInfo, buildLeadSheet, refreshLeadSheet, showIndianFigures } from '../utils/leadSchedule';
import api from '../services/api';
import { ConfirmDialog } from './ContextMenu';
import { Download, FileSpreadsheet, FileText, Loader2, Save, X, AlertCircle, ChevronDown, RotateCcw, Upload } from 'lucide-react';
import { exportDocx } from '../utils/docx';
import { parseCsv } from '../utils/sheet';
import { useExcelKeys } from './excelKeys';

const WORD_BLUE = '#2b579a';

/**
 * Excel view of a workbook point (Statutory Audit / BGJC library). Opens the engagement's saved copy,
 * or the library template until the first save. Works like Excel: toolbar, formula bar, right-click
 * menu, sheet tabs. Saved as gzipped sheet JSON (lossless for the app); Download exports .xlsx.
 */

/** An Excel / CSV file attached to a table cell: edits are kept as a working copy beside it. */
export type AttachedFile = { attachment_id: number; file_name: string; work_updated_at?: string | null };

type Props = {
  sub: any;
  /** open this attached file instead of the point's own workbook */
  file?: AttachedFile;
  /** a sheet put in fresh every time the workbook opens (the trial balance of a lead schedule) */
  extraSheet?: { name: string; rows: (string | number | null)[][] } | null;
  /** trial balance figures for a lead schedule the app builds itself (no file in the library) */
  lead?: LeadInfo | null;
  canReview?: boolean;
  /** statutory engagements: blue (#0070C0) screens, no Excel download */
  statutory?: boolean;
  /** only to look at: the copy kept from before a checklist became tables */
  readOnly?: boolean;
  /** shown as the main title (the client); the workbook name goes underneath */
  clientName?: string;
  /** an empty workbook can become a Word document: the parent converts the point */
  onSwitchToWord?: () => void;
  onClose: () => void;
  onSaved: (res: { status_changed: boolean; status?: string }) => void;
  onToast: (type: 'success' | 'error', message: string) => void;
};

/*
 * fortune-excel looks up a data-validation operator in a table keyed by validation type, and the
 * table only covers number, text and date rules, under Fortune's own operator names. A workbook
 * with a dropdown, time or custom rule that carries an operator (common in Excel-saved files)
 * crashed the import ("reading 'between'"). Fill the table in once: every type gets an entry and
 * Excel's own operator names map to the same codes. Unsupported rules are then dropped after import.
 */
(() => {
  const m: any = (feConstants as any).DATA_VERIFICATION_TYPE2_MAP;
  if (!m || m.__patched) return;
  const excelNames: Record<string, string> = {
    between: 'bw', notBetween: 'nb', equal: 'eq', notEqual: 'ne', notEqualTo: 'ne',
    greaterThan: 'gt', moreThanThe: 'gt', lessThan: 'lt',
    greaterThanOrEqual: 'gte', greaterOrEqualTo: 'gte', lessThanOrEqual: 'lte', lessThanOrEqualTo: 'lte',
  };
  Object.assign(m.common, excelNames);
  Object.assign(m.date, { ...excelNames, ...m.date });
  for (const key of ['dropdown', 'checkbox', 'validity', 'text_content', 'undefined', 'null']) m[key] = { ...excelNames, ...(m[key] || {}) };
  Object.defineProperty(m, '__patched', { value: true });
})();
/*
 * Old workbooks embed EMF pictures (logos, scanned signatures). fortune-excel's EMF reader throws a
 * bare string on records it doesn't know ("4 e"), which failed the whole workbook. A picture that
 * can't be drawn now comes out blank and the sheet still opens.
 */
(() => {
  const emf: any = (feEmf as any).FromEMF;
  if (!emf || emf.__safe) return;
  const parse = emf.Parse;
  emf.Parse = function (buff: any, genv: any) {
    try {
      return parse.call(this, buff, genv);
    } catch (e) {
      console.warn('[ExcelView] skipped an EMF picture the reader could not draw', e);
    }
  };
  emf.__safe = true;
})();
const KNOWN_VALIDATION = new Set(['dropdown', 'checkbox', 'number', 'number_integer', 'number_decimal', 'text_content', 'text_length', 'date', 'validity']);
const hasContent = (v: any) =>
  v != null &&
  (typeof v !== 'object' ||
    (v.v != null && v.v !== '') ||
    !!v.f ||
    !!v.mc ||
    (Array.isArray(v.ct?.s) && v.ct.s.some((p: any) => p?.v)));

/*
 * Some templates format whole rows to column XFD (16,384 columns) or whole columns down a million
 * rows. Fortune then lays out every one of those empty cells and the tab freezes. Keep the used
 * area plus a working margin; anything beyond it is empty formatting.
 */
const trimSheet = (s: any) => {
  const cd: any[] = Array.isArray(s.celldata) ? s.celldata : [];
  let maxR = 0;
  let maxC = 0;
  for (const c of cd) {
    if (!hasContent(c.v)) continue;
    if (c.r > maxR) maxR = c.r;
    if (c.c > maxC) maxC = c.c;
  }
  for (const m of Object.values<any>(s.config?.merge || {})) {
    maxR = Math.max(maxR, m.r + (m.rs || 1) - 1);
    maxC = Math.max(maxC, m.c + (m.cs || 1) - 1);
  }
  for (const img of s.images || []) {
    if (img?.fromRow != null) maxR = Math.max(maxR, img.toRow ?? img.fromRow);
    if (img?.fromCol != null) maxC = Math.max(maxC, img.toCol ?? img.fromCol);
  }
  const keepR = Math.max(maxR + 50, 99);
  const keepC = Math.max(maxC + 10, 25);
  if (cd.some((c) => c.r > keepR || c.c > keepC)) s.celldata = cd.filter((c) => c.r <= keepR && c.c <= keepC);
  const cfg = s.config;
  if (cfg) {
    for (const k of ['columnlen', 'customWidth', 'colhidden']) {
      if (cfg[k]) for (const key of Object.keys(cfg[k])) if (Number(key) > keepC) delete cfg[k][key];
    }
    for (const k of ['rowlen', 'customHeight', 'rowhidden']) {
      if (cfg[k]) for (const key of Object.keys(cfg[k])) if (Number(key) > keepR) delete cfg[k][key];
    }
    if (Array.isArray(cfg.borderInfo)) {
      cfg.borderInfo = cfg.borderInfo.filter((b: any) => {
        if (b?.rangeType === 'cell') return b.value?.row_index <= keepR && b.value?.col_index <= keepC;
        for (const r of b?.range || []) {
          if (r.row) r.row = [Math.min(r.row[0], keepR), Math.min(r.row[1], keepR)];
          if (r.column) r.column = [Math.min(r.column[0], keepC), Math.min(r.column[1], keepC)];
        }
        return true;
      });
    }
  }
  if (!s.row || s.row > keepR + 1) s.row = keepR + 1;
  if (!s.column || s.column > keepC + 1) s.column = keepC + 1;
};

const cleanSheets = (sheets: any[]) => {
  for (const s of sheets) {
    if (!s) continue;
    trimSheet(s);
    const dv = s.dataVerification;
    if (!dv) continue;
    for (const k of Object.keys(dv)) {
      const v = dv[k];
      const [r, c] = k.split('_').map(Number);
      if (r > (s.row ?? Infinity) || c > (s.column ?? Infinity)) delete dv[k];
      else if (!v || !KNOWN_VALIDATION.has(v.type) || (v.type !== 'dropdown' && v.type !== 'checkbox' && !v.type2)) delete dv[k];
    }
  }
  return sheets;
};

/*
 * fortune-excel's reader slows down sharply with the number of cells, and some templates carry
 * formatting on tens of thousands of empty cells (whole rows styled out to column XFD): one 300 KB
 * lead schedule took minutes and froze the tab. Before handing a workbook over, drop empty cells
 * and rows far outside the area actually used. Only the copy being opened changes; Download
 * original still serves the file as it is.
 */
const colNum = (letters: string) => {
  let n = 0;
  for (let i = 0; i < letters.length; i++) n = n * 26 + (letters.charCodeAt(i) - 64);
  return n;
};
const colName = (n: number) => {
  let s = '';
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
};
const CELL_RE = /<c\b[^>]*?\br="([A-Z]+)(\d+)"[^>]*?(?:\/>|>([\s\S]*?)<\/c>)/g;
const slimSheetXml = (xml: string): string => {
  let maxR = 1;
  let maxC = 1;
  for (const m of xml.matchAll(CELL_RE)) {
    const inner = m[3];
    if (inner && /<(v|f|is)\b/.test(inner)) {
      maxR = Math.max(maxR, Number(m[2]));
      maxC = Math.max(maxC, colNum(m[1]));
    }
  }
  // A merge widens the used area only when it starts inside it (some templates merge empty cells
  // across the whole row in blocks of eight, out to column XFD)
  const contentR = maxR;
  const contentC = maxC;
  for (const m of xml.matchAll(/<mergeCell ref="([A-Z]+)(\d+):([A-Z]+)(\d+)"/g)) {
    if (Number(m[2]) > contentR || colNum(m[1]) > contentC) continue;
    maxR = Math.max(maxR, Number(m[4]));
    maxC = Math.max(maxC, colNum(m[3]));
  }
  const keepR = maxR + 50;
  const keepC = maxC + 10;
  let out = xml.replace(/<row\b[^>]*?\br="(\d+)"[^>]*?(?:\/>|>[\s\S]*?<\/row>)/g, (row, r) => (Number(r) > keepR ? '' : row));
  out = out.replace(CELL_RE, (cell, col, row) => (colNum(col) > keepC || Number(row) > keepR ? '' : cell));
  out = out.replace(/<mergeCell ref="([A-Z]+)(\d+):([A-Z]+)(\d+)"\/>/g, (mc, _c1, _r1, c2, r2) =>
    colNum(c2) > keepC || Number(r2) > keepR ? '' : mc,
  );
  out = out.replace(/<mergeCells count="\d+">([\s\S]*?)<\/mergeCells>/, (_all, inner) => {
    const n = (inner.match(/<mergeCell /g) || []).length;
    return n ? `<mergeCells count="${n}">${inner}</mergeCells>` : '';
  });
  out = out.replace(/(<row\b[^>]*?\bspans=")\d+:\d+(")/g, `$1${1}:${keepC}$2`);
  out = out.replace(/<dimension ref="[^"]*"\/>/, `<dimension ref="A1:${colName(keepC)}${keepR}"/>`);
  return out;
};
const slimWorkbook = async (buf: ArrayBuffer): Promise<ArrayBuffer> => {
  try {
    const zip = await JSZip.loadAsync(buf);
    let changed = false;
    for (const name of Object.keys(zip.files)) {
      if (!/^xl\/worksheets\/sheet\d+\.xml$/i.test(name)) continue;
      const xml = await zip.file(name)!.async('string');
      if (xml.length < 200_000) continue;
      const slim = slimSheetXml(xml);
      if (slim.length < xml.length) {
        zip.file(name, slim);
        changed = true;
      }
    }
    return changed ? await zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE', compressionOptions: { level: 1 } }) : buf;
  } catch (err) {
    console.warn('[ExcelView] could not pre-trim the workbook; opening it as it is', err);
    return buf;
  }
};

// Loading state; big multi-sheet templates take a while to lay out, so say so after a few seconds
const OpeningWorkbook: React.FC = () => {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), 4000);
    return () => clearTimeout(t);
  }, []);
  return (
    <div className="h-full flex flex-col items-center justify-center gap-1.5 text-sm text-slate-500">
      <span className="inline-flex items-center gap-2">
        <Loader2 className="w-5 h-5 animate-spin text-emerald-600" /> Opening workbook...
      </span>
      {slow && <span className="text-xs text-slate-400">This is a large workbook with many sheets. It can take up to a minute to open the first time.</span>}
    </div>
  );
};

/** Any .xlsx / .xls / .csv file -> Fortune sheets (used by Import and by the attachment preview). */
export const workbookToSheets = async (file: File): Promise<any[]> => {
  if (/\.(csv|tsv|txt)$/i.test(file.name)) {
    const rows = parseCsv(await file.text());
    const celldata: any[] = [];
    rows.forEach((r, ri) =>
      r.forEach((v, ci) => {
        if (v === '') return;
        const n = Number(v.replace(/,/g, ''));
        const numeric = v.trim() !== '' && /^-?[\d,]*\.?\d+$/.test(v.trim()) && !Number.isNaN(n);
        celldata.push({ r: ri, c: ci, v: numeric ? { v: n, m: v, ct: { fa: 'General', t: 'n' } } : { v, m: v, ct: { fa: 'General', t: 'g' } } });
      })
    );
    const name = file.name.replace(/\.[^.]+$/, '').slice(0, 31) || 'Sheet1';
    return [{ name, id: `csv-${Date.now()}`, status: 1, order: 0, celldata, row: Math.max(100, rows.length + 50), column: Math.max(26, (rows[0]?.length || 0) + 10), config: {} }];
  }
  const buf = await file.arrayBuffer();
  const input = /\.xls$/i.test(file.name) ? buf : await slimWorkbook(buf);
  let parsed: any[] = [];
  await transformExcelToFortune(new File([input], file.name), (s: any[]) => (parsed = s), () => undefined, { current: null });
  return cleanSheets(parsed);
};

/** Rows -> a Fortune sheet: bold header, numbers with two decimals, sensible column widths. */
const rowsToSheet = (name: string, rows: (string | number | null)[][], order: number, id?: string) => {
  const numFmt = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const celldata: any[] = [];
  const last = rows.length - 1;
  rows.forEach((r, ri) =>
    r.forEach((v, ci) => {
      if (v === null || v === undefined || v === '') return;
      const bold = ri === 0 || ri === last;
      const cell: any =
        typeof v === 'number'
          ? { v, m: numFmt.format(v), ct: { fa: '#,##0.00', t: 'n' }, ht: 2 }
          : { v: String(v), m: String(v), ct: { fa: 'General', t: 'g' } };
      if (bold) cell.bl = 1;
      if (ri === 0) cell.bg = '#eef2ff';
      celldata.push({ r: ri, c: ci, v: cell });
    })
  );
  const widths = [110, 360, 160, 160];
  return {
    name,
    id: id || `tb-${Date.now()}`,
    status: 0,
    order,
    celldata,
    luckysheet_select_save: [{ row: [0, 0], column: [0, 0], row_focus: 0, column_focus: 0 }],
    row: Math.max(100, rows.length + 20),
    column: 26,
    config: { columnlen: Object.fromEntries(widths.map((w, i) => [i, w])) },
  };
};

const blankWorkbook = () => [{ name: 'Sheet1', id: `blank-${Date.now()}`, status: 1, order: 0, celldata: [], row: 100, column: 26, config: {} }];

/** True when no sheet holds a value, formula or merge (a new, untouched workbook). */
const sheetsHaveContent = (sheets: any[]) =>
  sheets.some((sh) => {
    if (Array.isArray(sh?.data)) return sh.data.some((row: any[]) => row?.some((v: any) => hasContent(v)));
    return (sh?.celldata || []).some((c: any) => hasContent(c.v));
  });

const gzip = async (text: string): Promise<Blob> => {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Response(stream).blob();
};
const gunzip = async (buf: ArrayBuffer): Promise<string> => {
  const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).text();
};

/** Saved form of the sheets: cell list instead of the full (mostly empty) matrix. */
const toStored = (sheets: any[]) =>
  sheets.map((sh) => {
    const { data, ...rest } = sh;
    if (!Array.isArray(data)) return rest;
    const celldata: any[] = [];
    data.forEach((row: any[], r: number) => row?.forEach((v: any, c: number) => v != null && celldata.push({ r, c, v })));
    return { ...rest, celldata };
  });

/**
 * What the workbook holds (cells, merges, sizes, borders, sheet names), without selection and
 * scroll state. Compared with the copy last opened or saved to tell whether anything really changed.
 */
const contentSignature = (sheets: any[]): string => {
  try {
    return JSON.stringify(
      (sheets || []).map((sh) => {
        // Only what a person can change in a cell (the grid adds its own fields when a sheet is first shown)
        const cells: any[] = [];
        const add = (r: number, c: number, v: any) => {
          if (v == null) return;
          if (typeof v !== 'object') return cells.push([r, c, v]);
          const text = Array.isArray(v.ct?.s) ? v.ct.s.map((p: any) => p?.v ?? '').join('') : null;
          const key = [v.v ?? null, v.f || null, text, v.ct?.fa ?? null, v.bl ?? 0, v.it ?? 0, v.un ?? 0, v.cl ?? 0, v.fc ?? null, v.bg ?? null, v.ht ?? null, v.vt ?? null, v.fs ?? null, v.ff ?? null, v.tb ?? null, v.mc?.rs ?? null, v.mc?.cs ?? null];
          if (key.every((x) => x === null || x === 0 || x === '')) return;
          cells.push([r, c, key.map((x) => (x === null || x === undefined ? '' : String(x))).join('|')]);
        };
        if (Array.isArray(sh?.data)) sh.data.forEach((row: any[], r: number) => row?.forEach((v: any, c: number) => add(r, c, v)));
        else for (const c of sh?.celldata || []) add(c.r, c.c, c.v);
        const cfg = sh?.config || {};
        return [sh?.name, sh?.order, sh?.hide, cells, cfg.merge, cfg.columnlen, cfg.rowlen, cfg.borderInfo, cfg.rowhidden, cfg.colhidden, sh?.images?.length];
      })
    );
  } catch {
    return String(Math.random());
  }
};

/*
 * Word view: a read-only, document-style rendering of the workbook as it stands (unsaved edits
 * included). Each visible sheet becomes a titled table over its used area, keeping merges, bold,
 * italics, fill and font colours, alignment and column widths. Nothing here can be edited.
 */
const cellText = (cell: any): string => {
  if (cell == null) return '';
  if (typeof cell !== 'object') return String(cell);
  if (Array.isArray(cell.ct?.s)) return cell.ct.s.map((p: any) => p?.v ?? '').join('');
  if (cell.m != null) return String(cell.m);
  if (cell.v != null) return String(cell.v);
  return '';
};
const toMatrix = (sh: any): any[][] => {
  if (Array.isArray(sh.data)) return sh.data;
  const m: any[][] = [];
  for (const c of sh.celldata || []) (m[c.r] ||= [])[c.c] = c.v;
  return m;
};
export const DocumentSheet: React.FC<{ sheet: any }> = ({ sheet }) => {
  const data = toMatrix(sheet);
  const merges: Record<string, any> = sheet.config?.merge || {};
  let maxR = -1;
  let maxC = -1;
  data.forEach((row, r) =>
    row?.forEach((cell, c) => {
      if (cellText(cell).trim()) {
        if (r > maxR) maxR = r;
        if (c > maxC) maxC = c;
      }
    }),
  );
  for (const mg of Object.values<any>(merges)) {
    if (mg.r <= maxR && mg.c <= maxC) {
      maxR = Math.max(maxR, mg.r + mg.rs - 1);
      maxC = Math.max(maxC, mg.c + mg.cs - 1);
    }
  }
  if (maxR < 0) return <p className="text-xs text-slate-400 italic">This sheet is empty.</p>;
  const covered = new Set<string>();
  for (const mg of Object.values<any>(merges)) {
    for (let r = mg.r; r < mg.r + mg.rs; r++) for (let c = mg.c; c < mg.c + mg.cs; c++) if (r !== mg.r || c !== mg.c) covered.add(`${r}_${c}`);
  }
  const hiddenCols = sheet.config?.colhidden || {};
  const hiddenRows = sheet.config?.rowhidden || {};
  const widths = sheet.config?.columnlen || {};
  const cols = Array.from({ length: maxC + 1 }, (_, c) => c).filter((c) => hiddenCols[c] == null);
  const align = (ht: any) => (String(ht) === '0' ? 'center' : String(ht) === '2' ? 'right' : undefined);
  return (
    <div className="overflow-x-auto">
      <table className="border-collapse text-[12px] leading-snug text-slate-900" style={{ tableLayout: 'fixed' }}>
        <colgroup>
          {cols.map((c) => (
            <col key={c} style={{ width: Math.max(24, Math.min(Number(widths[c]) || 73, 480)) }} />
          ))}
        </colgroup>
        <tbody>
          {Array.from({ length: maxR + 1 }, (_, r) => r)
            .filter((r) => hiddenRows[r] == null)
            .map((r) => (
              <tr key={r}>
                {cols.map((c) => {
                  if (covered.has(`${r}_${c}`)) return null;
                  const cell = data[r]?.[c];
                  const mg = merges[`${r}_${c}`];
                  const style: React.CSSProperties = {
                    fontWeight: cell?.bl === 1 || cell?.bl === '1' ? 700 : undefined,
                    fontStyle: cell?.it === 1 || cell?.it === '1' ? 'italic' : undefined,
                    textDecoration: cell?.un === 1 || cell?.un === '1' ? 'underline' : undefined,
                    background: cell?.bg || undefined,
                    color: cell?.fc || undefined,
                    textAlign: align(cell?.ht),
                    verticalAlign: 'top',
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                  };
                  return (
                    <td
                      key={c}
                      rowSpan={mg ? Math.min(mg.rs, maxR - r + 1) : undefined}
                      colSpan={mg ? cols.filter((x) => x >= c && x < c + mg.cs).length || 1 : undefined}
                      className="border border-slate-300 px-1.5 py-1"
                      style={style}
                    >
                      {cellText(cell)}
                    </td>
                  );
                })}
              </tr>
            ))}
        </tbody>
      </table>
    </div>
  );
};
const DocumentView: React.FC<{ sheets: any[]; title: string; pageRef?: React.Ref<HTMLDivElement> }> = ({ sheets, title, pageRef }) => {
  const visible = sheets.filter((s) => !(s?.hide === 1 || s?.hide === '1'));
  return (
    <div className="absolute inset-0 z-10 flex flex-col bg-[#e7e9ee]">
      {/* Same ribbon strip as the Word editor (WordEditor.tsx), read only here */}
      <div className="shrink-0 bg-[#f3f3f3] border-b border-slate-300">
        <div className="flex items-center gap-4 px-3 py-1.5 text-[11px]">
          <span className="font-semibold text-[#2b579a] border-b-2 border-[#2b579a] pb-0.5">Home</span>
          <span className="text-slate-500">Read only — switch to Excel view to edit this workbook</span>
        </div>
      </div>
      <div className="flex-1 min-h-0 overflow-auto">
      <div ref={pageRef} className="word-page mx-auto my-6 w-[calc(100%-24px)] max-w-[1100px] bg-white shadow-md border border-slate-300 px-8 py-7">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-3 mb-5">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-slate-900 break-words">{title}</h2>
            <p className="text-xs text-slate-500">
              Read-only document view of the workbook · {visible.length} sheet{visible.length === 1 ? '' : 's'} · switch to Excel view to edit
            </p>
          </div>
        </div>
        <div data-doc-body>
          {visible.map((s, i) => (
            <section key={s.id || i} className="mb-8 last:mb-0">
              {visible.length > 1 && <h3 className="text-sm font-bold text-slate-800 mb-2">{s.name || `Sheet ${i + 1}`}</h3>}
              <DocumentSheet sheet={s} />
            </section>
          ))}
        </div>
      </div>
      </div>
      <div className="shrink-0 flex items-center gap-2 px-3 py-1.5 text-[11px] text-blue-100/90" style={{ background: WORD_BLUE }}>
        {visible.length} {visible.length === 1 ? 'sheet' : 'sheets'} · read only
      </div>
    </div>
  );
};

const saveBlob = (blob: Blob, name: string) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
};

const ExcelView: React.FC<Props> = ({ sub, file, extraSheet, lead, statutory, readOnly, clientName, onSwitchToWord, onClose, onSaved, onToast }) => {
  const ref = useRef<any>(null);
  const [sheets, setSheets] = useState<any[] | null>(null);
  const [key, setKey] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [source, setSource] = useState<'saved' | 'template' | 'blank' | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmClose, setConfirmClose] = useState<null | 'close' | 'reset'>(null);
  const [dlOpen, setDlOpen] = useState(false);
  // Snapshot of the sheets shown in the read-only Word view; null = Excel view
  const [docSheets, setDocSheets] = useState<any[] | null>(null);
  const loadedAt = useRef(0);
  const touched = useRef(false);
  const pageRef = useRef<HTMLDivElement>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const [pendingImport, setPendingImport] = useState<{ name: string; sheets: any[] } | null>(null);
  const [importing, setImporting] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(file ? file.work_updated_at || null : sub.workbook_updated_at || null);
  const baseline = useRef<string | null>(null);
  const checkTimer = useRef<any>(null);
  const gridHost = useRef<HTMLDivElement>(null);
  const [hint, setHint] = useState<string | null>(null);
  const title = file ? file.file_name : sub.description || 'Workbook';
  const fileBase = (file ? file.file_name : sub.template?.name || title).replace(/\.[^.]+$/, '');
  const savedUrl = file ? `/sub-items/attachments/${file.attachment_id}/working-copy` : `/sub-items/${sub.sub_id}/workbook`;

  const { tip, closeTip } = useExcelKeys(gridHost, ref, !!sheets && docSheets === null, (m) => setHint(m));
  useEffect(() => {
    if (!hint) return;
    const t = setTimeout(() => setHint(null), 2200);
    return () => clearTimeout(t);
  }, [hint]);

  /** Re-checks the grid against the last opened / saved copy. */
  const sameAsBaseline = () => {
    if (!ref.current || baseline.current === null) return false;
    try {
      return contentSignature(ref.current.getAllSheets()) === baseline.current;
    } catch {
      return false;
    }
  };

  const loadTemplate = useCallback(async () => {
    if (file) {
      const buf = (await api.get(`/sub-items/attachments/${file.attachment_id}/file`, { responseType: 'arraybuffer' })).data;
      return workbookToSheets(new File([buf], file.file_name));
    }
    // A workbook added by the team starts as a blank sheet
    if (!sub.template) return lead?.lines.length ? [buildLeadSheet(lead)] : blankWorkbook();
    const variant = sub.template.has_view ? 'view' : 'original';
    const buf = (await api.get(`/checklist-files/${sub.template.file_id}/file?variant=${variant}`, { responseType: 'arraybuffer' })).data;
    const name = sub.template.has_view ? `${fileBase}.xlsx` : sub.template.name;
    let parsed: any[] = [];
    const isOldXls = /\.xls$/i.test(name);
    const input = isOldXls ? buf : await slimWorkbook(buf);
    await transformExcelToFortune(new File([input], name), (s: any[]) => (parsed = s), () => undefined, { current: null });
    return cleanSheets(parsed);
  }, [sub.template, fileBase, file]);

  const loadSeq = useRef(0);
  const load = useCallback(
    async (forceTemplate = false) => {
      const mine = ++loadSeq.current;
      setSheets(null);
      setDocSheets(null);
      setError(null);
      try {
        let data: any[] | null = null;
        if (!forceTemplate) {
          const res = await api.get(savedUrl, { responseType: 'arraybuffer', validateStatus: (s) => s === 200 || s === 204 });
          if (res.status === 200) {
            try {
              data = JSON.parse(await gunzip(res.data));
              setSource('saved');
            } catch {
              // A damaged saved copy never blocks the file: open the original instead
              data = null;
              onToast('error', 'The saved copy could not be read, so the original opened. Save to replace the saved copy.');
            }
          }
        }
        if (!data) {
          data = await loadTemplate();
          setSource(file ? 'template' : sub.template ? 'template' : 'blank');
        }
        if (!data.length) throw new Error('The workbook has no sheets.');
        // A saved lead schedule of the app takes the figures of a newer trial balance
        let refreshed = false;
        if (lead?.lines.length && !forceTemplate) {
          const at = data.findIndex((x) => x?.name === LEAD_SHEET);
          const newer = sub.workbook_updated_at && new Date(lead.importedAt) > new Date(sub.workbook_updated_at);
          if (at >= 0 && newer) {
            const next = refreshLeadSheet(data[at], lead);
            if (next) {
              data[at] = next;
              refreshed = true;
            } else onToast('error', 'This lead schedule holds your team’s own changes, so it was not updated. The new figures are on the Trial Balance sheet.');
          }
        }
        data.filter((x) => x?.name === LEAD_SHEET).forEach(showIndianFigures);
        // The lead schedule's trial balance figures, always as last imported
        if (extraSheet?.rows?.length) {
          const at = data.findIndex((x) => x?.name === extraSheet.name);
          const sheet = rowsToSheet(extraSheet.name, extraSheet.rows, at >= 0 ? data[at].order ?? at : data.length, at >= 0 ? data[at].id : undefined);
          if (at >= 0) data[at] = sheet;
          else data.push(sheet);
        }
        if (mine !== loadSeq.current) return; // opened again meanwhile
        // Exactly one sheet must be the active one
        if (!data.some((s) => s.status === 1 || s.status === '1')) data[0].status = 1;
        loadedAt.current = Date.now();
        touched.current = false;
        baseline.current = forceTemplate || refreshed ? '' : null;
        setDirty(forceTemplate || refreshed);
        setSheets(data);
        setKey((k) => k + 1);
      } catch (err: any) {
        console.error('[ExcelView] open failed', err);
        setError(err?.response?.status === 404 ? 'The workbook file was not found in storage.' : err?.message || 'Could not open the workbook.');
      }
    },
    [savedUrl, sub.template, loadTemplate, file] // eslint-disable-line react-hooks/exhaustive-deps
  );

  useEffect(() => {
    load();
  }, [load]);

  // Column widths and row heights from the file. The grid takes them only once its sheets are in place;
  // asking earlier crashes it ("sheet not found"), so wait for that.
  useEffect(() => {
    if (!sheets) return;
    let tries = 0;
    let t: ReturnType<typeof setTimeout>;
    const apply = () => {
      let ready: Set<string> = new Set();
      try {
        ready = new Set((ref.current?.getAllSheets() || []).map((x: any) => x.id));
      } catch {
        /* grid still mounting */
      }
      if (!ready.size) {
        if (tries++ < 50) t = setTimeout(apply, 60);
        return;
      }
      for (const sh of sheets) {
        if (!ready.has(sh.id)) continue;
        try {
          if (sh.config?.columnlen) ref.current?.setColumnWidth(sh.config.columnlen, { id: sh.id });
          if (sh.config?.rowlen) ref.current?.setRowHeight(sh.config.rowlen, { id: sh.id });
        } catch {
          /* sheet not ready yet */
        }
      }
    };
    t = setTimeout(apply, 60);
    return () => clearTimeout(t);
  }, [sheets, key]);

  // What the grid holds once it has laid itself out is the "unchanged" state
  useEffect(() => {
    if (!sheets) return;
    const t = setTimeout(() => {
      if (baseline.current !== null || !ref.current) return;
      try {
        baseline.current = contentSignature(ref.current.getAllSheets());
      } catch {
        /* grid not ready */
      }
    }, 1200);
    return () => clearTimeout(t);
  }, [sheets, key]);
  useEffect(() => () => clearTimeout(checkTimer.current), []);

  // Leaving the browser tab with unsaved work asks first
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const save = async () => {
    if (!ref.current) return;
    setSaving(true);
    try {
      const all = ref.current.getAllSheets();
      const sig = contentSignature(all);
      const body = await gzip(JSON.stringify(toStored(all)));
      const res = (await api.put(savedUrl, body, { headers: { 'Content-Type': 'application/octet-stream' } })).data;
      // What was just saved is the new "unchanged" state: closing now does not ask again
      baseline.current = sig;
      touched.current = false;
      clearTimeout(checkTimer.current);
      setDirty(false);
      setSource('saved');
      setSavedAt(res.data?.workbook_updated_at || res.data?.work_updated_at || new Date().toISOString());
      onSaved({ status_changed: !!res.status_changed, status: res.data?.status });
      onToast(
        'success',
        res.status_changed ? `${file ? 'File' : 'Workbook'} saved — marked "Modified Since Reviewed".` : `${file ? 'File' : 'Workbook'} saved.`
      );
    } catch (err: any) {
      onToast('error', err.response?.data?.error || 'Could not save the workbook.');
    } finally {
      setSaving(false);
    }
  };

  const downloadXlsx = async () => {
    setDlOpen(false);
    try {
      const blob = await transformFortuneToExcel(ref, 'xlsx' as any, false);
      saveBlob(blob, `${fileBase}.xlsx`);
    } catch {
      onToast('error', 'Could not create the Excel file.');
    }
  };
  const downloadOriginal = async () => {
    setDlOpen(false);
    if (file) {
      try {
        const blob = (await api.get(`/sub-items/attachments/${file.attachment_id}/file?download=1`, { responseType: 'blob' })).data;
        saveBlob(blob, file.file_name);
      } catch {
        onToast('error', 'Could not download the original file.');
      }
      return;
    }
    if (!sub.template) return;
    try {
      const blob = (await api.get(`/checklist-files/${sub.template.file_id}/file?download=1`, { responseType: 'blob' })).data;
      saveBlob(blob, sub.template.name);
    } catch {
      onToast('error', 'Could not download the original file.');
    }
  };

  // Ctrl + S saves
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (!saving && sheets && !readOnly) save();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  const currentSheets = (): any[] => {
    try {
      return ref.current?.getAllSheets?.() || sheets || [];
    } catch {
      return sheets || [];
    }
  };
  const applyImport = (imp: { name: string; sheets: any[] }) => {
    if (!imp.sheets.length) {
      onToast('error', 'The file has no sheets.');
      return;
    }
    if (!imp.sheets.some((x) => x.status === 1 || x.status === '1')) imp.sheets[0].status = 1;
    setDocSheets(null);
    loadedAt.current = Date.now();
    baseline.current = '';
    setSheets(imp.sheets);
    setKey((k) => k + 1);
    setDirty(true);
    onToast('success', `Imported ${imp.name}. Press Save to keep it.`);
  };
  const importFile = async (f: File) => {
    setImporting(true);
    try {
      const imp = { name: f.name, sheets: await workbookToSheets(f) };
      if (sheets && sheetsHaveContent(currentSheets())) setPendingImport(imp);
      else applyImport(imp);
    } catch (err: any) {
      onToast('error', err?.message || 'Could not read that file.');
    } finally {
      setImporting(false);
    }
  };
  const showWord = () => {
    const now = currentSheets();
    // An empty workbook becomes an editable Word document; one with data is shown read-only
    if (onSwitchToWord && !readOnly && !sheetsHaveContent(now)) {
      onSwitchToWord();
      return;
    }
    setDocSheets(now);
  };
  const downloadWord = async () => {
    setDlOpen(false);
    try {
      const html = pageRef.current?.querySelector('[data-doc-body]')?.innerHTML || '';
      await exportDocx({ title: clientName || title, subtitle: clientName ? title : undefined, sections: [{ html }], fileName: fileBase });
    } catch {
      onToast('error', 'Could not create the Word file.');
    }
  };

  const leave = () => {
    if (dirty && !readOnly && !sameAsBaseline()) setConfirmClose('close');
    else onClose();
  };

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-[90] bg-white flex flex-col overflow-hidden">
      {/* Title bar */}
      <div
        className={`shrink-0 flex items-center gap-3 px-3 sm:px-4 py-2 text-white ${docSheets !== null ? '' : statutory ? 'bg-sheet-600' : 'bg-gradient-to-r from-emerald-800 via-emerald-900 to-slate-900'}`}
        style={docSheets !== null ? { background: WORD_BLUE } : undefined}
      >
        {docSheets !== null ? <FileText className="w-5 h-5 text-blue-100 shrink-0" /> : <FileSpreadsheet className="w-5 h-5 text-white/80 shrink-0" />}
        <div className="min-w-0 flex-1">
          {clientName && (
            <h3 className="text-[15px] font-bold leading-tight truncate" title={clientName}>
              {clientName}
            </h3>
          )}
          <h4 className={`${clientName ? 'text-[11px] font-semibold text-white/85' : 'text-sm font-bold'} truncate`} title={title}>
            {title}
          </h4>
          <p className={`text-[10px] truncate text-white/80`}>
            {readOnly
              ? `Earlier Excel copy, read only${savedAt ? ` · last saved ${new Date(savedAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}` : ''}`
              : source === 'saved'
              ? `Saved copy${savedAt ? ` · last saved ${new Date(savedAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}` : ''}`
              : source === 'template'
              ? file
                ? 'Attached file — your changes are kept with it once you save (the original upload stays as it was)'
                : 'Library template — your changes are kept for this engagement once you save'
              : source === 'blank'
              ? 'New workbook — type, paste or import Excel / CSV, then Save'
              : 'Opening...'}
            {dirty && <span className="ml-2 font-semibold text-amber-300">● Unsaved changes</span>}
          </p>
        </div>

        {/* Word (read-only document) / Excel switch */}
        <div className="hidden sm:inline-flex items-center p-0.5 rounded-lg bg-white/10 text-[11px] font-semibold" role="tablist" aria-label="View">
          <button
            type="button"
            role="tab"
            aria-selected={docSheets !== null}
            disabled={!sheets}
            onClick={showWord}
            title={onSwitchToWord ? 'Word view (an empty workbook becomes an editable Word document)' : 'Read-only document view of this workbook'}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md cursor-pointer disabled:opacity-50 ${docSheets !== null ? 'bg-white text-[#2b579a] shadow-sm' : 'text-white/80 hover:text-white'}`}
          >
            <FileText className="w-3.5 h-3.5" /> Word view
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={docSheets === null}
            onClick={() => setDocSheets(null)}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md cursor-pointer ${docSheets === null ? (statutory ? 'bg-white text-sheet-700 shadow-sm' : 'bg-white text-emerald-800 shadow-sm') : 'text-white/80 hover:text-white'}`}
          >
            <FileSpreadsheet className="w-3.5 h-3.5" /> Excel view
          </button>
        </div>

        <input
          ref={importRef}
          type="file"
          accept=".xlsx,.xlsm,.xls,.csv,.tsv"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) importFile(f);
          }}
        />
        {!readOnly && (
        <button
          type="button"
          disabled={!sheets || importing || docSheets !== null}
          onClick={() => importRef.current?.click()}
          title="Import an Excel (.xlsx) or CSV file into this workbook"
          className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/30 text-xs font-semibold hover:bg-white/10 disabled:opacity-50 cursor-pointer"
        >
          {importing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />} Import
        </button>
        )}

        {/* Statutory workbooks are not downloaded as Excel; the Word view still can be */}
        {(!statutory || docSheets !== null) && (
        <div className="relative">
          <button
            type="button"
            disabled={!sheets}
            onClick={() => setDlOpen((o) => !o)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/30 text-xs font-semibold hover:bg-white/10 disabled:opacity-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Download <ChevronDown className="w-3 h-3" />
          </button>
          {dlOpen && (
            <>
              <div className="fixed inset-0 z-10" onClick={() => setDlOpen(false)} />
              <div className="absolute right-0 mt-1 z-20 w-64 bg-white text-slate-700 rounded-xl border border-slate-200 shadow-xl p-1.5 text-xs">
                {!statutory && (
                <button type="button" onClick={downloadXlsx} className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-emerald-50 cursor-pointer">
                  <div className="font-semibold">Current workbook (.xlsx)</div>
                  <div className="text-[10px] text-slate-500">Everything on screen, including unsaved edits</div>
                </button>
                )}
                {docSheets !== null && (
                  <button type="button" onClick={downloadWord} className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-blue-50 cursor-pointer">
                    <div className="font-semibold">Word document (.docx)</div>
                    <div className="text-[10px] text-slate-500">The document view, as a Word file</div>
                  </button>
                )}
                {!statutory && (sub.template || file) && (
                  <button type="button" onClick={downloadOriginal} className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-emerald-50 cursor-pointer">
                    <div className="font-semibold truncate">{file ? 'Original file (as uploaded)' : 'Original template'}</div>
                    <div className="text-[10px] text-slate-500 truncate">{file ? file.file_name : sub.template.name}</div>
                  </button>
                )}
              </div>
            </>
          )}
        </div>
        )}
        {!readOnly && source === 'saved' && (sub.template || file) && (
          <button
            type="button"
            title={`Replace the saved copy with the original ${file ? 'file' : 'template'} (takes effect when you save)`}
            onClick={() => setConfirmClose('reset')}
            className="hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/30 text-xs font-semibold hover:bg-white/10 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" /> {file ? 'Original' : 'Template'}
          </button>
        )}
        {!readOnly && (
        <button
          type="button"
          disabled={!sheets || saving}
          onClick={save}
          title="Save (Ctrl + S)"
          className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-white text-xs font-bold disabled:opacity-50 cursor-pointer shadow-sm ${docSheets !== null ? 'text-[#2b579a] hover:bg-blue-50' : statutory ? 'text-sheet-700 hover:bg-sheet-50' : 'text-emerald-800 hover:bg-emerald-50'}`}
        >
          {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />} Save
        </button>
        )}
        <button type="button" onClick={() => leave()} aria-label="Close" className="p-1.5 rounded-lg text-white/70 hover:text-white hover:bg-white/10 cursor-pointer">
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Grid */}
      <div className="flex-1 min-h-0 relative">
        {error ? (
          <div className="h-full flex flex-col items-center justify-center gap-3 text-sm text-slate-600">
            <AlertCircle className="w-8 h-8 text-red-500" />
            <p>{error}</p>
            <button type="button" onClick={() => load()} className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold hover:bg-slate-50 cursor-pointer">
              Try again
            </button>
          </div>
        ) : !sheets ? (
          <OpeningWorkbook />
        ) : (
          <div className="absolute inset-0 overflow-hidden">
            {/* The grid stays mounted (keeps edits) but is fully hidden in Word view, so its
                scrollbars and selection box never show through the document. */}
            <div
              ref={gridHost}
              className={`absolute inset-0 excel-view ${docSheets !== null ? 'excel-hidden pointer-events-none' : ''}`}
              aria-hidden={docSheets !== null}
              // Only typing, pasting or clicking in the grid counts as an edit (layout also reports changes)
              onPointerDownCapture={() => (touched.current = true)}
              onKeyDownCapture={() => (touched.current = true)}
              onPasteCapture={() => (touched.current = true)}
            >
              <Workbook
                key={key}
                ref={ref}
                data={sheets}
                lang="en"
                allowEdit={!readOnly}
                onChange={() => {
                  // The grid reports a change while it lays itself out; only count real edits,
                  // and only while the content differs from what was opened or last saved
                  if (!touched.current || Date.now() - loadedAt.current <= 1500) return;
                  setDirty(true);
                  clearTimeout(checkTimer.current);
                  checkTimer.current = setTimeout(() => {
                    if (sameAsBaseline()) setDirty(false);
                  }, 400);
                }}
              />
            </div>
            {/* Excel key tips (Alt, then letters) */}
            {docSheets === null && tip && (
              <div className="absolute top-2 right-3 z-30 w-64 rounded-xl border border-emerald-200 bg-white/95 shadow-xl p-2.5 text-xs text-slate-700" role="status">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="font-bold text-emerald-800">Alt {tip.path}</span>
                  <button type="button" onClick={closeTip} className="text-[10px] text-slate-400 hover:text-slate-600 cursor-pointer">
                    Esc to close
                  </button>
                </div>
                <ul className="space-y-0.5">
                  {tip.options.map((o) => (
                    <li key={o.key} className="flex items-center gap-2">
                      <kbd className="inline-flex items-center justify-center min-w-[20px] h-5 px-1 rounded border border-slate-300 bg-slate-50 font-mono text-[10px] font-bold text-slate-700">
                        {o.key}
                      </kbd>
                      <span>{o.label}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {docSheets === null && hint && !tip && (
              <div className="absolute bottom-10 left-1/2 -translate-x-1/2 z-30 px-3 py-1.5 rounded-full bg-slate-900/85 text-white text-xs shadow-lg pointer-events-none">
                {hint}
              </div>
            )}
            {docSheets !== null && <DocumentView sheets={docSheets} title={title} pageRef={pageRef} />}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={confirmClose === 'close'}
        title="Discard unsaved changes?"
        message="You have changes in this workbook that are not saved. Save first to keep them."
        confirmLabel="Discard changes"
        danger
        onCancel={() => setConfirmClose(null)}
        onConfirm={() => {
          setConfirmClose(null);
          setDirty(false);
          onClose();
        }}
      />
      <ConfirmDialog
        open={!!pendingImport}
        title="Replace this workbook?"
        message={
          <>
            The sheets of <strong>{pendingImport?.name}</strong> replace what is in this workbook now. Nothing is saved until you press Save.
          </>
        }
        confirmLabel="Replace with imported file"
        danger
        onCancel={() => setPendingImport(null)}
        onConfirm={() => {
          const imp = pendingImport;
          setPendingImport(null);
          if (imp) applyImport(imp);
        }}
      />
      <ConfirmDialog
        open={confirmClose === 'reset'}
        title={file ? 'Start again from the original file?' : 'Start again from the template?'}
        message={`The original ${file ? 'file' : 'template'} opens in place of the saved copy. Nothing is replaced until you press Save.`}
        confirmLabel={file ? 'Open original' : 'Open template'}
        onCancel={() => setConfirmClose(null)}
        onConfirm={() => {
          setConfirmClose(null);
          load(true);
        }}
      />
    </div>,
    document.body
  );
};

export default ExcelView;

import { useEffect, useRef, useState } from 'react';

/**
 * Excel habits on top of the FortuneSheet grid (client feedback, 16 Dec 2026):
 *
 *  - Alt key tips: press and release Alt (or hold Alt and press H), then the letters, as in Excel.
 *    Alt H O I autofit column width, Alt H O A autofit row height, Alt H M C merge and centre, ...
 *    Alt + = inserts AutoSum.
 *  - Enter after Copy / Cut pastes into the selected cell (and clears the dashed marquee), as in Excel.
 *  - After a Cut is pasted the dashed marquee goes away.
 *  - Several copied rows pasted while a cell is being typed in spread over rows and columns,
 *    instead of landing as text inside that one cell. Plain text with uneven rows is pasted whole.
 *
 * Everything goes through the grid's public API, so undo and saving keep working.
 */

type Range = { row: [number, number]; column: [number, number] };
type Api = any;

export type KeyTip = { path: string; options: { key: string; label: string }[] } | null;

type Action = (api: Api, sel: Range) => void | string;
type Node = { label: string; run?: Action; next?: Record<string, Node> };

const colLetters = (n: number) => {
  let s = '';
  n += 1;
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
};

const cellText = (cell: any): string => {
  if (!cell) return '';
  if (cell.ct?.t === 'inlineStr' && Array.isArray(cell.ct.s)) return cell.ct.s.map((p: any) => p?.v ?? '').join('');
  const v = cell.m ?? cell.v;
  return v == null ? '' : String(v);
};

let measureCtx: CanvasRenderingContext2D | null = null;
const textWidth = (text: string, cell: any) => {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  if (!measureCtx) return text.length * 7;
  const px = Math.round(((Number(cell?.fs) || 10) * 4) / 3);
  measureCtx.font = `${cell?.it ? 'italic ' : ''}${cell?.bl ? 'bold ' : ''}${px}px ${cell?.ff || 'Arial'}`;
  return measureCtx.measureText(text).width;
};

const sheetData = (api: Api): any[][] => {
  try {
    return api.getSheet()?.data || [];
  } catch {
    return [];
  }
};

/** The grid only re-measures columns and rows on a window resize: ask for one after changing sizes. */
const relayout = () => setTimeout(() => window.dispatchEvent(new Event('resize')), 0);

/** Rows the action looks at: the selected rows, or the whole sheet when one cell is selected (as Excel). */
const rowsOf = (data: any[][], sel: Range) =>
  sel.row[0] === sel.row[1] ? [0, Math.max(0, data.length - 1)] : [sel.row[0], sel.row[1]];

const autofitColumns: Action = (api, sel) => {
  const data = sheetData(api);
  const [r1, r2] = rowsOf(data, sel);
  const widths: Record<number, number> = {};
  for (let c = sel.column[0]; c <= sel.column[1]; c++) {
    let max = 0;
    for (let r = r1; r <= r2; r++) {
      const cell = data[r]?.[c];
      if (!cell || cell.mc?.cs > 1 || (cell.mc && cell.mc.rs == null)) continue;
      for (const line of cellText(cell).split('\n')) max = Math.max(max, textWidth(line, cell));
    }
    widths[c] = Math.min(600, Math.max(30, Math.ceil(max) + 14));
  }
  api.setColumnWidth(widths, {}, true);
  relayout();
  return 'Column width fitted to the text';
};

const autofitRows: Action = (api, sel) => {
  const data = sheetData(api);
  const heights: Record<number, number> = {};
  for (let r = sel.row[0]; r <= sel.row[1]; r++) {
    let h = 19;
    for (const cell of data[r] || []) {
      if (!cell || cell.mc?.rs > 1) continue;
      const lines = cellText(cell).split('\n').length;
      const px = Math.round(((Number(cell.fs) || 10) * 4) / 3);
      h = Math.max(h, Math.ceil(lines * px * 1.4) + 6);
    }
    heights[r] = Math.min(400, h);
  }
  api.setRowHeight(heights, {}, true);
  relayout();
  return 'Row height fitted to the text';
};

const fmt = (attr: string, value: any, msg: string): Action => (api, sel) => {
  api.setCellFormatByRange(attr, value, sel);
  return msg;
};
const toggle = (attr: string, msg: string): Action => (api, sel) => {
  const first = sheetData(api)[sel.row[0]]?.[sel.column[0]];
  api.setCellFormatByRange(attr, first?.[attr] === 1 || first?.[attr] === '1' ? 0 : 1, sel);
  return msg;
};
const merge = (type: string, center: boolean, msg: string): Action => (api, sel) => {
  if (sel.row[0] === sel.row[1] && sel.column[0] === sel.column[1]) return 'Select more than one cell to merge';
  api.mergeCells([sel], type);
  if (center) api.setCellFormatByRange('ht', 0, { row: [sel.row[0], sel.row[0]], column: [sel.column[0], sel.column[0]] });
  return msg;
};

const autoSum: Action = (api, sel) => {
  const data = sheetData(api);
  const r = sel.row[0];
  const c = sel.column[0];
  const isNum = (cell: any) => cell && cell.v !== '' && cell.v != null && !isNaN(Number(cell.v));
  let top = r - 1;
  while (top >= 0 && isNum(data[top]?.[c])) top--;
  let formula = '';
  if (top < r - 1) formula = `=SUM(${colLetters(c)}${top + 2}:${colLetters(c)}${r})`;
  else {
    let left = c - 1;
    while (left >= 0 && isNum(data[r]?.[left])) left--;
    if (left < c - 1) formula = `=SUM(${colLetters(left + 1)}${r + 1}:${colLetters(c - 1)}${r + 1})`;
  }
  if (!formula) return 'No numbers above or to the left to add up';
  api.setCellValue(r, c, formula);
  return 'AutoSum added';
};

const TIPS: Record<string, Node> = {
  H: {
    label: 'Home',
    next: {
      O: {
        label: 'Format',
        next: {
          I: { label: 'AutoFit column width', run: autofitColumns },
          A: { label: 'AutoFit row height', run: autofitRows },
        },
      },
      M: {
        label: 'Merge',
        next: {
          C: { label: 'Merge & Center', run: merge('merge-all', true, 'Merged and centred') },
          M: { label: 'Merge cells', run: merge('merge-all', false, 'Cells merged') },
          A: { label: 'Merge across', run: merge('merge-horizontal', false, 'Merged across') },
          U: {
            label: 'Unmerge cells',
            run: (api, sel) => {
              api.cancelMerge([sel]);
              return 'Cells unmerged';
            },
          },
        },
      },
      A: {
        label: 'Align',
        next: {
          L: { label: 'Align left', run: fmt('ht', 1, 'Aligned left') },
          C: { label: 'Center', run: fmt('ht', 0, 'Centred') },
          R: { label: 'Align right', run: fmt('ht', 2, 'Aligned right') },
          T: { label: 'Top', run: fmt('vt', 1, 'Aligned to top') },
          M: { label: 'Middle', run: fmt('vt', 0, 'Aligned to middle') },
          B: { label: 'Bottom', run: fmt('vt', 2, 'Aligned to bottom') },
        },
      },
      W: {
        label: 'Wrap text',
        run: (api, sel) => {
          const first = sheetData(api)[sel.row[0]]?.[sel.column[0]];
          api.setCellFormatByRange('tb', String(first?.tb) === '2' ? '1' : '2', sel);
          return 'Wrap text changed';
        },
      },
      '1': { label: 'Bold', run: toggle('bl', 'Bold changed') },
      '2': { label: 'Italic', run: toggle('it', 'Italic changed') },
      '3': { label: 'Underline', run: toggle('un', 'Underline changed') },
      I: {
        label: 'Insert',
        next: {
          R: {
            label: 'Insert sheet rows',
            run: (api, sel) => {
              api.insertRowOrColumn('row', sel.row[0], sel.row[1] - sel.row[0] + 1, 'lefttop');
              return 'Rows inserted';
            },
          },
          C: {
            label: 'Insert sheet columns',
            run: (api, sel) => {
              api.insertRowOrColumn('column', sel.column[0], sel.column[1] - sel.column[0] + 1, 'lefttop');
              return 'Columns inserted';
            },
          },
        },
      },
      D: {
        label: 'Delete',
        next: {
          R: {
            label: 'Delete sheet rows',
            run: (api, sel) => {
              api.deleteRowOrColumn('row', sel.row[0], sel.row[1]);
              return 'Rows deleted';
            },
          },
          C: {
            label: 'Delete sheet columns',
            run: (api, sel) => {
              api.deleteRowOrColumn('column', sel.column[0], sel.column[1]);
              return 'Columns deleted';
            },
          },
        },
      },
      U: { label: 'AutoSum', run: autoSum },
    },
  },
};

/** Splits copied text (tabs between cells, new lines between rows, Excel quoting) into rows. */
export const parseClipboardText = (text: string): string[][] => {
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let quoted = false;
  const s = text.replace(/\r\n?/g, '\n').replace(/\n$/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"' && cur === '') quoted = true;
    else if (ch === '\t') {
      row.push(cur);
      cur = '';
    } else if (ch === '\n') {
      row.push(cur);
      rows.push(row);
      row = [];
      cur = '';
    } else cur += ch;
  }
  row.push(cur);
  rows.push(row);
  const width = Math.max(...rows.map((r) => r.length));
  return rows.map((r) => (r.length < width ? [...r, ...Array(width - r.length).fill('')] : r));
};

const isEditing = (root: HTMLElement) => {
  const box = root.querySelector('.luckysheet-input-box') as HTMLElement | null;
  if (box && box.style.zIndex === '19') return true;
  const a = document.activeElement as HTMLElement | null;
  return !!a && !!a.closest?.('.fortune-fx-input, .fortune-sheet-overlay .fortune-fx-input-container');
};

const firstRange = (api: Api): Range | null => {
  try {
    const s = api.getSelection?.();
    const r = s?.[s.length - 1];
    return r ? { row: [r.row[0], r.row[1]], column: [r.column[0], r.column[1]] } : null;
  } catch {
    return null;
  }
};

const valueOf = (v: string) => (v !== '' && /^-?\d+(\.\d+)?$/.test(v.trim()) && v.trim().length < 16 ? Number(v.trim()) : v);

/** Writes a block of values starting at the top-left of the selection, growing the sheet if needed. */
const writeBlock = (api: Api, at: Range, block: any[][]) => {
  const h = block.length;
  const w = block[0]?.length || 0;
  if (!h || !w) return;
  const data = sheetData(api);
  const needRows = at.row[0] + h - data.length;
  const needCols = at.column[0] + w - (data[0]?.length || 0);
  if (needRows > 0) api.insertRowOrColumn('row', data.length - 1, needRows, 'rightbottom');
  if (needCols > 0) api.insertRowOrColumn('column', (data[0]?.length || 1) - 1, needCols, 'rightbottom');
  api.setCellValuesByRange(block, { row: [at.row[0], at.row[0] + h - 1], column: [at.column[0], at.column[0] + w - 1] });
  // No api.setSelection here: FortuneSheet keeps the range object in state, freezes it, and crashes the grid
  // when the selection producer runs again ("Cannot assign to read only property 'row'").
};

/**
 * Attaches the Excel habits to the element holding the grid. `apiRef` is the Workbook ref.
 * Returns the key tip being typed (for the on-screen hint) and the last message.
 */
export const useExcelKeys = (
  hostRef: React.RefObject<HTMLElement>,
  apiRef: React.MutableRefObject<any>,
  enabled: boolean,
  onMessage: (msg: string) => void
) => {
  const [tip, setTip] = useState<KeyTip>(null);
  const tipRef = useRef<{ path: string; node: Record<string, Node> } | null>(null);
  const clip = useRef<{ range: Range; cut: boolean; sheet: string | undefined } | null>(null);
  const altAlone = useRef(false);
  const synthetic = useRef(false);
  const msgRef = useRef(onMessage);
  msgRef.current = onMessage;

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !enabled) return;

    const showTip = (path: string, node: Record<string, Node> | null) => {
      tipRef.current = node ? { path, node } : null;
      setTip(node ? { path, options: Object.entries(node).map(([key, n]) => ({ key, label: n.label })) } : null);
    };

    /** Escape on the grid drops the dashed copy marquee (and closes a cell editor). */
    const pressEscape = () => {
      const target = host.querySelector('.luckysheet-cell-input') || host;
      synthetic.current = true;
      target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
      synthetic.current = false;
    };

    const runTip = (n: Node) => {
      const api = apiRef.current;
      const sel = api && firstRange(api);
      if (!api || !sel || !n.run) return;
      try {
        const msg = n.run(api, sel);
        if (msg) msgRef.current(msg);
      } catch (err) {
        console.warn('[ExcelView] shortcut failed', err);
        msgRef.current('That shortcut could not be applied here');
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (synthetic.current) return;
      const api = apiRef.current;
      if (!api) return;
      const editing = isEditing(host);
      const key = e.key;

      // Key tips in progress: letters walk the menu, anything else leaves it
      if (tipRef.current) {
        if (key === 'Alt' || key === 'Shift') {
          e.preventDefault();
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        const n = tipRef.current.node[key.toUpperCase()];
        if (key === 'Escape' || !n) {
          showTip('', null);
          return;
        }
        if (n.next) showTip(`${tipRef.current.path} ${key.toUpperCase()}`.trim(), n.next);
        else {
          showTip('', null);
          runTip(n);
        }
        return;
      }

      if (key === 'Alt') {
        altAlone.current = !e.ctrlKey && !e.shiftKey && !e.metaKey;
        if (!editing) e.preventDefault();
        return;
      }
      altAlone.current = false;

      if (e.altKey && !e.ctrlKey && !e.metaKey && !editing) {
        if (key === '=') {
          e.preventDefault();
          e.stopPropagation();
          runTip({ label: 'AutoSum', run: autoSum });
          return;
        }
        const n = TIPS[key.toUpperCase()];
        if (n?.next) {
          e.preventDefault();
          e.stopPropagation();
          showTip(key.toUpperCase(), n.next);
          return;
        }
      }

      if ((e.ctrlKey || e.metaKey) && !e.altKey && !editing) {
        const k = key.toLowerCase();
        if (k === 'c' || k === 'x') {
          const range = firstRange(api);
          let sheet: string | undefined;
          try {
            sheet = api.getSheet()?.id;
          } catch {
            /* ignore */
          }
          clip.current = range ? { range, cut: k === 'x', sheet } : null;
        }
        return;
      }

      if (key === 'Escape') {
        clip.current = null;
        return;
      }

      // Enter after Copy / Cut pastes into the selection, as in Excel
      if (key === 'Enter' && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && !editing && clip.current) {
        const c = clip.current;
        const at = firstRange(api);
        let sheet: string | undefined;
        try {
          sheet = api.getSheet()?.id;
        } catch {
          /* ignore */
        }
        if (!at || sheet !== c.sheet) return;
        e.preventDefault();
        e.stopPropagation();
        try {
          const cells: any[][] = api.getCellsByRange(c.range) || [];
          const block = cells.map((row) =>
            row.map((cell) => {
              if (!cell) return '';
              const { mc, ...rest } = cell;
              return Object.keys(rest).length ? rest : '';
            })
          );
          const h = c.range.row[1] - c.range.row[0] + 1;
          const w = c.range.column[1] - c.range.column[0] + 1;
          writeBlock(api, at, block);
          if (c.cut) {
            const inDest = (r: number, col: number) => r >= at.row[0] && r < at.row[0] + h && col >= at.column[0] && col < at.column[0] + w;
            for (let r = c.range.row[0]; r <= c.range.row[1]; r++)
              for (let col = c.range.column[0]; col <= c.range.column[1]; col++) if (!inDest(r, col)) api.clearCell(r, col);
          }
          clip.current = null;
          setTimeout(pressEscape, 0);
        } catch (err) {
          console.warn('[ExcelView] Enter-paste failed', err);
          msgRef.current('Could not paste here (the area may have merged cells)');
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Alt' && altAlone.current && !tipRef.current) {
        e.preventDefault();
        altAlone.current = false;
        if (!isEditing(host)) showTip('', TIPS);
      }
    };

    const onPaste = (e: ClipboardEvent) => {
      const api = apiRef.current;
      const cd = e.clipboardData;
      if (!api || !cd) return;
      const editing = isEditing(host);
      const html = cd.getData('text/html');
      const text = cd.getData('text/plain');
      const fromGrid = html.includes('fortune-copy-action');

      if (!fromGrid && text) {
        const block = parseClipboardText(text);
        const many = block.length > 1 || (block[0]?.length || 0) > 1;
        // Typing in a cell: several rows / columns go over the cells, not into this one cell.
        // Not typing: plain text (no table) is pasted here, so uneven rows are not dropped.
        if ((editing && many) || (!editing && !html && block.length > 1)) {
          e.preventDefault();
          e.stopPropagation();
          if (editing) pressEscape();
          setTimeout(() => {
            const at = firstRange(api);
            if (!at) return;
            try {
              writeBlock(api, at, block.map((r) => r.map(valueOf)));
            } catch (err) {
              console.warn('[ExcelView] paste failed', err);
              msgRef.current('Could not paste here (the area may have merged cells)');
            }
          }, 30);
          return;
        }
      }
      // After a Cut is pasted the source is moved: drop the marquee
      if (clip.current?.cut) {
        clip.current = null;
        setTimeout(pressEscape, 60);
      }
    };

    const onBlur = () => {
      altAlone.current = false;
    };

    host.addEventListener('keydown', onKeyDown, true);
    host.addEventListener('keyup', onKeyUp, true);
    host.addEventListener('paste', onPaste, true);
    window.addEventListener('blur', onBlur);
    return () => {
      host.removeEventListener('keydown', onKeyDown, true);
      host.removeEventListener('keyup', onKeyUp, true);
      host.removeEventListener('paste', onPaste, true);
      window.removeEventListener('blur', onBlur);
    };
  }, [hostRef, apiRef, enabled]);

  return { tip, closeTip: () => ((tipRef.current = null), setTip(null)) };
};

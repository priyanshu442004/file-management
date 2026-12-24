import React, { Suspense, lazy, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Plus,
  Loader2,
  ChevronLeft,
  ChevronRight,
  Paperclip,
  FileSpreadsheet,
  FileText,
  Trash2,
  GripVertical,
  Info,
  Search,
  ListPlus,
  CheckCircle2,
  AlertCircle,
  BookOpen,
  ChevronDown,
  PanelRightOpen,
  Table2,
  Save,
} from 'lucide-react';
import api from '../services/api';
import { useAuth } from '../context/AuthContext';
import { canRemove, canEditPredefined } from '@shared/types';
import { ConfirmDialog } from './ContextMenu';
import { useStoredSizes } from './ColumnResize';
import { numberOf, showCalc, showNumber, toNumber } from '../utils/tableCalc';
import { AttachmentPreview } from './AttachmentPreview';
import { WordEditor } from './WordEditor';
import { exportDocx, importDocx } from '../utils/docx';
import { uploadAttachment, formatSize, fetchAttachmentBlob, isExcelName, isWordName, MAX_ATTACHMENT_BYTES } from '../utils/attachments';

const ExcelView = lazy(() => import('./ExcelView'));

/**
 * An Excel checklist filled in as tables (client feedback, 16 and 24 Dec 2026).
 * Each page is one sheet of the original file. Every entry is a block whose columns are laid out in
 * a grid that wraps to the width of the screen, so nothing is reached by scrolling sideways.
 * Each cell can hold its own files: Excel and Word files open in the Excel / Word editors and can
 * be changed and saved there.
 * Changes save on their own a moment after typing stops.
 */

type Column = {
  key: string;
  ref: string;
  label: string;
  help?: string;
  group?: string;
  subgroup?: string;
  lead?: string;
  kind: 'choice' | 'text' | 'date';
  choices?: string[];
  comment?: string;
  /** printed parts of a line: its serial number or short name, and its main text */
  role?: 'label' | 'main' | 'serial';
  num?: boolean;
  /** worked out from other columns: "{c4}-{c5}" */
  calc?: string;
  pct?: boolean;
  /** has a total at the end of the page */
  sum?: boolean;
  /** filled by the app, not typed */
  fixed?: boolean;
};
/** a: chosen answer, t: text or date, x: further values added to the same cell */
type Cell = { a?: string; t?: string; x?: string[] };
type Att = {
  attachment_id: number;
  file_name: string;
  file_size?: number | null;
  mime_type?: string | null;
  uploaded_by?: number;
  cell_key?: string | null;
  work_updated_at?: string | null;
  uploader?: { name: string } | null;
};
type Row = {
  row_id: number;
  sort: number;
  /** answers by column; _s section heading, _p printed in the workbook, _d the workbook's own values */
  cells: Record<string, any>;
  created_by?: number | null;
  created_by_name?: string | null;
  created_at?: string;
  updated_at?: string;
  attachments: Att[];
};
type Table = { table_id: number; name: string; intro: string[]; columns: Column[]; rows: Row[]; row_count?: number; rows_pending?: boolean };

const pageSizeOf = (t?: Table) => (t?.columns.some(isHead) ? 25 : 10);
const CHOICE_STYLE: Record<string, string> = {
  Yes: 'bg-emerald-600 text-white border-emerald-600',
  No: 'bg-rose-500 text-white border-rose-500',
};
const MAX_EXTRA = 20;
const NO_SECTION = 'General';
const ALL_SECTIONS = -1;
const GAP = 16;
const isHead = (c: Column) => !!c.role;
const canFill = (c: Column) => !c.role && !c.calc && !c.fixed;
const sentence = (s?: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : '');

const dateText = (v: string) => {
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? v : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};
const isAnswered = (c: Column, cell?: Cell) => !!(c.kind === 'choice' ? cell?.a : cell?.t?.trim() || cell?.x?.some((v) => v.trim()));

const gzip = async (text: string): Promise<Blob> => new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).blob();
const gunzip = async (buf: ArrayBuffer): Promise<string> => new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).text();

// ---------------------------------------------------------------------------------------------
// One cell editor (used in the table and in the entry form)
// ---------------------------------------------------------------------------------------------
/** A text box that grows with its text. Its corner drags both ways: down for height, sideways for the column. */
const StretchText: React.FC<{
  value: string;
  placeholder: string;
  label: string;
  large?: boolean;
  num?: boolean;
  autoFocus?: boolean;
  height?: number;
  onHeight?: (px: number | null) => void;
  /** current column width, when the corner may also widen the column */
  width?: number;
  onWidth?: (px: number | null) => void;
  onChange: (v: string) => void;
}> = ({ value, placeholder, label, large, num, autoFocus, height, onHeight, width, onWidth, onChange }) => {
  const ref = useRef<HTMLTextAreaElement>(null);
  const drag = useRef<{ x: number; y: number; h: number; w: number } | null>(null);
  const [typing, setTyping] = useState(false);
  const minH = large && !num ? 64 : 38;
  const shown = num && !typing && toNumber(value) !== null ? showNumber(toNumber(value)) : value;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (height) {
      el.style.height = `${height}px`;
      return;
    }
    el.style.height = 'auto';
    el.style.height = `${Math.max(minH, Math.min(large ? 320 : 180, el.scrollHeight + 2))}px`;
  }, [value, large, height, width, minH]);
  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="relative">
      <textarea
        ref={ref}
        rows={1}
        aria-label={label}
        value={shown}
        inputMode={num ? 'decimal' : undefined}
        placeholder={placeholder}
        onFocus={() => setTyping(true)}
        onBlur={() => setTyping(false)}
        onChange={(e) => onChange(e.target.value)}
        className={`${num ? 'text-right tabular-nums' : ''} block w-full resize-none rounded-lg border border-slate-300 bg-white px-3 py-2 pr-4 text-[14px] leading-snug text-slate-900 placeholder:text-slate-400 hover:border-slate-300 focus:border-sheet-500 focus:ring-2 focus:ring-sheet-100 focus:outline-none`}
      />
      <span
        aria-hidden="true"
        data-stretch
        title="Drag down for height, sideways for width. Double-click to reset."
        style={{ touchAction: 'none' }}
        onPointerDown={(e) => {
          if (e.button !== 0 || !ref.current) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, y: e.clientY, h: ref.current.offsetHeight, w: width || 0 };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const dy = e.clientY - d.y;
          const dx = e.clientX - d.x;
          if (Math.abs(dy) > 2) onHeight?.(Math.max(minH, Math.min(600, d.h + dy)));
          if (d.w && Math.abs(dx) > 2) onWidth?.(Math.max(140, Math.min(2400, d.w + dx)));
        }}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
        onDoubleClick={() => {
          onHeight?.(null);
          onWidth?.(null);
        }}
        className="absolute bottom-0 right-0 h-4 w-4 cursor-nwse-resize text-slate-400 hover:text-sheet-600"
      >
        <svg viewBox="0 0 16 16" className="h-full w-full" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
          <path d="M12.5 6.5l-6 6M12.5 10l-2.5 2.5" />
        </svg>
      </span>
    </div>
  );
};

type CellProps = {
  col: Column;
  cell?: Cell;
  files: Att[];
  uploading?: number;
  large?: boolean;
  /** heights the team gave to the boxes of this cell, by box number */
  heights?: (number | undefined)[];
  onHeight?: (box: number, px: number | null) => void;
  width?: number;
  onWidth?: (px: number | null) => void;
  canRemoveFile: (a: Att) => boolean;
  onChange: (key: string, next: Cell | null) => void;
  onAttach: (key: string) => void;
  onOpenFile: (a: Att) => void;
  onRemoveFile: (a: Att) => void;
};

const iconBtn = 'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-500 hover:bg-sheet-50 hover:text-sheet-700 disabled:opacity-30 cursor-pointer';

const CellEditor: React.FC<CellProps> = memo(
  ({ col, cell, files, uploading, large, heights, onHeight, width, onWidth, canRemoveFile, onChange, onAttach, onOpenFile, onRemoveFile }) => {
    const [focusBox, setFocusBox] = useState<number | null>(null);
    const name = [col.ref !== col.label ? col.ref : '', col.label].filter(Boolean).join(' ');
    const extras = cell?.x || [];
    const commit = (next: Cell) => {
      if (!next.a) delete next.a;
      if (!next.t) delete next.t;
      if (!next.x?.length) delete next.x;
      onChange(col.key, Object.keys(next).length ? next : null);
    };
    const values = [cell?.t || '', ...extras];
    const setValue = (i: number, v: string) => {
      if (i === 0) commit({ ...(cell || {}), t: v });
      else commit({ ...(cell || {}), x: extras.map((e, k) => (k === i - 1 ? v : e)) });
    };
    const removeValue = (i: number) => {
      const left = values.filter((_, k) => k !== i);
      onHeight?.(i, null);
      commit({ ...(cell || {}), t: left[0], x: left.slice(1) });
    };
    const addValue = () => {
      setFocusBox(values.length);
      commit({ ...(cell || {}), x: [...extras, ''] });
    };
    const tools = (
      <span className="ml-auto inline-flex shrink-0 items-center">
        <button type="button" onClick={addValue} disabled={extras.length >= MAX_EXTRA} title="Add another value" aria-label={`Add another value to ${name}`} className={iconBtn}>
          <Plus className="w-4 h-4" />
        </button>
        {uploading !== undefined ? (
          <span className="inline-flex items-center gap-1 px-1 text-[11px] text-sheet-700">
            <Loader2 className="w-3 h-3 animate-spin" /> {uploading}%
          </span>
        ) : (
          <button type="button" onClick={() => onAttach(col.key)} title="Attach a file" aria-label={`Attach a file to ${name}`} className={iconBtn}>
            <Paperclip className="w-3.5 h-3.5" />
          </button>
        )}
      </span>
    );
    const box = (v: string, i: number) =>
      col.kind === 'date' ? (
        <input
          type="date"
          aria-label={i ? `${name}, value ${i + 1}` : name}
          value={v}
          onChange={(e) => setValue(i, e.target.value)}
          className="w-full h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-[14px] text-slate-900 hover:border-slate-400 focus:border-sheet-400 focus:ring-2 focus:ring-sheet-100 focus:outline-none"
        />
      ) : (
        <StretchText
          label={`${name}${col.kind === 'choice' ? ' – comments' : ''}${i ? `, value ${i + 1}` : ''}`}
          value={v}
          large={large}
          num={col.num && col.kind !== 'choice'}
          autoFocus={focusBox === i}
          height={heights?.[i]}
          onHeight={onHeight && ((px) => onHeight(i, px))}
          width={width}
          onWidth={onWidth}
          placeholder={i ? `Value ${i + 1}` : col.kind === 'choice' ? (col.comment ? sentence(col.comment) : 'Comments') : col.num ? '0' : 'Type here'}
          onChange={(t) => setValue(i, t)}
        />
      );
    return (
      <div className="flex flex-col gap-1.5">
        {col.kind === 'choice' && (
          <div className="flex items-center">
            <div className="flex flex-wrap gap-1" role="radiogroup" aria-label={name}>
              {(col.choices || ['Yes', 'No', 'N.A.']).map((ch) => {
                const on = cell?.a === ch;
                return (
                  <button
                    key={ch}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => commit({ ...(cell || {}), a: on ? undefined : ch })}
                    title={on ? 'Click again to clear' : undefined}
                    className={`h-8 px-3 rounded-lg border text-[13px] font-semibold transition-colors cursor-pointer ${
                      on ? CHOICE_STYLE[ch] || 'bg-slate-600 text-white border-slate-600' : 'bg-white text-slate-600 border-slate-200 hover:border-sheet-300 hover:text-sheet-700'
                    }`}
                  >
                    {ch}
                  </button>
                );
              })}
            </div>
            {tools}
          </div>
        )}
        {values.map((v, i) => (
          <div key={i} className="flex items-start gap-1">
            <div className="min-w-0 flex-1">{box(v, i)}</div>
            {i > 0 ? (
              <button type="button" onClick={() => removeValue(i)} title="Remove this value" aria-label={`Remove value ${i + 1} of ${name}`} className={`${iconBtn} mt-[3px] hover:text-rose-600`}>
                <X className="w-3.5 h-3.5" />
              </button>
            ) : (
              col.kind !== 'choice' && <span className="mt-[3px]">{tools}</span>
            )}
          </div>
        ))}
        {files.length > 0 && (
          <div className="flex flex-wrap items-center gap-1">
            {files.map((a) => {
              const Icon = isExcelName(a.file_name) ? FileSpreadsheet : isWordName(a.file_name) ? FileText : Paperclip;
              return (
                <span key={a.attachment_id} className="inline-flex max-w-full items-center gap-1 rounded-md border border-slate-200 bg-slate-50 pl-1.5 pr-0.5 py-0.5 text-[12px] text-slate-700">
                  <button
                    type="button"
                    onClick={() => onOpenFile(a)}
                    title={`Open ${a.file_name}${a.work_updated_at ? ' (has saved changes)' : ''}`}
                    className="inline-flex min-w-0 items-center gap-1 hover:text-sheet-700 cursor-pointer"
                  >
                    <Icon className={`w-3.5 h-3.5 shrink-0 ${isExcelName(a.file_name) ? 'text-sheet-600' : isWordName(a.file_name) ? 'text-blue-600' : 'text-slate-400'}`} />
                    <span className="truncate max-w-[180px]">{a.file_name}</span>
                    {a.work_updated_at && <span className="w-1.5 h-1.5 rounded-full bg-sheet-500 shrink-0" />}
                  </button>
                  {canRemoveFile(a) && (
                    <button type="button" onClick={() => onRemoveFile(a)} aria-label={`Remove ${a.file_name}`} title="Remove file" className="p-0.5 rounded text-slate-400 hover:text-rose-600 cursor-pointer">
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </span>
              );
            })}
          </div>
        )}
      </div>
    );
  }
);

// ---------------------------------------------------------------------------------------------
// Word file attached to a cell: edited in the Word editor, saved beside the original upload
// ---------------------------------------------------------------------------------------------
const AttachmentWordEditor: React.FC<{
  att: Att;
  clientName: string;
  pointName: string;
  onClose: () => void;
  onSaved: (a: Att, statusChanged: boolean) => void;
  onToast: (type: 'success' | 'error', m: string) => void;
}> = ({ att, clientName, pointName, onClose, onSaved, onToast }) => {
  const [html, setHtml] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const current = useRef('');
  const baseline = useRef('');
  const [, force] = useState(0);

  useEffect(() => {
    (async () => {
      try {
        const res = await api.get(`/sub-items/attachments/${att.attachment_id}/working-copy`, {
          responseType: 'arraybuffer',
          validateStatus: (s) => s === 200 || s === 204,
        });
        let h = '';
        if (res.status === 200) h = await gunzip(res.data);
        else h = await importDocx(new File([await fetchAttachmentBlob(att.attachment_id)], att.file_name));
        current.current = h;
        baseline.current = h;
        setHtml(h);
      } catch {
        setError('Could not open this Word file. You can still download it.');
      }
    })();
  }, [att.attachment_id, att.file_name]);

  const dirty = html !== null && current.current !== baseline.current;
  const save = async () => {
    setSaving(true);
    try {
      const body = await gzip(current.current);
      const res = (await api.put(`/sub-items/attachments/${att.attachment_id}/working-copy`, body, { headers: { 'Content-Type': 'application/octet-stream' } })).data;
      baseline.current = current.current;
      force((n) => n + 1);
      onSaved({ ...att, work_updated_at: res.data?.work_updated_at || new Date().toISOString() }, !!res.status_changed);
      onToast('success', 'Word file saved.');
    } catch (e: any) {
      onToast('error', e?.response?.data?.error || 'Could not save the Word file.');
    } finally {
      setSaving(false);
    }
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (!saving && html !== null) save();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });
  const close = () => (current.current !== baseline.current ? setConfirm(true) : onClose());
  const download = async () => {
    try {
      await exportDocx({ title: clientName, subtitle: pointName, sections: [{ html: current.current }], fileName: att.file_name.replace(/\.[^.]+$/, '') });
    } catch {
      onToast('error', 'Could not create the Word file.');
    }
  };

  if (html === null)
    return createPortal(
      <div className="fixed inset-0 z-[90] bg-white flex flex-col items-center justify-center gap-3 text-sm text-slate-500">
        {error ? (
          <>
            <AlertCircle className="w-8 h-8 text-rose-500" />
            <p>{error}</p>
            <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold hover:bg-slate-50 cursor-pointer">
              Close
            </button>
          </>
        ) : (
          <span className="inline-flex items-center gap-2">
            <Loader2 className="w-5 h-5 animate-spin text-blue-600" /> Opening Word file...
          </span>
        )}
      </div>,
      document.body
    );

  return (
    <>
      <WordEditor
        title={clientName}
        subtitle={att.file_name}
        fields={[{ key: 'body', label: att.file_name.replace(/\.[^.]+$/, ''), value: html, editable: true, main: true }]}
        busy={saving}
        dirty={dirty}
        info={
          att.work_updated_at
            ? `Attached Word file · last saved ${new Date(att.work_updated_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}`
            : 'Attached Word file · the original upload stays as it was'
        }
        onChange={(v) => {
          current.current = v.body ?? '';
          force((n) => n + 1);
        }}
        onClose={close}
        onDownload={download}
        actions={
          <button
            type="button"
            disabled={saving}
            title="Save (Ctrl + S)"
            onClick={save}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-white text-[#2b579a] text-xs font-bold hover:bg-blue-50 disabled:opacity-50 cursor-pointer shadow-sm"
          >
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />} Save
          </button>
        }
      />
      <ConfirmDialog
        open={confirm}
        title="Close without saving?"
        message="Your changes to this Word file are not saved."
        confirmLabel="Discard changes"
        danger
        onCancel={() => setConfirm(false)}
        onConfirm={() => {
          setConfirm(false);
          onClose();
        }}
      />
    </>
  );
};

// ---------------------------------------------------------------------------------------------
// The table window
// ---------------------------------------------------------------------------------------------
export const ChecklistTableView: React.FC<{
  sub: any;
  clientName: string;
  onClose: () => void;
  /** the point's status may have changed (a reviewed point that is edited again) */
  onChanged: () => void;
  onToast: (type: 'success' | 'error', message: string) => void;
  /** the library file could not be read as tables: open the spreadsheet instead */
  onNotTable?: () => void;
  /** opens the Excel copy this checklist was kept in before it became tables */
  onOpenWorkbook?: () => void;
}> = ({ sub, clientName, onClose, onChanged, onToast, onNotTable, onOpenWorkbook }) => {
  const { user } = useAuth();
  const [tables, setTables] = useState<Table[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pageIdx, setPageIdx] = useState(0);
  const [rowPage, setRowPage] = useState(0);
  const [showGuide, setShowGuide] = useState<boolean | null>(null);
  const [sectionOf, setSectionOf] = useState<Record<number, number>>({});
  const [focusRow, setFocusRow] = useState<number | null>(null);
  const [formRow, setFormRow] = useState<number | null>(null);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [adding, setAdding] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<Row | null>(null);
  const [confirmRemoveFile, setConfirmRemoveFile] = useState<Att | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const [uploading, setUploading] = useState<Record<string, number>>({});
  const [openFile, setOpenFile] = useState<{ att: Att; kind: 'excel' | 'word' | 'other' } | null>(null);
  const [hasWorkbook, setHasWorkbook] = useState(false);
  const [part, setPart] = useState('');
  const [find, setFind] = useState('');
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [pageFind, setPageFind] = useState('');
  const [pageError, setPageError] = useState(false);
  const [drag, setDrag] = useState<{ id: number; over: number | null; pos: 'before' | 'after' } | null>(null);
  const pending = useRef(new Map<number, Record<string, Cell | null>>());
  const timers = useRef(new Map<number, any>());
  const inFlight = useRef(0);
  const statusDirty = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const attachTarget = useRef<{ rowId: number; key: string } | null>(null);
  const pointName = String(sub.description || 'Checklist').replace(/<[^>]*>/g, '');

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const data = (await api.get(`/sub-items/${sub.sub_id}/tables`)).data.data;
      setTables(data.tables);
      setHasWorkbook(!!data.has_workbook);
    } catch (e: any) {
      if (e?.response?.data?.code === 'NOT_A_TABLE' && onNotTable) return onNotTable();
      setLoadError(e?.response?.data?.error || 'Could not open this checklist.');
    }
  }, [sub.sub_id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const table = tables?.[pageIdx];
  const rows = table?.rows || [];
  const PAGE_SIZE = pageSizeOf(table);
  const register = !!table?.columns.some(isHead);

  // Large workbooks send the entries of a page when it is opened
  const loadPage = useCallback(
    async (id: number) => {
      setPageError(false);
      try {
        const got = (await api.get(`/sub-items/${sub.sub_id}/tables?page=${id}`)).data.data.tables[0];
        setTables((ts) => ts && ts.map((t) => (t.table_id === id ? { ...t, ...got, rows_pending: false } : t)));
      } catch {
        setPageError(true);
      }
    },
    [sub.sub_id]
  );
  const pendingId = table?.rows_pending ? table.table_id : 0;
  useEffect(() => {
    if (pendingId) loadPage(pendingId);
  }, [pendingId, loadPage]);

  /** The section heading each entry sits under; an entry added by the team belongs to the one above it. */
  const partOf = useMemo(() => {
    const out = new Map<number, string>();
    let now = '';
    rows.forEach((r) => {
      if (r.cells._s) now = String(r.cells._s);
      else if (r.cells._p) now = '';
      out.set(r.row_id, now);
    });
    return out;
  }, [rows]);
  const parts = useMemo(() => [...new Set([...partOf.values()].filter(Boolean))], [partOf]);
  const query = find.trim().toLowerCase();
  const visibleRows = useMemo(
    () =>
      rows.filter(
        (r) =>
          (!part || partOf.get(r.row_id) === part) &&
          (!query || (table?.columns || []).some((c) => [r.cells[c.key]?.a, r.cells[c.key]?.t, ...(r.cells[c.key]?.x || [])].some((v) => String(v ?? '').toLowerCase().includes(query)))) &&
          (!onlyOpen || filled(r).done < filled(r).total)
      ),
    [rows, part, query, onlyOpen, partOf, table?.columns] // eslint-disable-line react-hooks/exhaustive-deps
  );
  const narrowed = visibleRows.length !== rows.length;
  const rowPages = Math.max(1, Math.ceil(visibleRows.length / PAGE_SIZE));
  const shownRows = visibleRows.slice(rowPage * PAGE_SIZE, rowPage * PAGE_SIZE + PAGE_SIZE);
  const [widths, setWidth] = useStoredSizes(`auditflow_grid_table_${table?.table_id || 0}`);
  const [boxes, setBox] = useStoredSizes(`auditflow_boxes_table_${table?.table_id || 0}`);

  useEffect(() => {
    if (rowPage > rowPages - 1) setRowPage(rowPages - 1);
  }, [rowPage, rowPages]);

  const goPage = (i: number) => {
    setPageIdx(i);
    setRowPage(0);
    setShowGuide(null);
    setFormRow(null);
    setPart('');
    setFind('');
    setOnlyOpen(false);
    setPageError(false);
    tableBox.current?.scrollTo({ top: 0 });
  };

  // ---- saving -------------------------------------------------------------------------------
  const settle = () => {
    if (inFlight.current === 0 && pending.current.size === 0) setSaveState((s) => (s === 'error' ? s : 'saved'));
  };
  const flushRow = useCallback(async (rowId: number) => {
    clearTimeout(timers.current.get(rowId));
    timers.current.delete(rowId);
    const patch = pending.current.get(rowId);
    if (!patch) return;
    pending.current.delete(rowId);
    inFlight.current += 1;
    setSaveState('saving');
    try {
      const res = (await api.put(`/checklist-table-rows/${rowId}`, { cells: patch })).data;
      if (res.status_changed) statusDirty.current = true;
      setSaveState((s) => (s === 'error' ? 'saving' : s));
    } catch (e: any) {
      // Keep the change so the next save (or Retry) sends it again
      const again = pending.current.get(rowId) || {};
      pending.current.set(rowId, { ...patch, ...again });
      setSaveState('error');
      if (e?.response?.status === 404) onToast('error', 'That entry was deleted by someone else. Reloading.');
    } finally {
      inFlight.current -= 1;
      settle();
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const flushAll = useCallback(async () => {
    await Promise.all(Array.from(pending.current.keys()).map((id) => flushRow(id)));
  }, [flushRow]);

  const changeCell = useCallback(
    (rowId: number, key: string, next: Cell | null) => {
      setTables((ts) =>
        ts
          ? ts.map((t) =>
              t.rows.some((r) => r.row_id === rowId)
                ? {
                    ...t,
                    rows: t.rows.map((r) => {
                      if (r.row_id !== rowId) return r;
                      const cells = { ...r.cells };
                      if (next) cells[key] = next;
                      else delete cells[key];
                      return { ...r, cells };
                    }),
                  }
                : t
            )
          : ts
      );
      const p = pending.current.get(rowId) || {};
      p[key] = next;
      pending.current.set(rowId, p);
      setSaveState('saving');
      clearTimeout(timers.current.get(rowId));
      timers.current.set(
        rowId,
        setTimeout(() => flushRow(rowId), 700)
      );
    },
    [flushRow]
  );

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (pending.current.size || inFlight.current) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', warn);
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && !openFile) {
        e.preventDefault();
        flushAll();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('beforeunload', warn);
      document.removeEventListener('keydown', onKey);
    };
  }, [flushAll, openFile]);

  const close = async () => {
    await flushAll();
    if (pending.current.size) {
      setConfirmClose(true);
      return;
    }
    if (statusDirty.current) onChanged();
    onClose();
  };

  // ---- entries --------------------------------------------------------------------------------
  const addRow = async (after?: Row) => {
    if (!table) return;
    setAdding(true);
    try {
      const res = (await api.post(`/checklist-tables/${table.table_id}/rows`, after ? { after_row_id: after.row_id } : {})).data;
      const row: Row = { ...res.data, attachments: res.data.attachments || [] };
      if (res.status_changed) statusDirty.current = true;
      setTables((ts) => ts && ts.map((t) => (t.table_id === table.table_id ? { ...t, rows: after ? t.rows.flatMap((r) => (r.row_id === after.row_id ? [r, row] : [r])) : [...t.rows, row] } : t)));
      if (!after) {
        setPart('');
        setFind('');
        setOnlyOpen(false);
        setRowPage(Math.floor(rows.length / PAGE_SIZE));
      }
      if (formRow !== null) setFormRow(row.row_id);
      else setFocusRow(row.row_id);
    } catch (e: any) {
      onToast('error', e?.response?.data?.error || 'Could not add an entry.');
    } finally {
      setAdding(false);
    }
  };

  const deleteRow = async (row: Row) => {
    setConfirmDelete(null);
    clearTimeout(timers.current.get(row.row_id));
    pending.current.delete(row.row_id);
    try {
      const res = (await api.delete(`/checklist-table-rows/${row.row_id}`)).data;
      if (res.status_changed) statusDirty.current = true;
      setTables((ts) => ts && ts.map((t) => ({ ...t, rows: t.rows.filter((r) => r.row_id !== row.row_id) })));
      if (formRow === row.row_id) setFormRow(null);
      onToast('success', 'Entry deleted.');
    } catch (e: any) {
      onToast('error', e?.response?.data?.error || 'Could not delete the entry.');
    }
  };

  const moveRow = async (id: number, overId: number, pos: 'before' | 'after') => {
    if (!table || id === overId) return;
    const ids = rows.map((r) => r.row_id).filter((x) => x !== id);
    let at = ids.indexOf(overId);
    if (at < 0) return;
    if (pos === 'after') at += 1;
    ids.splice(at, 0, id);
    const byId = new Map(rows.map((r) => [r.row_id, r]));
    const before = table.rows;
    setTables((ts) => ts && ts.map((t) => (t.table_id === table.table_id ? { ...t, rows: ids.map((x) => byId.get(x)!) } : t)));
    try {
      await api.put(`/checklist-tables/${table.table_id}/row-order`, { order: ids });
    } catch (e: any) {
      setTables((ts) => ts && ts.map((t) => (t.table_id === table.table_id ? { ...t, rows: before } : t)));
      onToast('error', e?.response?.data?.error || 'Could not move the entry.');
    }
  };

  // ---- files ----------------------------------------------------------------------------------
  const attach = useCallback((rowId: number, key: string) => {
    attachTarget.current = { rowId, key };
    fileInput.current?.click();
  }, []);
  const doUpload = async (files: File[]) => {
    const target = attachTarget.current;
    if (!target) return;
    const slot = `${target.rowId}:${target.key}`;
    for (const f of files) {
      if (f.size > MAX_ATTACHMENT_BYTES) {
        onToast('error', `${f.name} is larger than 500 MB.`);
        continue;
      }
      setUploading((u) => ({ ...u, [slot]: 0 }));
      try {
        const att: Att = await uploadAttachment(sub.sub_id, f, (pct) => setUploading((u) => ({ ...u, [slot]: pct })), {
          table_row_id: target.rowId,
          cell_key: target.key,
        });
        if (att) {
          setTables(
            (ts) =>
              ts &&
              ts.map((t) => ({
                ...t,
                rows: t.rows.map((r) => (r.row_id === target.rowId ? { ...r, attachments: [...r.attachments, { ...att, cell_key: target.key }] } : r)),
              }))
          );
        }
        statusDirty.current = true;
        onToast('success', `Attached ${f.name}`);
      } catch (e: any) {
        onToast('error', e?.response?.data?.error || `Could not attach ${f.name}.`);
      }
    }
    setUploading((u) => {
      const n = { ...u };
      delete n[slot];
      return n;
    });
  };
  const removeFile = async (a: Att) => {
    setConfirmRemoveFile(null);
    try {
      await api.delete(`/checklist-table-rows/attachments/${a.attachment_id}`);
      setTables((ts) => ts && ts.map((t) => ({ ...t, rows: t.rows.map((r) => ({ ...r, attachments: r.attachments.filter((x) => x.attachment_id !== a.attachment_id) })) })));
      statusDirty.current = true;
      onToast('success', `Removed ${a.file_name}`);
    } catch (e: any) {
      onToast('error', e?.response?.data?.error || 'Could not remove the file.');
    }
  };
  const patchFile = (a: Att) =>
    setTables((ts) => ts && ts.map((t) => ({ ...t, rows: t.rows.map((r) => ({ ...r, attachments: r.attachments.map((x) => (x.attachment_id === a.attachment_id ? { ...x, ...a } : x)) })) })));
  const openAtt = useCallback((a: Att) => {
    setOpenFile({ att: a, kind: isExcelName(a.file_name) ? 'excel' : isWordName(a.file_name) ? 'word' : 'other' });
  }, []);
  const canRemoveFile = useCallback((a: Att) => a.uploaded_by === user?.user_id || canRemove(user?.role), [user]);
  const canDeleteRow = (r: Row) => r.created_by === user?.user_id || canEditPredefined(user?.role) || canRemove(user?.role);

  // ---- sections: the lettered parts of the sheet (A, B, C ...). One is shown at a time. -----------
  const sections = useMemo(() => {
    const out: { name: string; columns: Column[] }[] = [];
    (table?.columns || []).filter((c) => !isHead(c)).forEach((c) => {
      const name = c.group || NO_SECTION;
      const hit = out.find((x) => x.name === name);
      if (hit) hit.columns.push(c);
      else out.push({ name, columns: [c] });
    });
    return out;
  }, [table?.columns]);
  const canAll = sections.length > 1;
  const sectionIdx = Math.min(sectionOf[table?.table_id || 0] ?? (register && canAll ? ALL_SECTIONS : 0), Math.max(0, sections.length - 1));
  /** What is on show: one section, or all of them one under the other. */
  const shownSections = sectionIdx === ALL_SECTIONS ? sections : sections.slice(sectionIdx, sectionIdx + 1);
  const headCols = (table?.columns || []).filter(isHead);
  const columnMap = useMemo(() => new Map((table?.columns || []).map((c) => [c.key, c])), [table?.columns]);
  const tableBox = useRef<HTMLDivElement>(null);
  const goSection = (i: number) => {
    if (!table) return;
    setSectionOf((m) => ({ ...m, [table.table_id]: i }));
    tableBox.current?.scrollTo({ top: 0 });
    formBox.current?.scrollTo({ top: 0 });
  };
  const formBox = useRef<HTMLDivElement>(null);
  // Width of the list, measured: columns are as many as fit, and the rest go to the next line
  const [listWidth, setListWidth] = useState(0);
  const observer = useRef<ResizeObserver | null>(null);
  const measure = useCallback((el: HTMLDivElement | null) => {
    observer.current?.disconnect();
    if (!el) return;
    observer.current = new ResizeObserver(([e]) => setListWidth(Math.floor(e.contentRect.width)));
    observer.current.observe(el);
  }, []);
  const guideOpen = showGuide ?? (!!tables && rows.length === 0 && !table?.rows_pending && !!table?.intro?.length);

  // A new entry is brought into view with the cursor in its first answer
  useEffect(() => {
    if (focusRow === null) return;
    const tr = tableBox.current?.querySelector(`[data-row="${focusRow}"]`);
    if (!tr) return;
    setFocusRow(null);
    tr.scrollIntoView({ block: 'center' });
    tr.querySelector<HTMLElement>('[role=radio], textarea, input')?.focus({ preventScroll: true });
  }, [focusRow, tables, rowPage]);
  const textOf = (r: Row, c?: Column) => (c ? [r.cells[c.key]?.a, r.cells[c.key]?.t].filter(Boolean).join(' ').trim() : '');
  const nameCol = headCols.find((c) => c.role === 'main') || table?.columns.find((c) => c.kind === 'text' && /name|client|particular/i.test(c.label));
  const entryLabel = (r: Row, i: number) => textOf(r, nameCol) || headCols.map((c) => textOf(r, c)).find(Boolean) || `Line ${i + 1}`;
  function filled(r: Row) {
    // Columns the workbook already answers for this line are not work left to do
    const own = r.cells._d || {};
    const cols = (table?.columns || []).filter((c) => canFill(c) && !(own[c.key] && JSON.stringify(own[c.key]) === JSON.stringify(r.cells[c.key])));
    return { done: cols.filter((c) => isAnswered(c, r.cells[c.key])).length, total: cols.length };
  }

  const formIdx = formRow !== null ? rows.findIndex((r) => r.row_id === formRow) : -1;
  const form = formIdx >= 0 ? rows[formIdx] : null;
  useEffect(() => {
    if (formRow !== null && formIdx < 0) setFormRow(null);
  }, [formRow, formIdx]);

  // ---- render ----------------------------------------------------------------------------------
  const saveBadge =
    saveState === 'saving' ? (
      <span className="inline-flex items-center gap-1.5 text-[12px] text-white/90">
        <Loader2 className="w-3.5 h-3.5 animate-spin" /> Saving...
      </span>
    ) : saveState === 'error' ? (
      <button type="button" onClick={flushAll} className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-amber-200 hover:text-white cursor-pointer">
        <AlertCircle className="w-3.5 h-3.5" /> Not saved — retry
      </button>
    ) : saveState === 'saved' ? (
      <span className="inline-flex items-center gap-1.5 text-[12px] text-white/90">
        <CheckCircle2 className="w-3.5 h-3.5" /> All changes saved
      </span>
    ) : (
      <span className="text-[11px] text-white/80">Changes save on their own</span>
    );

  const ghostBtn =
    'inline-flex h-9 items-center gap-1.5 px-3 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:border-sheet-300 hover:text-sheet-700 disabled:opacity-40 cursor-pointer';
  const primaryBtn =
    'inline-flex h-10 items-center gap-1.5 px-4 rounded-xl bg-sheet-600 text-[13px] font-semibold text-white shadow-sm hover:bg-sheet-700 disabled:opacity-60 cursor-pointer';
  const stepBtn =
    'inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-500 hover:border-sheet-300 hover:text-sheet-700 disabled:opacity-35 disabled:cursor-default cursor-pointer';

  /** Answers given in a section, over the entries passed in. */
  const sectionDone = (cols: Column[], rs: Row[]) => rs.reduce((n, r) => n + cols.filter((c) => canFill(c) && isAnswered(c, r.cells[c.key])).length, 0);

  /** "A. Background information" ... : picks the part of the page shown in the table and in the form. */
  const sectionPicker = (rs: Row[], id: string) =>
    sections.length > 1 && (
      <div className="flex min-w-0 items-center gap-1.5">
        <label htmlFor={id} className="hidden sm:block text-[13px] font-medium text-slate-600">
          Section
        </label>
        <div className="relative min-w-0">
          <select
            id={id}
            value={sectionIdx}
            onChange={(e) => goSection(Number(e.target.value))}
            className="h-10 w-[min(440px,60vw)] appearance-none truncate rounded-xl border border-sheet-200 bg-sheet-50/60 pl-3 pr-9 text-[13px] font-semibold text-sheet-900 hover:border-sheet-400 focus:border-sheet-500 focus:ring-2 focus:ring-sheet-100 focus:outline-none cursor-pointer"
          >
            <option value={ALL_SECTIONS}>All sections</option>
            {sections.map((x, i) => (
              <option key={x.name} value={i}>
                {x.name}
                {rs.length ? ` (${sectionDone(x.columns, rs)}/${x.columns.filter(canFill).length * rs.length})` : ''}
              </option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute right-3 top-3 w-4 h-4 text-slate-500" />
        </div>
        <button type="button" disabled={sectionIdx <= 0} onClick={() => goSection(sectionIdx - 1)} aria-label="Previous section" title="Previous section" className={stepBtn}>
          <ChevronLeft className="w-4 h-4" />
        </button>
        <button type="button" disabled={sectionIdx >= sections.length - 1} onClick={() => goSection(sectionIdx + 1)} aria-label="Next section" title="Next section" className={stepBtn}>
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>
    );

  const cellBoxes = (rowId: number, key: string) => {
    const start = `${rowId}:${key}:`;
    const out: (number | undefined)[] = [];
    for (const k in boxes) if (k.startsWith(start)) out[Number(k.slice(start.length))] = boxes[k];
    return out;
  };

  const manyPages = (tables?.length || 0) > 7;
  const pageButton = (t: Table, i: number, wide?: boolean) => {
    const on = i === pageIdx;
    const n = t.rows_pending ? t.row_count || 0 : t.rows.length;
    return (
      <button
        key={t.table_id}
        type="button"
        role="tab"
        aria-selected={on}
        onClick={() => goPage(i)}
        className={`${wide ? 'w-full text-left' : 'max-w-[320px]'} flex min-h-9 items-center gap-2.5 rounded-xl border px-3 py-1.5 text-[13px] font-medium transition-colors cursor-pointer ${
          on ? 'border-sheet-600 bg-sheet-600 text-white' : wide ? 'border-transparent text-slate-700 hover:bg-sheet-50 hover:text-sheet-800' : 'border-slate-200 bg-white text-slate-700 hover:border-sheet-300 hover:text-sheet-700'
        }`}
      >
        <span className={`w-5 shrink-0 text-center text-[12px] tabular-nums ${on ? 'text-white/80' : 'text-slate-400'}`}>{i + 1}</span>
        <span className="min-w-0 flex-1 truncate" title={t.name}>
          {t.name}
        </span>
        {t.columns.length ? n > 0 && <span className={`shrink-0 text-[12px] tabular-nums ${on ? 'text-white/80' : 'text-slate-400'}`}>{n}</span> : <BookOpen aria-label="Instructions" className={`h-3.5 w-3.5 shrink-0 ${on ? 'text-white/80' : 'text-slate-400'}`} />}
      </button>
    );
  };

  /** Columns of a section, in a grid as wide as the screen allows. */
  const fieldGrid = (r: Row, cols: Column[], width: number) => {
    const min = register ? 210 : 270;
    const fit = Math.max(1, Math.floor((width + GAP) / (min + GAP)));
    const tracks = Math.min(fit, Math.max(1, cols.length));
    const track = (width - GAP * (tracks - 1)) / tracks;
    return (
      <div className="grid gap-x-4 gap-y-5" style={{ gridTemplateColumns: `repeat(${tracks}, minmax(0, 1fr))` }}>
        {cols.map((c, ci) => {
          const span = Math.min(tracks, Math.max(1, widths[c.key] ? Math.round((widths[c.key] + GAP) / (track + GAP)) : 1));
          const above = [c.subgroup, c.lead].filter(Boolean).join(' · ');
          const prev = cols[ci - 1];
          const aboveChanged = above && above !== [prev?.subgroup, prev?.lead].filter(Boolean).join(' · ');
          return (
            <div key={c.key} style={span > 1 ? { gridColumn: `span ${span}` } : undefined} className="flex min-w-0 flex-col">
              {above && <div className={`mb-1 text-[12px] ${aboveChanged ? 'text-slate-600' : 'text-slate-400'}`}>{above}</div>}
              <div className="mb-1.5 flex items-start gap-1.5 text-[13px] leading-snug">
                {c.ref && c.ref !== c.label && <span className="shrink-0 font-semibold text-sheet-700">{c.ref}</span>}
                <span className="min-w-0 break-words font-medium text-slate-800">{c.label}</span>
                {c.help && (
                  <span className="mt-0.5 shrink-0 cursor-help text-slate-400 hover:text-sheet-600" title={c.help}>
                    <Info className="h-3.5 w-3.5" />
                  </span>
                )}
              </div>
              <div>{field(r, c, track * span + GAP * (span - 1))}</div>
            </div>
          );
        })}
      </div>
    );
  };
  const field = (r: Row, c: Column, width?: number, large?: boolean) =>
    c.calc || c.fixed ? (
      <div className={`min-h-[38px] rounded-lg bg-slate-100 px-3 py-2 text-[14px] text-slate-800 ${c.num ? 'text-right tabular-nums' : ''}`} title={c.calc ? 'Worked out from the other columns' : 'Filled by the app'}>
        {(c.calc ? showCalc(c, numberOf(columnMap, r.cells, c.key)) : c.num ? showNumber(numberOf(columnMap, r.cells, c.key)) : textOf(r, c)) || <span className="text-slate-400">–</span>}
      </div>
    ) : (
      <RowCell
        row={r}
        col={c}
        large={large}
        uploading={uploading[`${r.row_id}:${c.key}`]}
        heights={cellBoxes(large ? -r.row_id : r.row_id, c.key)}
        onHeight={(b, px) => setBox(`${large ? -r.row_id : r.row_id}:${c.key}:${b}`, px)}
        width={width}
        onWidth={width ? (px) => setWidth(c.key, px) : undefined}
        canRemoveFile={canRemoveFile}
        onChangeCell={changeCell}
        onAttach={attach}
        onOpenFile={openAtt}
        onRemoveFile={setConfirmRemoveFile}
      />
    );
  const totals = (table?.columns || []).filter((c) => c.sum);

  const view = (
    <div role="dialog" aria-modal="true" aria-label={pointName} className="fixed inset-0 z-[80] bg-slate-50 flex flex-col overflow-hidden">
      {/* Title bar */}
      <div className="shrink-0 flex items-center gap-3 px-3 sm:px-5 py-2.5 text-white bg-sheet-600">
        <Table2 className="w-5 h-5 text-white shrink-0" />
        <div className="min-w-0 flex-1">
          <h3 className="text-[15px] font-bold leading-tight truncate" title={clientName}>
            {clientName}
          </h3>
          <h4 className="text-[11px] font-semibold text-white/85 truncate" title={pointName}>
            {pointName}
          </h4>
        </div>
        <div className="hidden sm:block">{saveBadge}</div>
        {hasWorkbook && onOpenWorkbook && (
          <button type="button" onClick={onOpenWorkbook} title="The Excel copy your team had saved before this checklist became tables (read only)" className="hidden md:inline-flex h-9 items-center gap-1.5 rounded-xl border border-white/40 px-3 text-[13px] font-semibold hover:bg-white/10 cursor-pointer">
            <FileSpreadsheet className="w-4 h-4" /> Earlier Excel copy
          </button>
        )}
        <button type="button" onClick={close} aria-label="Close" className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-white/85 hover:text-white hover:bg-white/10 cursor-pointer">
          <X className="w-4 h-4" />
        </button>
      </div>

      {!tables ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-3 text-sm text-slate-500">
          {loadError ? (
            <>
              <AlertCircle className="w-8 h-8 text-rose-500" />
              <p>{loadError}</p>
              <button type="button" onClick={load} className={ghostBtn}>
                Try again
              </button>
            </>
          ) : (
            <span className="inline-flex items-center gap-2">
              <Loader2 className="w-5 h-5 animate-spin text-sheet-600" /> Opening
            </span>
          )}
        </div>
      ) : (
        <>
          {/* Pages (one per sheet of the original file): buttons for a few, a list at the side for many */}
          {tables.length > 1 && !manyPages && (
            <div className="shrink-0 flex flex-wrap items-center gap-2 px-3 sm:px-5 py-3 bg-white border-b border-slate-200" role="tablist" aria-label="Pages">
              {tables.map((t, i) => pageButton(t, i))}
            </div>
          )}
          {manyPages && (
            <div className="lg:hidden shrink-0 px-3 sm:px-5 py-3 bg-white border-b border-slate-200">
              <select aria-label="Page" value={pageIdx} onChange={(e) => goPage(Number(e.target.value))} className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-[14px]">
                {tables.map((t, i) => (
                  <option key={t.table_id} value={i}>
                    {i + 1}. {t.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="flex min-h-0 flex-1">
            {manyPages && (
              <aside aria-label="Pages" className="hidden lg:flex w-72 shrink-0 flex-col border-r border-slate-200 bg-white">
                <div className="shrink-0 p-3">
                  <div className="relative">
                    <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                    <input value={pageFind} onChange={(e) => setPageFind(e.target.value)} placeholder={`Search ${tables.length} pages`} aria-label="Search pages" className="h-9 w-full rounded-xl border border-slate-300 pl-9 pr-3 text-[13px] focus:border-sheet-500 focus:outline-none focus:ring-2 focus:ring-sheet-100" />
                  </div>
                </div>
                <div role="tablist" aria-label="Pages" aria-orientation="vertical" className="min-h-0 flex-1 space-y-1 overflow-y-auto px-3 pb-4">
                  {tables.map((t, i) => (!pageFind.trim() || t.name.toLowerCase().includes(pageFind.trim().toLowerCase()) ? pageButton(t, i, true) : null))}
                </div>
              </aside>
            )}
          {table && !table.columns.length ? (
        // A sheet of instructions only
        <div className="flex-1 overflow-auto px-3 sm:px-5 py-6">
              <div className="max-w-3xl mx-auto bg-white rounded-2xl border border-slate-200 shadow-sm p-6">
                <div className="flex items-center gap-2 mb-4">
                  <BookOpen className="w-5 h-5 text-sheet-600" />
                  <h2 className="text-base font-bold text-slate-800">{table.name}</h2>
                </div>
                {table.intro.length ? (
                  <ul className="space-y-2.5 text-sm leading-relaxed text-slate-700">
                    {table.intro.map((line, i) => (
                      <li key={i} className="flex gap-2.5">
                        <span className="mt-2 w-1.5 h-1.5 rounded-full bg-sheet-400 shrink-0" />
                        <span className="whitespace-pre-wrap">{line}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-slate-500">This page has no questions to fill in.</p>
                )}
              </div>
        </div>
      ) : table ? (
        <div className="min-w-0 flex-1 min-h-0 flex flex-col">
          {/* Guidance, section and actions */}
              <div className="shrink-0 px-3 sm:px-5 pt-3 pb-3 space-y-2.5">
                {table.intro.length > 0 && (
                  <div className="rounded-xl border border-sheet-100 bg-sheet-50/60">
                    <button
                      type="button"
                      onClick={() => setShowGuide(!guideOpen)}
                      aria-expanded={guideOpen}
                      className="w-full flex items-center gap-2 px-3.5 py-2 text-left text-[13px] font-semibold text-sheet-800 cursor-pointer"
                    >
                      <BookOpen className="w-4 h-4" /> How to fill this page
                      <ChevronDown className={`w-3.5 h-3.5 ml-auto transition ${guideOpen ? 'rotate-180' : ''}`} />
                    </button>
                    {guideOpen && (
                      <ul className="px-4 pb-3 space-y-1.5 text-[13px] leading-relaxed text-slate-700 max-h-64 overflow-auto">
                        {table.intro.map((line, i) => (
                          <li key={i} className="flex gap-2">
                            <span className="mt-2 w-1 h-1 rounded-full bg-sheet-500 shrink-0" />
                            <span className="whitespace-pre-wrap">{line}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2.5">
                  <button type="button" onClick={() => addRow()} disabled={adding || !!table.rows_pending} className={primaryBtn}>
                    {adding ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Add entry
                  </button>
                  {sectionPicker(rows, 'table-section')}
                  {parts.length > 1 && (
                    <select
                      aria-label="Part of the page"
                      value={part}
                      onChange={(e) => {
                        setPart(e.target.value);
                        setRowPage(0);
                        tableBox.current?.scrollTo({ top: 0 });
                      }}
                      className="h-10 w-[min(340px,70vw)] truncate rounded-xl border border-slate-300 bg-white px-3 text-[13px] font-medium text-slate-800 hover:border-sheet-400 focus:border-sheet-500 focus:outline-none focus:ring-2 focus:ring-sheet-100 cursor-pointer"
                    >
                      <option value="">All parts of this page</option>
                      {parts.map((x) => (
                        <option key={x} value={x}>
                          {x}
                        </option>
                      ))}
                    </select>
                  )}
                  {rows.length > 5 && (
                    <>
                      <div className="relative">
                        <Search className="absolute left-3 top-3 h-4 w-4 text-slate-400" />
                        <input
                          type="search"
                          value={find}
                          onChange={(e) => {
                            setFind(e.target.value);
                            setRowPage(0);
                          }}
                          placeholder="Search this page"
                          aria-label="Search this page"
                          className="h-10 w-52 rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-[13px] focus:border-sheet-500 focus:outline-none focus:ring-2 focus:ring-sheet-100"
                        />
                      </div>
                      <label className="inline-flex h-10 items-center gap-2 text-[13px] text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={onlyOpen}
                          onChange={(e) => {
                            setOnlyOpen(e.target.checked);
                            setRowPage(0);
                          }}
                          className="h-4 w-4 accent-[#0070C0]"
                        />
                        Not complete only
                      </label>
                    </>
                  )}
                </div>
              </div>

          {table.rows_pending ? (
            <div className="flex-1 flex items-center justify-center gap-2 text-[14px] text-slate-500">
              {pageError ? (
                <span>
                  This page could not be loaded.{' '}
                  <button type="button" onClick={() => loadPage(table.table_id)} className="font-semibold text-sheet-700 hover:underline cursor-pointer">
                    Try again
                  </button>
                </span>
              ) : (
                <>
                  <Loader2 className="w-5 h-5 animate-spin text-sheet-600" /> Opening the page
                </>
              )}
            </div>
          ) : rows.length === 0 ? (
                <div className="flex-1 flex items-center justify-center px-4">
                  <div className="text-center max-w-sm">
                    <div className="mx-auto mb-3 w-12 h-12 rounded-2xl bg-sheet-50 flex items-center justify-center">
                      <Table2 className="w-6 h-6 text-sheet-600" />
                    </div>
                    <p className="text-sm font-semibold text-slate-700">No entries yet</p>
                    <p className="mt-1 text-xs text-slate-500">
                      Add the first entry to start filling “{table.name}”. It has {table.columns.length} {table.columns.length === 1 ? 'point' : 'points'} to answer.
                    </p>
                    <button
                      type="button"
                      onClick={() => addRow()}
                      disabled={adding}
                      className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-sheet-600 text-white text-xs font-bold shadow-sm hover:bg-sheet-700 disabled:opacity-60 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" /> Add the first entry
                    </button>
                  </div>
                </div>
          ) : (
            table.columns.length > 0 && (
              <>
                <div ref={tableBox} className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-3 sm:px-5 pb-4">
                  <div ref={measure} className="space-y-3">
                    {!shownRows.length && <p className="py-16 text-center text-[14px] text-slate-500">Nothing matches. Clear the search or the filter.</p>}
                    {listWidth > 0 &&
                      shownRows.map((r, si) => {
                        const i = rows.indexOf(r);
                        const f = filled(r);
                        const isDrop = drag && drag.over === r.row_id && drag.id !== r.row_id;
                        const heading = partOf.get(r.row_id) || '';
                        const newPart = heading && (si === 0 || partOf.get(shownRows[si - 1].row_id) !== heading);
                        const printed = !!r.cells._p;
                        const head = headCols.filter((c) => (printed || c.fixed) && textOf(r, c));
                        const main = head.find((c) => c.role === 'main') || null;
                        const chips = head.filter((c) => c !== main);
                        const typedHead = headCols.filter((c) => !head.includes(c) && !c.fixed && !printed);
                        const inner = listWidth - 2 - 32;
                        // A line of text with a few answers: the text stays at the left, the answers beside it
                        const bodyCount = shownSections.reduce((n, x) => n + x.columns.length, 0);
                        const beside = !!main && !typedHead.length && inner >= 860 && bodyCount > 0 && bodyCount <= 3;
                        const leftWidth = beside ? Math.floor(inner * 0.42) : inner;
                        const bodyWidth = beside ? inner - leftWidth - 24 : inner;
                        return (
                          <React.Fragment key={r.row_id}>
                            {newPart && <h3 className={`text-[15px] font-semibold text-sheet-800 ${si ? 'pt-4' : 'pt-1'}`}>{heading}</h3>}
                            <article
                              data-row={r.row_id}
                              onDragOver={(e) => {
                                if (!drag) return;
                                e.preventDefault();
                                const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
                                const pos = e.clientY < box.top + box.height / 2 ? 'before' : 'after';
                                if (drag.over !== r.row_id || drag.pos !== pos) setDrag({ ...drag, over: r.row_id, pos });
                              }}
                              onDrop={(e) => {
                                e.preventDefault();
                                if (drag && drag.over !== null) moveRow(drag.id, drag.over, drag.pos);
                                setDrag(null);
                              }}
                              className={`group rounded-2xl border border-slate-200 bg-white transition-colors focus-within:border-sheet-400 hover:border-sheet-300 ${drag?.id === r.row_id ? 'opacity-40' : ''}`}
                              style={isDrop ? { boxShadow: `0 ${drag!.pos === 'before' ? '-3px' : '3px'} 0 0 #0070C0` } : undefined}
                            >
                              <header className="flex items-center gap-2 border-b border-slate-100 px-4 py-1.5">
                                <span
                                  draggable
                                  onDragStart={(e) => {
                                    e.dataTransfer.effectAllowed = 'move';
                                    e.dataTransfer.setData('text/plain', String(r.row_id));
                                    setDrag({ id: r.row_id, over: null, pos: 'after' });
                                  }}
                                  onDragEnd={() => setDrag(null)}
                                  title="Drag to reorder"
                                  className="-ml-1.5 rounded text-slate-300 hover:text-slate-600 cursor-grab active:cursor-grabbing"
                                >
                                  <GripVertical className="w-4 h-4" />
                                </span>
                                <span className="text-[12px] font-semibold tabular-nums text-sheet-700">{i + 1}</span>
                                {chips.filter((c) => textOf(r, c).replace(/[.)\s]+$/, '') !== String(i + 1)).map((c) => (
                                  <span key={c.key} title={c.label} className="max-w-[260px] truncate text-[12px] text-slate-500">
                                    {textOf(r, c)}
                                  </span>
                                ))}
                                <span className="ml-auto flex items-center gap-0.5">
                                  {printed && r.attachments.some((x) => head.some((c) => c.key === x.cell_key)) && (
                                    <button type="button" onClick={() => setFormRow(r.row_id)} title="Files attached to this line" className="mr-1.5 inline-flex items-center gap-1 text-[12px] text-sheet-700 hover:underline cursor-pointer">
                                      <Paperclip className="h-3.5 w-3.5" /> {r.attachments.filter((x) => head.some((c) => c.key === x.cell_key)).length}
                                    </button>
                                  )}
                                  {f.total > 0 && (
                                    <span className={`mr-1.5 text-[12px] tabular-nums ${f.done === f.total ? 'font-semibold text-emerald-700' : 'text-slate-500'}`} title="Answers filled in">
                                      {f.done} of {f.total}
                                    </span>
                                  )}
                                  <button type="button" onClick={() => setFormRow(r.row_id)} title="Open as a form" aria-label={`Open line ${i + 1} as a form`} className={iconBtn}>
                                    <PanelRightOpen className="w-4 h-4" />
                                  </button>
                                  <button type="button" onClick={() => addRow(r)} disabled={adding} title="Add an entry below" aria-label={`Add an entry below line ${i + 1}`} className={iconBtn}>
                                    <ListPlus className="w-4 h-4" />
                                  </button>
                                  {canDeleteRow(r) && (
                                    <button type="button" onClick={() => setConfirmDelete(r)} title="Delete entry" aria-label={`Delete line ${i + 1}`} className={`${iconBtn} hover:text-rose-600`}>
                                      <Trash2 className="w-4 h-4" />
                                    </button>
                                  )}
                                </span>
                              </header>
                              <div className={`px-4 py-3.5 ${beside ? 'flex items-start gap-6' : 'space-y-4'}`}>
                                {main && (
                                  <p style={beside ? { width: leftWidth } : undefined} className={`${beside ? 'shrink-0' : ''} whitespace-pre-wrap break-words text-[14px] leading-relaxed text-slate-900`}>
                                    {textOf(r, main)}
                                  </p>
                                )}
                                {typedHead.length > 0 && fieldGrid(r, typedHead, inner)}
                                {bodyCount > 0 && (
                                  <div className={`min-w-0 space-y-5 ${beside ? 'flex-1' : ''}`}>
                                    {shownSections.map((x) => (
                                      <section key={x.name}>
                                        {shownSections.length > 1 && x.name !== NO_SECTION && <h4 className="mb-2.5 border-b border-sheet-100 pb-1 text-[13px] font-semibold text-sheet-700">{x.name}</h4>}
                                        {fieldGrid(r, x.columns, bodyWidth)}
                                      </section>
                                    ))}
                                  </div>
                                )}
                              </div>
                            </article>
                          </React.Fragment>
                        );
                      })}
                    {totals.length > 0 && rows.length > 0 && listWidth > 0 && (
                      <div className="flex flex-wrap items-baseline gap-x-8 gap-y-2 rounded-2xl border border-sheet-200 bg-sheet-50 px-4 py-3">
                        <span className="text-[14px] font-semibold text-slate-900">{narrowed ? 'Total of the entries shown' : 'Total'}</span>
                        {totals.map((c) => (
                          <span key={c.key} className="text-[13px] text-slate-600">
                            {c.label}{' '}
                            <strong className="ml-1 text-[14px] font-semibold tabular-nums text-slate-900">
                              {showNumber(visibleRows.reduce((n, r) => n + (numberOf(columnMap, r.cells, c.key) || 0), 0))}
                            </strong>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
                <div className="shrink-0 flex items-center justify-between gap-2 px-3 sm:px-5 py-3 text-[13px] text-slate-600">
                  <span>
                    {visibleRows.length ? `Showing ${rowPage * PAGE_SIZE + 1} to ${Math.min(visibleRows.length, (rowPage + 1) * PAGE_SIZE)} of ${visibleRows.length}` : 'Nothing to show'}
                    {narrowed ? ` (${rows.length} on this page)` : ''}
                  </span>
                  {rowPages > 1 && (
                    <div className="flex items-center gap-2">
                      <button type="button" disabled={rowPage === 0} onClick={() => {
                          setRowPage((p) => p - 1);
                          tableBox.current?.scrollTo({ top: 0 });
                        }} aria-label="Previous entries" className={stepBtn}>
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <span className="tabular-nums">
                        {rowPage + 1} of {rowPages}
                      </span>
                      <button type="button" disabled={rowPage >= rowPages - 1} onClick={() => {
                          setRowPage((p) => p + 1);
                          tableBox.current?.scrollTo({ top: 0 });
                        }} aria-label="Next entries" className={stepBtn}>
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>
              </>
            )
          )}
        </div>
      ) : null}
          </div>
        </>
      )}

      {/* One entry as a form */}
      {form && table && (
        <>
          <div className="fixed inset-0 z-[84] bg-slate-900/20" onClick={() => setFormRow(null)} />
          <aside className="fixed inset-y-0 right-0 z-[85] w-full max-w-[680px] bg-white shadow-2xl flex flex-col" aria-label="Entry form">
            <div className="shrink-0 space-y-3 px-5 py-3.5 border-b border-slate-200 bg-sheet-50/70">
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <div className="text-[12px] font-semibold text-sheet-700">
                    {table.name} · {formIdx + 1} of {rows.length}
                  </div>
                  <div className="text-[15px] font-bold text-slate-800 truncate">{entryLabel(form, formIdx)}</div>
                </div>
                <span className="hidden sm:block text-[12px] text-slate-500 mr-1">{saveState === 'saving' ? 'Saving...' : saveState === 'error' ? 'Not saved' : 'Saved automatically'}</span>
                <button type="button" disabled={formIdx <= 0} onClick={() => setFormRow(rows[formIdx - 1].row_id)} aria-label="Previous entry" title="Previous entry" className={stepBtn}>
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button type="button" disabled={formIdx >= rows.length - 1} onClick={() => setFormRow(rows[formIdx + 1].row_id)} aria-label="Next entry" title="Next entry" className={stepBtn}>
                  <ChevronRight className="w-4 h-4" />
                </button>
                <button type="button" onClick={() => setFormRow(null)} aria-label="Close form" className={iconBtn}>
                  <X className="w-5 h-5" />
                </button>
              </div>
              {sectionPicker([form], 'form-section')}
            </div>
            <div ref={formBox} className="flex-1 overflow-auto px-4 py-4 space-y-3">
              {[...headCols, ...shownSections.flatMap((x) => x.columns)].map((c, ci, list) => {
                const prev = list[ci - 1];
                const band = shownSections.length > 1 && !isHead(c) && c.group && c.group !== prev?.group;
                return (
                  <React.Fragment key={c.key}>
                    {band && <h4 className="pt-2 text-[14px] font-semibold text-sheet-700">{c.group}</h4>}
                    <div className="rounded-xl border border-slate-200 p-3.5">
                      {c.subgroup && c.subgroup !== prev?.subgroup && <div className="mb-1.5 text-[13px] font-semibold text-slate-900">{c.subgroup}</div>}
                      {c.lead && c.lead !== prev?.lead && <div className="mb-1.5 text-[13px] text-slate-600">{c.lead}</div>}
                      <div className="mb-2 flex items-start gap-2 text-[14px] leading-snug">
                        {c.ref && c.ref !== c.label && <span className="shrink-0 font-semibold text-sheet-700">{c.ref}</span>}
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900">{c.label}</div>
                          {c.help && <div className="mt-1 text-[12px] text-slate-500 whitespace-pre-wrap">{c.help}</div>}
                        </div>
                      </div>
                      {field(form, c, undefined, true)}
                    </div>
                  </React.Fragment>
                );
              })}
            </div>
            <div className="shrink-0 flex items-center justify-end gap-2 px-5 py-3 border-t border-slate-200">
              {form.created_by_name && <span className="mr-auto text-[12px] text-slate-500">Added by {form.created_by_name}</span>}
              {sectionIdx >= 0 && sectionIdx < sections.length - 1 && (
                <button type="button" onClick={() => goSection(sectionIdx + 1)} className={ghostBtn}>
                  Next section <ChevronRight className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  flushAll();
                  setFormRow(null);
                }}
                className={primaryBtn}
              >
                Done
              </button>
            </div>
          </aside>
        </>
      )}

      <input
        ref={fileInput}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files || []);
          e.target.value = '';
          if (files.length) doUpload(files);
        }}
      />

      <ConfirmDialog
        open={!!confirmDelete}
        title="Delete this entry?"
        message={
          confirmDelete
            ? `“${entryLabel(confirmDelete, rows.indexOf(confirmDelete))}” and the files attached to its answers will be removed. This cannot be undone.`
            : ''
        }
        confirmLabel="Delete entry"
        danger
        onCancel={() => setConfirmDelete(null)}
        onConfirm={() => confirmDelete && deleteRow(confirmDelete)}
      />
      <ConfirmDialog
        open={!!confirmRemoveFile}
        title="Remove this file?"
        message={confirmRemoveFile ? `“${confirmRemoveFile.file_name}” will be removed from this answer.` : ''}
        confirmLabel="Remove file"
        danger
        onCancel={() => setConfirmRemoveFile(null)}
        onConfirm={() => confirmRemoveFile && removeFile(confirmRemoveFile)}
      />
      <ConfirmDialog
        open={confirmClose}
        title="Some changes are not saved"
        message="The last changes could not be saved (the connection may be down). Close anyway and lose them?"
        confirmLabel="Close anyway"
        danger
        onCancel={() => setConfirmClose(false)}
        onConfirm={() => {
          setConfirmClose(false);
          pending.current.clear();
          if (statusDirty.current) onChanged();
          onClose();
        }}
      />
    </div>
  );

  return (
    <>
      {createPortal(view, document.body)}
      {openFile?.kind === 'excel' && (
        <Suspense
          fallback={createPortal(
            <div className="fixed inset-0 z-[90] bg-white flex items-center justify-center gap-2 text-sm text-slate-500">
              <Loader2 className="w-5 h-5 animate-spin text-sheet-600" /> Opening Excel view...
            </div>,
            document.body
          )}
        >
          <ExcelView
            statutory
            sub={{ sub_id: sub.sub_id, description: openFile.att.file_name }}
            file={openFile.att}
            clientName={clientName}
            onClose={() => setOpenFile(null)}
            onSaved={(res) => {
              patchFile({ ...openFile.att, work_updated_at: new Date().toISOString() });
              if (res.status_changed) statusDirty.current = true;
            }}
            onToast={onToast}
          />
        </Suspense>
      )}
      {openFile?.kind === 'word' && (
        <AttachmentWordEditor
          att={openFile.att}
          clientName={clientName}
          pointName={pointName}
          onClose={() => setOpenFile(null)}
          onSaved={(a, changed) => {
            patchFile(a);
            setOpenFile((o) => (o ? { ...o, att: a } : o));
            if (changed) statusDirty.current = true;
          }}
          onToast={onToast}
        />
      )}
      {openFile?.kind === 'other' && (
        <AttachmentPreview
          name={openFile.att.file_name}
          mime={openFile.att.mime_type}
          sizeText={formatSize(openFile.att.file_size)}
          load={() => fetchAttachmentBlob(openFile.att.attachment_id)}
          onClose={() => setOpenFile(null)}
        />
      )}
    </>
  );
};

/** Binds one cell of a row to the shared editor; re-renders only when that cell or its files change. */
const RowCell: React.FC<{
  row: Row;
  col: Column;
  large?: boolean;
  uploading?: number;
  heights?: (number | undefined)[];
  onHeight?: (box: number, px: number | null) => void;
  width?: number;
  onWidth?: (px: number | null) => void;
  canRemoveFile: (a: Att) => boolean;
  onChangeCell: (rowId: number, key: string, next: Cell | null) => void;
  onAttach: (rowId: number, key: string) => void;
  onOpenFile: (a: Att) => void;
  onRemoveFile: (a: Att) => void;
}> = ({ row, col, large, uploading, heights, onHeight, width, onWidth, canRemoveFile, onChangeCell, onAttach, onOpenFile, onRemoveFile }) => {
  const files = useMemo(() => row.attachments.filter((a) => a.cell_key === col.key), [row.attachments, col.key]);
  const onChange = useCallback((key: string, next: Cell | null) => onChangeCell(row.row_id, key, next), [onChangeCell, row.row_id]);
  const attachHere = useCallback((key: string) => onAttach(row.row_id, key), [onAttach, row.row_id]);
  return (
    <CellEditor
      col={col}
      cell={row.cells[col.key]}
      files={files}
      uploading={uploading}
      large={large}
      heights={heights}
      onHeight={onHeight}
      width={width}
      onWidth={onWidth}
      canRemoveFile={canRemoveFile}
      onChange={onChange}
      onAttach={attachHere}
      onOpenFile={onOpenFile}
      onRemoveFile={onRemoveFile}
    />
  );
};

export default ChecklistTableView;

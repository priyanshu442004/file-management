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
  Download,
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
import { ColResizer, useStoredSizes } from './ColumnResize';
import { AttachmentPreview } from './AttachmentPreview';
import { WordEditor } from './WordEditor';
import { downloadXlsx } from '../utils/sheet';
import { exportDocx, importDocx } from '../utils/docx';
import { uploadAttachment, formatSize, fetchAttachmentBlob, isExcelName, isWordName, MAX_ATTACHMENT_BYTES } from '../utils/attachments';

const ExcelView = lazy(() => import('./ExcelView'));

/**
 * A questionnaire filled in as a table (client feedback, 16 Dec 2026).
 * Each page is one sheet of the original Excel file. The numbered points are the columns, and
 * every entry the team adds is a row. Each cell can hold its own files: Excel and Word files open
 * in the Excel / Word editors and can be changed and saved there.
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
  cells: Record<string, Cell>;
  created_by?: number | null;
  created_by_name?: string | null;
  created_at?: string;
  updated_at?: string;
  attachments: Att[];
};
type Table = { table_id: number; name: string; intro: string[]; columns: Column[]; rows: Row[] };

const PAGE_SIZE = 10;
const BAND = ['bg-teal-50', 'bg-sky-50', 'bg-violet-50', 'bg-amber-50', 'bg-rose-50', 'bg-emerald-50', 'bg-indigo-50', 'bg-orange-50'];
const BAND_TEXT = ['text-teal-800', 'text-sky-800', 'text-violet-800', 'text-amber-800', 'text-rose-800', 'text-emerald-800', 'text-indigo-800', 'text-orange-800'];
const CHOICE_STYLE: Record<string, string> = {
  Yes: 'bg-emerald-600 text-white border-emerald-600',
  No: 'bg-rose-500 text-white border-rose-500',
};
const MAX_EXTRA = 20;
const ENTRY_COL = '#entry';
const defaultWidth = (c: Column) => (c.kind === 'date' ? 190 : 260);
const NO_SECTION = 'General';
const sentence = (s?: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : '');

const dateText = (v: string) => {
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? v : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};
/** Text of a cell for downloads and labels. */
const cellText = (col: Column, cell?: Cell) => {
  if (!cell) return '';
  const values = [cell.t, ...(cell.x || [])].filter((v): v is string => !!v?.trim()).map((v) => (col.kind === 'date' ? dateText(v) : v));
  const text = values.join('; ');
  return col.kind === 'choice' ? [cell.a, text].filter(Boolean).join(' – ') : text;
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
  autoFocus?: boolean;
  height?: number;
  onHeight?: (px: number | null) => void;
  /** current column width, when the corner may also widen the column */
  width?: number;
  onWidth?: (px: number | null) => void;
  onChange: (v: string) => void;
}> = ({ value, placeholder, label, large, autoFocus, height, onHeight, width, onWidth, onChange }) => {
  const ref = useRef<HTMLTextAreaElement>(null);
  const drag = useRef<{ x: number; y: number; h: number; w: number } | null>(null);
  const minH = large ? 64 : 34;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (height) {
      el.style.height = `${height}px`;
      return;
    }
    el.style.height = 'auto';
    el.style.height = `${Math.max(minH, Math.min(large ? 320 : 120, el.scrollHeight + 2))}px`;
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
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="block w-full resize-none rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 pr-4 text-[13px] leading-snug text-slate-900 placeholder:text-slate-400 hover:border-slate-300 focus:border-teal-400 focus:ring-2 focus:ring-teal-100 focus:outline-none"
      />
      <span
        aria-hidden="true"
        data-stretch
        title="Drag to stretch. Double-click to reset."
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
          if (d.w && Math.abs(dx) > 2) onWidth?.(Math.max(140, Math.min(900, d.w + dx)));
        }}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
        onDoubleClick={() => onHeight?.(null)}
        className="absolute bottom-0 right-0 h-4 w-4 cursor-nwse-resize text-slate-400 hover:text-teal-600"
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

const iconBtn = 'inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-500 hover:bg-teal-50 hover:text-teal-700 disabled:opacity-30 cursor-pointer';

const CellEditor: React.FC<CellProps> = memo(
  ({ col, cell, files, uploading, large, heights, onHeight, width, onWidth, canRemoveFile, onChange, onAttach, onOpenFile, onRemoveFile }) => {
    const [focusBox, setFocusBox] = useState<number | null>(null);
    const name = [col.ref, col.label].filter(Boolean).join(' ');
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
          <span className="inline-flex items-center gap-1 px-1 text-[11px] text-teal-700">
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
          className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[13px] text-slate-900 hover:border-slate-300 focus:border-teal-400 focus:ring-2 focus:ring-teal-100 focus:outline-none"
        />
      ) : (
        <StretchText
          label={`${name}${col.kind === 'choice' ? ' – comments' : ''}${i ? `, value ${i + 1}` : ''}`}
          value={v}
          large={large}
          autoFocus={focusBox === i}
          height={heights?.[i]}
          onHeight={onHeight && ((px) => onHeight(i, px))}
          width={width}
          onWidth={onWidth}
          placeholder={i ? `Value ${i + 1}` : col.kind === 'choice' ? (col.comment ? sentence(col.comment) : 'Comments') : 'Type here'}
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
                    className={`px-2.5 py-1 rounded-full border text-[12px] font-semibold transition cursor-pointer ${
                      on ? CHOICE_STYLE[ch] || 'bg-slate-600 text-white border-slate-600' : 'bg-white text-slate-600 border-slate-200 hover:border-teal-300 hover:text-teal-700'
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
                    className="inline-flex min-w-0 items-center gap-1 hover:text-teal-700 cursor-pointer"
                  >
                    <Icon className={`w-3.5 h-3.5 shrink-0 ${isExcelName(a.file_name) ? 'text-emerald-600' : isWordName(a.file_name) ? 'text-blue-600' : 'text-slate-400'}`} />
                    <span className="truncate max-w-[180px]">{a.file_name}</span>
                    {a.work_updated_at && <span className="w-1.5 h-1.5 rounded-full bg-teal-500 shrink-0" />}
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
}> = ({ sub, clientName, onClose, onChanged, onToast }) => {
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
    } catch (e: any) {
      setLoadError(e?.response?.data?.error || 'Could not open this checklist.');
    }
  }, [sub.sub_id]);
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
  const rowPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const shownRows = rows.slice(rowPage * PAGE_SIZE, rowPage * PAGE_SIZE + PAGE_SIZE);
  const [widths, setWidth] = useStoredSizes(`auditflow_cols_table_${table?.table_id || 0}`);
  const [boxes, setBox] = useStoredSizes(`auditflow_boxes_table_${table?.table_id || 0}`);

  useEffect(() => {
    if (rowPage > rowPages - 1) setRowPage(rowPages - 1);
  }, [rowPage, rowPages]);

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
  const addRow = async () => {
    if (!table) return;
    setAdding(true);
    try {
      const res = (await api.post(`/checklist-tables/${table.table_id}/rows`, {})).data;
      const row: Row = { ...res.data, attachments: res.data.attachments || [] };
      if (res.status_changed) statusDirty.current = true;
      setTables((ts) => ts && ts.map((t) => (t.table_id === table.table_id ? { ...t, rows: [...t.rows, row] } : t)));
      setRowPage(Math.floor(rows.length / PAGE_SIZE));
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
    (table?.columns || []).forEach((c) => {
      const name = c.group || NO_SECTION;
      const hit = out.find((x) => x.name === name);
      if (hit) hit.columns.push(c);
      else out.push({ name, columns: [c] });
    });
    return out;
  }, [table?.columns]);
  const sectionIdx = Math.min(sectionOf[table?.table_id || 0] || 0, Math.max(0, sections.length - 1));
  const section = sections[sectionIdx];
  const tableBox = useRef<HTMLDivElement>(null);
  const goSection = (i: number) => {
    if (!table) return;
    setSectionOf((m) => ({ ...m, [table.table_id]: i }));
    if (tableBox.current) tableBox.current.scrollLeft = 0;
    formBox.current?.scrollTo({ top: 0 });
  };
  const formBox = useRef<HTMLDivElement>(null);
  const widthOf = (c: Column) => widths[c.key] || defaultWidth(c);
  const entryWidth = widths[ENTRY_COL] || 190;
  const tint = sectionIdx % BAND.length;
  const headTop = section && section.name !== NO_SECTION ? 32 : 0;
  const guideOpen = showGuide ?? (!!tables && rows.length === 0 && !!table?.intro?.length);

  // A new entry is brought into view with the cursor in its first answer
  useEffect(() => {
    if (focusRow === null) return;
    const tr = tableBox.current?.querySelector(`tr[data-row="${focusRow}"]`);
    if (!tr) return;
    setFocusRow(null);
    tr.scrollIntoView({ block: 'nearest' });
    tr.querySelector<HTMLElement>('td [role=radio], td textarea, td input')?.focus({ preventScroll: true });
  }, [focusRow, tables, rowPage]);
  const nameCol = table?.columns.find((c) => c.kind === 'text' && /name|client|particular/i.test(c.label));
  const entryLabel = (r: Row, i: number) => (nameCol && r.cells[nameCol.key]?.t?.trim()) || `Entry ${i + 1}`;
  const filled = (r: Row) => {
    const cols = table?.columns || [];
    return { done: cols.filter((c) => isAnswered(c, r.cells[c.key])).length, total: cols.length };
  };

  const downloadPage = async () => {
    if (!table) return;
    const head = ['#', ...table.columns.map((c) => `${c.ref ? `${c.ref} ` : ''}${c.label}`)];
    const body = rows.map((r, i) => [
      String(i + 1),
      ...table.columns.map((c) => {
        const files = r.attachments.filter((a) => a.cell_key === c.key).map((a) => a.file_name);
        return [cellText(c, r.cells[c.key]), files.length ? `[Files: ${files.join(', ')}]` : ''].filter(Boolean).join(' ');
      }),
    ]);
    const groups = ['', ...table.columns.map((c) => c.group || '')];
    try {
      await downloadXlsx([groups, head, ...body], `${pointName} - ${table.name}`.slice(0, 120), { sheetName: table.name });
    } catch {
      onToast('error', 'Could not create the Excel file.');
    }
  };

  const formIdx = formRow !== null ? rows.findIndex((r) => r.row_id === formRow) : -1;
  const form = formIdx >= 0 ? rows[formIdx] : null;
  useEffect(() => {
    if (formRow !== null && formIdx < 0) setFormRow(null);
  }, [formRow, formIdx]);

  // ---- render ----------------------------------------------------------------------------------
  const saveBadge =
    saveState === 'saving' ? (
      <span className="inline-flex items-center gap-1.5 text-[11px] text-teal-100">
        <Loader2 className="w-3.5 h-3.5 animate-spin" /> Saving...
      </span>
    ) : saveState === 'error' ? (
      <button type="button" onClick={flushAll} className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-amber-200 hover:text-white cursor-pointer">
        <AlertCircle className="w-3.5 h-3.5" /> Not saved — retry
      </button>
    ) : saveState === 'saved' ? (
      <span className="inline-flex items-center gap-1.5 text-[11px] text-teal-100">
        <CheckCircle2 className="w-3.5 h-3.5" /> All changes saved
      </span>
    ) : (
      <span className="text-[11px] text-teal-100/80">Changes save on their own</span>
    );

  const ghostBtn =
    'inline-flex h-9 items-center gap-1.5 px-3 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:border-teal-300 hover:text-teal-700 disabled:opacity-40 cursor-pointer';
  const primaryBtn =
    'inline-flex h-9 items-center gap-1.5 px-3.5 rounded-xl bg-teal-600 text-xs font-bold text-white shadow-sm hover:bg-teal-700 disabled:opacity-60 cursor-pointer';
  const stepBtn =
    'inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:border-teal-300 hover:text-teal-700 disabled:opacity-35 disabled:cursor-default cursor-pointer';

  /** Answers given in a section, over the entries passed in. */
  const sectionDone = (cols: Column[], rs: Row[]) => rs.reduce((n, r) => n + cols.filter((c) => isAnswered(c, r.cells[c.key])).length, 0);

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
            className="h-9 w-[min(440px,60vw)] appearance-none truncate rounded-xl border border-teal-200 bg-teal-50/60 pl-3 pr-9 text-[13px] font-semibold text-teal-900 hover:border-teal-400 focus:border-teal-500 focus:ring-2 focus:ring-teal-100 focus:outline-none cursor-pointer"
          >
            {sections.map((x, i) => (
              <option key={x.name} value={i}>
                {x.name}
                {rs.length ? ` (${sectionDone(x.columns, rs)}/${x.columns.length * rs.length})` : ''}
              </option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute right-3 top-2.5 w-4 h-4 text-slate-500" />
        </div>
        <button type="button" disabled={sectionIdx === 0} onClick={() => goSection(sectionIdx - 1)} aria-label="Previous section" title="Previous section" className={stepBtn}>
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

  const view = (
    <div role="dialog" aria-modal="true" aria-label={pointName} className="fixed inset-0 z-[80] bg-slate-50 flex flex-col overflow-hidden">
      {/* Title bar */}
      <div className="shrink-0 flex items-center gap-3 px-3 sm:px-5 py-2.5 text-white bg-gradient-to-r from-teal-700 via-teal-800 to-slate-800">
        <Table2 className="w-5 h-5 text-teal-200 shrink-0" />
        <div className="min-w-0 flex-1">
          <h3 className="text-[15px] font-bold leading-tight truncate" title={clientName}>
            {clientName}
          </h3>
          <h4 className="text-[11px] font-semibold text-white/85 truncate" title={pointName}>
            {pointName}
          </h4>
        </div>
        <div className="hidden sm:block">{saveBadge}</div>
        <button
          type="button"
          disabled={!table || !table.columns.length}
          onClick={downloadPage}
          title="Download this page as an Excel file"
          className="hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/30 text-xs font-semibold hover:bg-white/10 disabled:opacity-40 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" /> Excel
        </button>
        <button type="button" onClick={close} aria-label="Close" className="p-1.5 rounded-lg text-white/75 hover:text-white hover:bg-white/10 cursor-pointer">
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
              <Loader2 className="w-5 h-5 animate-spin text-teal-600" /> Opening
            </span>
          )}
        </div>
      ) : (
        <>
          {/* Pages (one per sheet of the original file) */}
          <div className="shrink-0 flex items-center gap-2 px-3 sm:px-5 pt-3 pb-2 bg-white border-b border-slate-200">
            <button
              type="button"
              disabled={pageIdx === 0}
              onClick={() => {
                setPageIdx((p) => p - 1);
                setRowPage(0);
                setShowGuide(null);
                setFormRow(null);
              }}
              aria-label="Previous page"
              className="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 disabled:opacity-30 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <div className="flex-1 min-w-0 flex items-center gap-1.5 overflow-x-auto" role="tablist" aria-label="Pages">
              {tables.map((t, i) => {
                const on = i === pageIdx;
                const guide = !t.columns.length;
                return (
                  <button
                    key={t.table_id}
                    type="button"
                    role="tab"
                    aria-selected={on}
                    onClick={() => {
                      setPageIdx(i);
                      setRowPage(0);
                      setShowGuide(null);
                setFormRow(null);
                    }}
                    className={`shrink-0 inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer ${
                      on ? 'bg-teal-600 text-white border-teal-600 shadow-sm' : 'bg-white text-slate-600 border-slate-200 hover:border-teal-300 hover:text-teal-700'
                    }`}
                  >
                    <span className={`inline-flex items-center justify-center w-5 h-5 rounded-full text-[11px] ${on ? 'bg-white/20' : 'bg-slate-100'}`}>{i + 1}</span>
                    {t.name}
                    {guide ? (
                      <span className={`text-[11px] font-medium ${on ? 'text-teal-100' : 'text-slate-400'}`}>guide</span>
                    ) : (
                      <span className={`text-[11px] font-medium ${on ? 'text-teal-100' : 'text-slate-400'}`}>
                        {t.rows.length} {t.rows.length === 1 ? 'entry' : 'entries'}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            <span className="hidden lg:inline text-[11px] text-slate-400 shrink-0">
              Page {pageIdx + 1} of {tables.length}
            </span>
            <button
              type="button"
              disabled={pageIdx >= tables.length - 1}
              onClick={() => {
                setPageIdx((p) => p + 1);
                setRowPage(0);
                setShowGuide(null);
                setFormRow(null);
              }}
              aria-label="Next page"
              className="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 disabled:opacity-30 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {table && !table.columns.length ? (
        // A sheet of instructions only
        <div className="flex-1 overflow-auto px-3 sm:px-5 py-6">
              <div className="max-w-3xl mx-auto bg-white rounded-2xl border border-slate-200 shadow-sm p-6">
                <div className="flex items-center gap-2 mb-4">
                  <BookOpen className="w-5 h-5 text-teal-600" />
                  <h2 className="text-base font-bold text-slate-800">{table.name}</h2>
                </div>
                {table.intro.length ? (
                  <ul className="space-y-2.5 text-sm leading-relaxed text-slate-700">
                    {table.intro.map((line, i) => (
                      <li key={i} className="flex gap-2.5">
                        <span className="mt-2 w-1.5 h-1.5 rounded-full bg-teal-400 shrink-0" />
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
        <div className="flex-1 min-h-0 flex flex-col">
          {/* Guidance, section and actions */}
              <div className="shrink-0 px-3 sm:px-5 pt-3 pb-3 space-y-2.5">
                {table.intro.length > 0 && (
                  <div className="rounded-xl border border-teal-100 bg-teal-50/60">
                    <button
                      type="button"
                      onClick={() => setShowGuide(!guideOpen)}
                      aria-expanded={guideOpen}
                      className="w-full flex items-center gap-2 px-3.5 py-2 text-left text-[13px] font-semibold text-teal-800 cursor-pointer"
                    >
                      <BookOpen className="w-4 h-4" /> How to fill this page
                      <ChevronDown className={`w-3.5 h-3.5 ml-auto transition ${guideOpen ? 'rotate-180' : ''}`} />
                    </button>
                    {guideOpen && (
                      <ul className="px-4 pb-3 space-y-1.5 text-[13px] leading-relaxed text-slate-700 max-h-48 overflow-auto">
                        {table.intro.map((line, i) => (
                          <li key={i} className="flex gap-2">
                            <span className="mt-2 w-1 h-1 rounded-full bg-teal-500 shrink-0" />
                            <span className="whitespace-pre-wrap">{line}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" onClick={addRow} disabled={adding} className={primaryBtn}>
                    {adding ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />} Add entry
                  </button>
                  {sectionPicker(rows, 'table-section')}
                  <span className="hidden xl:inline text-[12px] text-slate-500">
                    <PanelRightOpen className="inline w-3.5 h-3.5 -mt-0.5" /> opens an entry as a form. Drag <GripVertical className="inline w-3.5 h-3.5 -mt-0.5" /> to reorder.{' '}
                    <Paperclip className="inline w-3 h-3 -mt-0.5" /> attaches files.
                  </span>
                </div>
              </div>

          {rows.length === 0 ? (
                <div className="flex-1 flex items-center justify-center px-4">
                  <div className="text-center max-w-sm">
                    <div className="mx-auto mb-3 w-12 h-12 rounded-2xl bg-teal-50 flex items-center justify-center">
                      <Table2 className="w-6 h-6 text-teal-600" />
                    </div>
                    <p className="text-sm font-semibold text-slate-700">No entries yet</p>
                    <p className="mt-1 text-xs text-slate-500">
                      Add the first entry to start filling “{table.name}”. It has {table.columns.length} {table.columns.length === 1 ? 'point' : 'points'} to answer.
                    </p>
                    <button
                      type="button"
                      onClick={addRow}
                      disabled={adding}
                      className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-teal-600 text-white text-xs font-bold shadow-sm hover:bg-teal-700 disabled:opacity-60 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" /> Add the first entry
                    </button>
                  </div>
                </div>
          ) : (
            section && (
              <>
                <div ref={tableBox} className="min-h-0 mx-3 sm:mx-5 rounded-xl border border-slate-200 bg-white shadow-sm overflow-auto">
                  <table className="border-separate border-spacing-0 text-left table-fixed" style={{ width: entryWidth + section.columns.reduce((n, c) => n + widthOf(c), 0), minWidth: '100%' }}>
                    <colgroup>
                      <col style={{ width: entryWidth }} />
                      {section.columns.map((c) => (
                        <col key={c.key} style={{ width: widthOf(c) }} />
                      ))}
                      <col />
                    </colgroup>
                    <thead>
                      {/* The section on show, in its own colour */}
                      {section.name !== NO_SECTION && (
                        <tr>
                          <th className="sticky top-0 left-0 z-30 h-8 bg-white border-b border-r border-slate-200" />
                          <th colSpan={section.columns.length + 1} className={`sticky top-0 z-20 h-8 px-3 border-b border-slate-200 text-[12px] font-bold ${BAND[tint]} ${BAND_TEXT[tint]}`}>
                            <span className="sticky inline-block max-w-[60vw] truncate align-middle" style={{ left: entryWidth + 12 }} title={section.name}>
                              {section.name}
                            </span>
                          </th>
                        </tr>
                      )}
                      <tr>
                        <th style={{ top: headTop }} className="sticky left-0 z-30 bg-slate-50 border-b border-r border-slate-200 px-3 py-2.5 text-[12px] font-semibold text-slate-500 align-bottom">
                          Entry
                          <ColResizer label="Entry" width={entryWidth} min={130} max={420} onResize={(px) => setWidth(ENTRY_COL, px)} />
                        </th>
                        {section.columns.map((c) => {
                          const above = [c.subgroup, c.lead].filter(Boolean).join(' · ');
                          return (
                            <th key={c.key} style={{ top: headTop }} className="sticky z-20 bg-white border-b border-r border-slate-200 px-3 py-2.5 align-top">
                              {above && (
                                <div className="mb-0.5 text-[11px] font-medium text-slate-400 truncate" title={above}>
                                  {above}
                                </div>
                              )}
                              <div className="flex items-start gap-1.5 text-[13px] leading-snug">
                                {c.ref && c.ref !== c.label && <span className={`shrink-0 px-1.5 py-0.5 rounded-md text-[11px] font-bold ${BAND[tint]} ${BAND_TEXT[tint]}`}>{c.ref}</span>}
                                <span className="min-w-0 font-semibold text-slate-700 line-clamp-3 break-words" title={c.label}>
                                  {c.label}
                                </span>
                                {c.help && (
                                  <span className="shrink-0 mt-0.5 text-slate-400 hover:text-teal-600 cursor-help" title={c.help}>
                                    <Info className="w-3.5 h-3.5" />
                                  </span>
                                )}
                              </div>
                              <ColResizer label={c.label} width={widthOf(c)} min={140} onResize={(px) => setWidth(c.key, px)} />
                            </th>
                          );
                        })}
                        <th style={{ top: headTop }} className="sticky z-10 bg-white border-b border-slate-200" aria-hidden="true" />
                      </tr>
                    </thead>
                    <tbody>
                      {shownRows.map((r) => {
                        const i = rows.indexOf(r);
                        const f = filled(r);
                        const isDrop = drag && drag.over === r.row_id && drag.id !== r.row_id;
                        return (
                          <tr
                            key={r.row_id}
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
                            className={`group ${drag?.id === r.row_id ? 'opacity-40' : ''}`}
                            style={isDrop ? { boxShadow: `inset 0 ${drag!.pos === 'before' ? '3px' : '-3px'} 0 0 #0d9488` } : undefined}
                          >
                            <td className="sticky left-0 z-10 bg-white group-hover:bg-teal-50 border-b border-r border-slate-200 px-2 py-2 align-top">
                              <div className="flex items-start gap-1">
                                <span
                                  draggable
                                  onDragStart={(e) => {
                                    e.dataTransfer.effectAllowed = 'move';
                                    e.dataTransfer.setData('text/plain', String(r.row_id));
                                    setDrag({ id: r.row_id, over: null, pos: 'after' });
                                  }}
                                  onDragEnd={() => setDrag(null)}
                                  title="Drag to reorder"
                                  className="mt-0.5 rounded text-slate-300 hover:text-slate-600 cursor-grab active:cursor-grabbing"
                                >
                                  <GripVertical className="w-4 h-4" />
                                </span>
                                <div className="min-w-0 flex-1">
                                  <div className="text-[13px] font-semibold text-slate-900 truncate" title={entryLabel(r, i)}>
                                    {i + 1}. {entryLabel(r, i)}
                                  </div>
                                  <div className="mt-1 h-1 rounded-full bg-slate-100 overflow-hidden" title={`${f.done} of ${f.total} answered`}>
                                    <div className="h-full bg-teal-400" style={{ width: `${f.total ? Math.round((f.done / f.total) * 100) : 0}%` }} />
                                  </div>
                                  <div className="flex items-center text-[12px] text-slate-500">
                                    <span className="mr-auto tabular-nums whitespace-nowrap">
                                      {f.done} of {f.total}
                                    </span>
                                    <button type="button" onClick={() => setFormRow(r.row_id)} title="Open as a form" aria-label={`Open entry ${i + 1} as a form`} className={`${iconBtn} text-teal-700`}>
                                      <PanelRightOpen className="w-4 h-4" />
                                    </button>
                                    {canDeleteRow(r) && (
                                      <button type="button" onClick={() => setConfirmDelete(r)} title="Delete entry" aria-label={`Delete entry ${i + 1}`} className={`${iconBtn} hover:text-rose-600`}>
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </td>
                            {section.columns.map((c) => (
                              <td key={c.key} className="border-b border-r border-slate-200 px-2 py-2 align-top">
                                <RowCell
                                  row={r}
                                  col={c}
                                  uploading={uploading[`${r.row_id}:${c.key}`]}
                                  heights={cellBoxes(r.row_id, c.key)}
                                  onHeight={(b, px) => setBox(`${r.row_id}:${c.key}:${b}`, px)}
                                  width={widthOf(c)}
                                  onWidth={(px) => setWidth(c.key, px)}
                                  canRemoveFile={canRemoveFile}
                                  onChangeCell={changeCell}
                                  onAttach={attach}
                                  onOpenFile={openAtt}
                                  onRemoveFile={setConfirmRemoveFile}
                                />
                              </td>
                            ))}
                            <td className="border-b border-slate-200" />
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="shrink-0 flex items-center justify-between gap-2 px-3 sm:px-5 py-3 text-[13px] text-slate-600">
                  <span>
                    Showing {rowPage * PAGE_SIZE + 1}–{Math.min(rows.length, (rowPage + 1) * PAGE_SIZE)} of {rows.length} {rows.length === 1 ? 'entry' : 'entries'}
                  </span>
                  {rowPages > 1 && (
                    <div className="flex items-center gap-2">
                      <button type="button" disabled={rowPage === 0} onClick={() => setRowPage((p) => p - 1)} aria-label="Previous entries" className={stepBtn}>
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <span className="tabular-nums">
                        {rowPage + 1} of {rowPages}
                      </span>
                      <button type="button" disabled={rowPage >= rowPages - 1} onClick={() => setRowPage((p) => p + 1)} aria-label="Next entries" className={stepBtn}>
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
        </>
      )}

      {/* One entry as a form */}
      {form && table && section && (
        <>
          <div className="fixed inset-0 z-[84] bg-slate-900/20" onClick={() => setFormRow(null)} />
          <aside className="fixed inset-y-0 right-0 z-[85] w-full max-w-[680px] bg-white shadow-2xl flex flex-col" aria-label="Entry form">
            <div className="shrink-0 space-y-3 px-5 py-3.5 border-b border-slate-200 bg-teal-50/70">
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <div className="text-[12px] font-semibold text-teal-700">
                    {table.name} · entry {formIdx + 1} of {rows.length}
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
              {section.columns.map((c, ci) => {
                const prev = section.columns[ci - 1];
                return (
                  <div key={c.key} className="rounded-xl border border-slate-200 p-3">
                    {c.subgroup && c.subgroup !== prev?.subgroup && <div className="mb-1.5 text-[13px] font-semibold text-slate-900">{c.subgroup}</div>}
                    {c.lead && c.lead !== prev?.lead && <div className="mb-1.5 text-[13px] text-slate-600">{c.lead}</div>}
                    <div className="mb-2 flex items-start gap-2 text-[14px] leading-snug">
                      {c.ref && c.ref !== c.label && <span className={`shrink-0 px-1.5 py-0.5 rounded-md text-[11px] font-bold ${BAND[tint]} ${BAND_TEXT[tint]}`}>{c.ref}</span>}
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900">{c.label}</div>
                        {c.help && <div className="mt-1 text-[12px] text-slate-500 whitespace-pre-wrap">{c.help}</div>}
                      </div>
                    </div>
                    <RowCell
                      row={form}
                      col={c}
                      large
                      uploading={uploading[`${form.row_id}:${c.key}`]}
                      heights={cellBoxes(-form.row_id, c.key)}
                      onHeight={(b, px) => setBox(`${-form.row_id}:${c.key}:${b}`, px)}
                      canRemoveFile={canRemoveFile}
                      onChangeCell={changeCell}
                      onAttach={attach}
                      onOpenFile={openAtt}
                      onRemoveFile={setConfirmRemoveFile}
                    />
                  </div>
                );
              })}
            </div>
            <div className="shrink-0 flex items-center justify-end gap-2 px-5 py-3 border-t border-slate-200">
              {form.created_by_name && <span className="mr-auto text-[12px] text-slate-500">Added by {form.created_by_name}</span>}
              {sectionIdx < sections.length - 1 && (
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
              <Loader2 className="w-5 h-5 animate-spin text-emerald-600" /> Opening Excel view...
            </div>,
            document.body
          )}
        >
          <ExcelView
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

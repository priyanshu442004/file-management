import React, { Suspense, lazy, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ScrollTable } from '../components/ScrollTable';
import { createPortal } from 'react-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import api from '../services/api';
import { useAuth } from '../context/AuthContext';
import {
  REVIEWER_ROLES,
  hasRole,
  canRemove,
  isDoneStatus,
  AUDIT_ASSERTIONS,
  REVIEWED_STATUS,
  MODIFIED_SINCE_REVIEWED,
  canEditPredefined,
  compareWorkingItems,
} from '@shared/types';
import { ContextMenu, ConfirmDialog, MenuState, clipboard, useClipboard } from '../components/ContextMenu';
import { GuidedDocsDialog } from '../components/GuidedDocs';
import { RichTextEditor, RichTextView, looksLikeHtml, plainToHtml, sanitizeHtml, isBlankHtml, htmlToText } from '../components/RichText';
import { WordEditor, WordField, BarDropdown, toEditorHtml, fromEditorHtml } from '../components/WordEditor';
import { AttachmentPreview } from '../components/AttachmentPreview';
import { uploadAttachment, formatSize, fetchAttachmentBlob, MAX_ATTACHMENT_BYTES } from '../utils/attachments';
import { TrialBalancePanel, WorkingItemTb, tbSheetRows } from '../components/TrialBalancePanel';
import { ColResizer, useStoredSizes } from '../components/ColumnResize';
import { ClampText } from '../components/ClampText';
import { CardGrid, CHIP, Grip, ItemCard, PanelHeader, PanelItem, PanelSearch, ViewToggle, Workspace, useViewMode } from '../components/Workspace';
import { exportDocx, importDocx } from '../utils/docx';
import { readSheetRows, namesFromRows, downloadXlsx } from '../utils/sheet';
import { CopyLinkButton } from '../components/CopyLinkButton';
import { checklistPath } from '../utils/links';
import { procedureHeading, procedureTitle, STATUS_STYLE, statusLabel } from '../utils/checklist';
import {
  ArrowLeft,
  Lock,
  Plus,
  Trash2,
  Pencil,
  Check,
  X,
  Maximize2,
  CheckCircle2,
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  MessageSquareText,
  ClipboardList,
  Paperclip,
  FileText,
  ChevronDown,
  Table2,
  Scale,
  Loader2,
  Download,
  GripVertical,
  Tag,
  Save,
  ShieldCheck,
  History,
  Folder,
  FolderOpen,
  FileSpreadsheet,
  BookOpenCheck,
  Copy,
  Scissors,
  ClipboardPaste,
  ExternalLink,
  Home,
  Eye,
  EyeOff,
  Upload,
  FileDown,
  FileUp,
  ListPlus,
  Sheet,
} from 'lucide-react';

// The spreadsheet grid is large: it only loads when a workbook is opened
const ExcelView = lazy(() => import('../components/ExcelView'));
const ChecklistTableView = lazy(() => import('../components/ChecklistTableView'));

/** Current status as a colour-coded pill. */
const StatusPill: React.FC<{ value: string; large?: boolean }> = ({ value, large }) => {
  const st = STATUS_STYLE[value] || STATUS_STYLE['Not Started'];
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border font-semibold whitespace-nowrap ${
        large ? 'text-xs' : 'text-[11px]'
      } ${st.pill}`}
    >
      <span className={`w-2 h-2 rounded-full ${st.dot}`} />
      {statusLabel(value)}
    </span>
  );
};

/**
 * The statuses a user can pick (stored value -> label via statusLabel). "Started" is not offered:
 * saving a draft sets it. 'Modified Since Reviewed' is also set automatically.
 */
const STATUS_OPTIONS: string[] = ['Not Started', 'Completed', REVIEWED_STATUS, MODIFIED_SINCE_REVIEWED];

/** Colour-coded status dropdown. The menu renders in a portal so the scrolling table can't clip it. */
const StatusSelect: React.FC<{ value: string; canReview: boolean; onChange: (v: string) => void; large?: boolean }> = ({
  value,
  canReview,
  onChange,
  large,
}) => {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const style = STATUS_STYLE[value] || STATUS_STYLE['Not Started'];
  const current = value;

  useLayoutEffect(() => {
    if (!open || !btnRef.current) return;
    const r = btnRef.current.getBoundingClientRect();
    const menuH = STATUS_OPTIONS.length * 36 + 10;
    const below = window.innerHeight - r.bottom > menuH + 8;
    setPos({ top: below ? r.bottom + 4 : r.top - menuH - 4, left: Math.min(r.left, window.innerWidth - 200), width: Math.max(r.width, 190) });

    const close = () => setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('resize', close);
    document.addEventListener('scroll', close, true);
    document.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('resize', close);
      document.removeEventListener('scroll', close, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={`w-full inline-flex items-center justify-between gap-1.5 py-1.5 pl-2.5 pr-2 rounded-full border text-left font-semibold cursor-pointer focus:outline-none focus:ring-2 focus:ring-blue-500 ${
          large ? 'text-xs' : 'text-[12px]'
        } ${style.pill}`}
      >
        <span className="inline-flex items-center gap-1.5 leading-tight">
          <span className={`w-2 h-2 rounded-full shrink-0 ${style.dot}`} />
          {statusLabel(value)}
        </span>
        <ChevronDown className={`w-3.5 h-3.5 shrink-0 opacity-70 transition ${open ? 'rotate-180' : ''}`} />
      </button>

      {open &&
        pos &&
        createPortal(
          <>
            <div className="fixed inset-0 z-[80]" onClick={() => setOpen(false)} />
            <div
              role="listbox"
              style={{ top: pos.top, left: pos.left, width: pos.width }}
              className="fixed z-[81] bg-white rounded-xl border border-slate-200 shadow-xl p-1.5 space-y-0.5"
            >
              {STATUS_OPTIONS.map((st) => {
                const s = STATUS_STYLE[st];
                const active = st === current;
                const locked = st === REVIEWED_STATUS && !canReview;
                return (
                  <button
                    key={st}
                    type="button"
                    role="option"
                    aria-selected={active}
                    disabled={locked}
                    title={locked ? 'Only reviewers (Senior and above) can mark Reviewed' : undefined}
                    onClick={() => {
                      setOpen(false);
                      if (!active) onChange(st);
                    }}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition ${
                      active ? s.pill : 'border-transparent text-slate-700 hover:bg-slate-50'
                    } ${locked ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'}`}
                  >
                    <span className="inline-flex items-center gap-2">
                      <span className={`w-2.5 h-2.5 rounded-full ${s.dot}`} />
                      {statusLabel(st)}
                    </span>
                    {active ? <Check className="w-3.5 h-3.5" /> : locked ? <Lock className="w-3 h-3" /> : null}
                  </button>
                );
              })}
            </div>
          </>,
          document.body
        )}
    </>
  );
};

/** Assertion chips with a picker of the standard assertions (plus a free-text one). */
const AssertionCell: React.FC<{ value: string; readOnly?: boolean; onSave: (v: string) => void }> = ({ value, readOnly, onSave }) => {
  const [open, setOpen] = useState(false);
  const selected = (value || '').split(',').map((x) => x.trim()).filter(Boolean);
  const [draft, setDraft] = useState<string[]>(selected);
  const [custom, setCustom] = useState('');

  useEffect(() => {
    if (!open) return;
    setDraft(selected);
    setCustom('');
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const toggle = (a: string) => setDraft((d) => (d.includes(a) ? d.filter((x) => x !== a) : [...d, a]));
  const extras = draft.filter((d) => !(AUDIT_ASSERTIONS as readonly string[]).includes(d));

  return (
    <div className="space-y-1">
      {selected.length ? (
        <div className="flex flex-wrap gap-1">
          {selected.map((a) => (
            <span key={a} className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 text-[11px] font-semibold">
              {a}
            </span>
          ))}
        </div>
      ) : (
        <div className="text-slate-400 italic text-xs">—</div>
      )}
      {!readOnly && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:text-blue-900 cursor-pointer"
        >
          {selected.length ? <Pencil className="w-3 h-3" /> : <Plus className="w-3 h-3" />} {selected.length ? 'Edit' : 'Add'}
        </button>
      )}
      {open &&
        createPortal(
          <div className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm" onClick={() => setOpen(false)}>
            <div role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()} className="w-full max-w-sm bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
              <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 bg-slate-50">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Tag className="w-4 h-4 text-blue-600" /> Assertions
                </h3>
                <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="p-1 rounded text-slate-400 hover:text-slate-700 cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-4 space-y-3">
                <div className="grid grid-cols-2 gap-1.5">
                  {[...AUDIT_ASSERTIONS, ...extras].map((a) => (
                    <label key={a} className="flex items-center gap-2 px-2 py-1.5 rounded-lg border border-slate-200 text-xs cursor-pointer hover:bg-slate-50">
                      <input type="checkbox" checked={draft.includes(a)} onChange={() => toggle(a)} className="accent-blue-600" />
                      {a}
                    </label>
                  ))}
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const c = custom.replace(/,/g, ' ').trim();
                    if (c && !draft.includes(c)) setDraft((d) => [...d, c]);
                    setCustom('');
                  }}
                  className="flex gap-2"
                >
                  <input
                    value={custom}
                    onChange={(e) => setCustom(e.target.value)}
                    placeholder="Other assertion..."
                    className="flex-1 px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  />
                  <button type="submit" className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer">
                    Add
                  </button>
                </form>
              </div>
              <div className="flex justify-end gap-2 px-5 py-3 border-t border-slate-200 bg-slate-50">
                <button type="button" onClick={() => setOpen(false)} className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer">
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onSave(draft.join(', '));
                    setOpen(false);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" /> Save
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};

/** Modal used by every column that has an Add / Edit button (observations, query sheet). */
const TextEntryModal: React.FC<{
  title: string;
  subtitle?: string;
  initial: string;
  placeholder: string;
  onCancel: () => void;
  onSave: (v: string) => void;
}> = ({ title, subtitle, initial, placeholder, onCancel, onSave }) => {
  const startHtml = useMemo(() => (looksLikeHtml(initial) ? sanitizeHtml(initial) : plainToHtml(initial || '')), [initial]);
  const [draft, setDraft] = useState(startHtml);
  const cleaned = isBlankHtml(draft) ? '' : sanitizeHtml(draft);
  const changed = cleaned !== (isBlankHtml(startHtml) ? '' : startHtml);
  const save = () => changed && onSave(cleaned);
  const chars = (new DOMParser().parseFromString(cleaned, 'text/html').body.textContent || '').length;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onCancel]);

  return createPortal(
    <div className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm" onClick={onCancel}>
      <div
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-visible"
      >
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-200 bg-white">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0 shadow-sm">
              <MessageSquareText className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900">{title}</h3>
              {subtitle && <p className="text-[12px] text-slate-500 mt-0.5 line-clamp-2">{subtitle}</p>}
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-2">
          <RichTextEditor initialHtml={startHtml} placeholder={placeholder} onChange={setDraft} onSubmit={save} autoFocus />
          <div className="flex justify-between text-[11px] text-slate-400">
            <span>Use the toolbar (or Ctrl + B / I / U) to format. Links pasted here become clickable. Ctrl + Enter to save.</span>
            <span>{chars} characters</span>
          </div>
        </div>

        <div className="flex justify-end gap-2 px-5 py-3.5 border-t border-slate-200 bg-slate-50">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!changed}
            onClick={save}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer shadow-sm"
          >
            <Check className="w-3.5 h-3.5" /> Save
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

/** Text cell that shows linkified text; Add / Edit opens the entry modal. */
const ModalTextCell: React.FC<{
  value: string;
  placeholder: string;
  canEdit: boolean;
  onSave: (v: string) => void;
  modalTitle: string;
  modalSubtitle?: string;
  emptyText?: string;
  footer?: React.ReactNode;
}> = ({ value, placeholder, canEdit, onSave, modalTitle, modalSubtitle, emptyText = '—', footer }) => {
  const [open, setOpen] = useState(false);
  return (
    <div className="space-y-1">
      <div className="text-xs text-slate-800 break-words leading-relaxed">
        {value ? <RichTextView value={value} /> : <span className="text-slate-400 italic">{emptyText}</span>}
      </div>
      {footer}
      {canEdit && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:text-blue-900 cursor-pointer"
        >
          {value ? <Pencil className="w-3 h-3" /> : <Plus className="w-3 h-3" />} {value ? 'Edit' : 'Add'}
        </button>
      )}
      {open && (
        <TextEntryModal
          title={`${value ? 'Edit' : 'Add'} ${modalTitle}`}
          subtitle={modalSubtitle}
          initial={value || ''}
          placeholder={placeholder}
          onCancel={() => setOpen(false)}
          onSave={(v) => {
            onSave(v);
            setOpen(false);
          }}
        />
      )}
    </div>
  );
};

/** Working paper files attached to a sub checklist point (saved in Blob storage, listed from the database). */
type WpAttachment = {
  attachment_id: number;
  file_name: string;
  file_size?: number | null;
  uploaded_at?: string;
  uploaded_by?: number;
  uploader?: { name: string } | null;
};
const WpRefCell: React.FC<{
  subId: number;
  attachments: WpAttachment[];
  canRemove: (a: WpAttachment) => boolean;
  onChanged: () => void;
  onToast: (type: 'success' | 'error', message: string) => void;
  readOnly?: boolean;
}> = ({ subId, attachments, canRemove, onChanged, onToast, readOnly }) => {
  const [uploading, setUploading] = useState<{ name: string; pct: number }[]>([]);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [preview, setPreview] = useState<WpAttachment | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const attach = async (list: FileList | null) => {
    if (!list || list.length === 0) return;
    const files = Array.from(list);
    const tooBig = files.filter((f) => f.size > MAX_ATTACHMENT_BYTES);
    if (tooBig.length) onToast('error', `${tooBig.map((f) => f.name).join(', ')} is over the 500 MB limit.`);
    const ok = files.filter((f) => f.size <= MAX_ATTACHMENT_BYTES);
    if (!ok.length) return;

    setUploading((u) => [...u, ...ok.map((f) => ({ name: f.name, pct: 0 }))]);
    let saved = 0;
    for (const f of ok) {
      try {
        await uploadAttachment(subId, f, (pct) =>
          setUploading((u) => u.map((x) => (x.name === f.name ? { ...x, pct } : x)))
        );
        saved++;
      } catch (err: any) {
        onToast('error', err.response?.data?.error || err.message || `Could not upload ${f.name}.`);
      } finally {
        setUploading((u) => {
          const i = u.findIndex((x) => x.name === f.name);
          return i === -1 ? u : [...u.slice(0, i), ...u.slice(i + 1)];
        });
      }
    }
    if (saved) {
      onChanged();
      onToast('success', saved === 1 ? `Attached ${ok[0].name}` : `Attached ${saved} files`);
    }
  };

  // Opens the file in a preview window first; Download is in its header
  const open = (a: WpAttachment) => setPreview(a);
  const previewModal = preview && (
    <AttachmentPreview
      name={preview.file_name}
      mime={(preview as any).mime_type}
      sizeText={formatSize(preview.file_size)}
      load={() => fetchAttachmentBlob(preview.attachment_id)}
      onClose={() => setPreview(null)}
    />
  );

  const download = async (a: WpAttachment) => {
    try {
      setBusyId(a.attachment_id);
      const url = URL.createObjectURL(await fetchAttachmentBlob(a.attachment_id));
      const link = document.createElement('a');
      link.href = url;
      link.download = a.file_name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch {
      onToast('error', `Could not download ${a.file_name}.`);
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (a: WpAttachment) => {
    try {
      setBusyId(a.attachment_id);
      await api.delete(`/sub-items/attachments/${a.attachment_id}`);
      onChanged();
      onToast('success', `Removed ${a.file_name}`);
    } catch (err: any) {
      onToast('error', err.response?.data?.error || `Could not remove ${a.file_name}.`);
    } finally {
      setBusyId(null);
    }
  };

  const chips = (
    <div className="space-y-1">
      {attachments.map((a) => (
        <div
          key={a.attachment_id}
          className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-slate-50 border border-slate-200 text-[11px]"
          title={`${a.file_name}${a.uploader?.name ? ` — attached by ${a.uploader.name}` : ''}`}
        >
          {busyId === a.attachment_id ? (
            <Loader2 className="w-3 h-3 text-blue-600 animate-spin shrink-0" />
          ) : (
            <FileText className="w-3 h-3 text-blue-700 shrink-0" />
          )}
          <button
            type="button"
            onClick={() => open(a)}
            title={`Preview ${a.file_name}`}
            className="min-w-0 truncate font-semibold text-blue-700 hover:underline text-left cursor-pointer"
          >
            {a.file_name}
          </button>
          <span className="text-slate-400 shrink-0">{formatSize(a.file_size)}</span>
          <span className="ml-auto flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => download(a)}
              aria-label={`Download ${a.file_name}`}
              className="text-slate-400 hover:text-blue-700 cursor-pointer"
            >
              <Download className="w-3 h-3" />
            </button>
            {!readOnly && canRemove(a) && (
              <button
                type="button"
                onClick={() => remove(a)}
                aria-label={`Remove ${a.file_name}`}
                className="text-slate-400 hover:text-red-600 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </span>
        </div>
      ))}
      {uploading.map((u, i) => (
        <div key={`up-${i}`} className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-blue-50 border border-blue-200 text-[11px]">
          <Loader2 className="w-3 h-3 text-blue-600 animate-spin shrink-0" />
          <span className="truncate font-semibold text-slate-700">{u.name}</span>
          <span className="ml-auto text-slate-400 shrink-0">{u.pct ? `${u.pct}%` : 'Uploading…'}</span>
        </div>
      ))}
    </div>
  );

  if (readOnly) {
    return attachments.length ? (
      <>
        {chips}
        {previewModal}
      </>
    ) : (
      <span className="text-slate-400">—</span>
    );
  }

  return (
    <div className="space-y-1.5">
      {previewModal}
      {(attachments.length > 0 || uploading.length > 0) && chips}
      <input
        ref={inputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          attach(e.target.files);
          e.target.value = '';
        }}
      />
      <button
        type="button"
        title="Any file type, up to 500 MB"
        onClick={() => inputRef.current?.click()}
        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-dashed border-blue-300 bg-blue-50/60 text-[11px] font-semibold text-blue-700 hover:bg-blue-100 cursor-pointer"
      >
        <Paperclip className="w-3 h-3" /> Attach file
      </button>
    </div>
  );
};

const splitAssertions = (v: string) => (v || '').split(',').map((x) => x.trim()).filter(Boolean);
const escapeText = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]!));

/** Name of a point for titles: "Sub-Head — procedure", plain text. */
export const pointName = (s: any) => {
  const proc = htmlToText(s.description || '').replace(/\s+/g, ' ').trim();
  return s.sub_head ? `${s.sub_head}${proc ? ` — ${proc}` : ''}` : proc || `Point ${s.sno}`;
};

/** Status list for the Word status bar (same colours as the table's status dropdown). */
const StatusList: React.FC<{ value: string; current: string; canReview: boolean; onPick: (v: string) => void }> = ({ value, current, canReview, onPick }) => (
  <div className="space-y-1">
    {STATUS_OPTIONS.map((st) => {
      const sty = STATUS_STYLE[st];
      const active = st === value;
      const locked = st === REVIEWED_STATUS && !canReview && current !== REVIEWED_STATUS;
      return (
        <button
          key={st}
          type="button"
          disabled={locked}
          title={locked ? 'Only reviewers (Senior and above) can mark Reviewed' : undefined}
          onClick={() => onPick(st)}
          className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition ${
            active ? sty.pill : 'border-transparent text-slate-700 hover:bg-slate-50'
          } ${locked ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'}`}
        >
          <span className="inline-flex items-center gap-2">
            <span className={`w-2.5 h-2.5 rounded-full ${sty.dot}`} />
            {statusLabel(st)}
          </span>
          {active ? <Check className="w-3.5 h-3.5" /> : locked ? <Lock className="w-3 h-3" /> : null}
        </button>
      );
    })}
  </div>
);

/**
 * Word-style editor for one sub checklist point: Sub-Head, Audit Procedure and Procedures Performed
 * on a page, with the client as the title. Assertions, attachments and status sit in the status bar
 * as compact dropdowns. Import / download Word; an empty point can switch to Excel (and an empty workbook back to Word).
 */
const SubPointEditor: React.FC<{
  sub: any;
  clientName: string;
  canEditProcedure: boolean;
  canReview: boolean;
  isPartner: boolean;
  saving: boolean;
  onSwitchToExcel?: (hasText: boolean) => void;
  onCancel: () => void;
  onSave: (data: Record<string, any>) => void;
  onAttachmentsChanged: () => void;
  onToast: (type: 'success' | 'error', message: string) => void;
}> = ({ sub, clientName, canEditProcedure, canReview, isPartner, saving, onSwitchToExcel, onCancel, onSave, onAttachmentsChanged, onToast }) => {
  const valsRef = useRef<Record<string, string>>({});
  const [, force] = useState(0);
  const [assertions, setAssertions] = useState<string[]>(() => splitAssertions(sub.assertion));
  const [custom, setCustom] = useState('');
  const currentStatus = sub.status;
  const [status, setStatus] = useState<string>(currentStatus);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const locked = 'Only a Partner, Admin or Manager can change this text';

  const fields: WordField[] = useMemo(
    () => [
      { key: 'sub_head', label: 'Sub-Head', value: sub.sub_head || '', editable: canEditProcedure, singleLine: true, placeholder: 'e.g. Revenue from Operations', lockedReason: locked },
      { key: 'description', label: 'Audit Procedure', value: sub.description || '', editable: canEditProcedure, placeholder: 'The audit procedure to perform...', lockedReason: locked },
      {
        key: 'procedure_performed',
        label: 'Procedures Performed',
        value: sub.procedure_performed || '',
        editable: true,
        main: true,
        placeholder: 'Work done, evidence examined and conclusion...',
      },
    ],
    [sub.sub_id] // eslint-disable-line react-hooks/exhaustive-deps
  );

  /** What would be saved now (only fields that really changed). */
  const pending = (statusOverride?: string): Record<string, any> | string => {
    const v = valsRef.current;
    const data: Record<string, any> = {};
    if (v.sub_head !== undefined && canEditProcedure) {
      const head = v.sub_head.replace(/\s+/g, ' ').trim();
      if (head !== (sub.sub_head || '')) data.sub_head = head;
    }
    if (v.description !== undefined && canEditProcedure) {
      const d = fromEditorHtml(v.description);
      if (!d) return 'Audit procedure text cannot be empty.';
      if (d !== (sub.description || '') && sanitizeHtml(v.description) !== toEditorHtml(sub.description || '')) data.description = d;
    }
    if (v.procedure_performed !== undefined) {
      const p = fromEditorHtml(v.procedure_performed);
      if (p !== (sub.procedure_performed || '') && sanitizeHtml(v.procedure_performed) !== toEditorHtml(sub.procedure_performed || '')) data.procedure_performed = p;
    }
    const a = assertions.join(', ');
    if (a !== splitAssertions(sub.assertion).join(', ')) data.assertion = a;
    const next = statusOverride ?? status;
    if (next !== currentStatus) data.status = next;
    return data;
  };

  const save = (statusOverride?: string) => {
    const next = statusOverride ?? status;
    if (next === REVIEWED_STATUS && next !== currentStatus && !canReview) {
      onToast('error', 'Only reviewers (Senior and above) can mark a point as Reviewed.');
      return;
    }
    const data = pending(statusOverride);
    if (typeof data === 'string') {
      onToast('error', data);
      return;
    }
    if (Object.keys(data).length === 0) {
      onCancel();
      return;
    }
    onSave(data);
  };
  const close = () => {
    const data = pending();
    if (typeof data === 'string' || Object.keys(data).length) setConfirmLeave(true);
    else onCancel();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'Enter' || e.key.toLowerCase() === 's')) {
        e.preventDefault();
        save();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  const htmlOf = (key: string, stored: string) => (valsRef.current[key] !== undefined ? valsRef.current[key] : toEditorHtml(stored || ''));
  const download = async () => {
    try {
      const head = valsRef.current.sub_head !== undefined ? valsRef.current.sub_head : sub.sub_head || '';
      await exportDocx({
        title: clientName,
        subtitle: `${detailTitle(sub)}`,
        fileName: `${clientName} - ${pointName(sub)}`.slice(0, 100),
        sections: [
          { heading: 'Sub-Head', html: escapeText(head) },
          { heading: 'Audit Procedure', html: htmlOf('description', sub.description) },
          { heading: 'Procedures Performed', html: htmlOf('procedure_performed', sub.procedure_performed) },
          { heading: 'Assertions', html: escapeText(assertions.join(', ')) },
          ...(sub.observations_remarks ? [{ heading: 'Audit Observations', html: toEditorHtml(sub.observations_remarks) }] : []),
        ],
      });
    } catch {
      onToast('error', 'Could not create the Word file.');
    }
  };

  const toggle = (a: string) => setAssertions((d) => (d.includes(a) ? d.filter((x) => x !== a) : [...d, a]));
  const extras = assertions.filter((d) => !(AUDIT_ASSERTIONS as readonly string[]).includes(d));
  const stStyle = STATUS_STYLE[status] || STATUS_STYLE['Not Started'];
  const attachments = sub.attachments || [];

  return (
    <>
      <WordEditor
        title={clientName}
        subtitle={pointName(sub)}
        badge={`#${sub.sno}`}
        fields={fields}
        busy={saving}
        info={sub.updated_at ? `Word document · last saved ${new Date(sub.updated_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}` : 'Word document'}
        dirty={(() => {
          const d = pending();
          return typeof d === 'string' || Object.keys(d).length > 0;
        })()}
        onChange={(v) => {
          valsRef.current = v;
          force((n) => n + 1);
        }}
        onClose={close}
        onImport={async (f) => {
          try {
            const html = await importDocx(f);
            onToast('success', `Imported ${f.name} into Procedures Performed.`);
            return html;
          } catch {
            onToast('error', `Could not read ${f.name}. Only .docx files can be imported.`);
            return '';
          }
        }}
        onDownload={download}
        onSwitchToExcel={
          onSwitchToExcel
            ? () => onSwitchToExcel(!isBlankHtml(htmlOf('procedure_performed', sub.procedure_performed)))
            : undefined
        }
        actions={
          <>
            <button
              type="button"
              disabled={saving}
              title="Save and mark this point Modified Since Reviewed"
              onClick={() => save(MODIFIED_SINCE_REVIEWED)}
              className="hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/30 text-xs font-semibold hover:bg-white/10 disabled:opacity-50 cursor-pointer"
            >
              <History className="w-3.5 h-3.5" /> Modified Since Reviewed
            </button>
            <button
              type="button"
              disabled={saving}
              title="Save (Ctrl + S)"
              onClick={() => save()}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-white text-[#2b579a] text-xs font-bold hover:bg-blue-50 disabled:opacity-50 cursor-pointer shadow-sm"
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />} Save
            </button>
          </>
        }
        statusBar={
          <>
            <BarDropdown
              title="Assertions"
              width={320}
              label={
                <>
                  <Tag className="w-3.5 h-3.5" /> Assertions{assertions.length ? ` (${assertions.length})` : ''} <ChevronDown className="w-3 h-3" />
                </>
              }
            >
              {() => (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-1">
                    {[...AUDIT_ASSERTIONS, ...extras].map((a) => (
                      <label
                        key={a}
                        className={`flex items-center gap-1.5 px-2 py-1 rounded-md border text-[12px] cursor-pointer ${
                          assertions.includes(a) ? 'border-blue-300 bg-blue-50 text-blue-800 font-semibold' : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                        }`}
                      >
                        <input type="checkbox" checked={assertions.includes(a)} onChange={() => toggle(a)} className="accent-blue-600 w-3 h-3" />
                        {a}
                      </label>
                    ))}
                  </div>
                  <input
                    value={custom}
                    onChange={(e) => setCustom(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        const c = custom.replace(/,/g, ' ').trim();
                        if (c && !assertions.includes(c)) setAssertions((d) => [...d, c]);
                        setCustom('');
                      }
                    }}
                    placeholder="Other assertion, then Enter..."
                    className="w-full px-2 py-1 text-[12px] rounded-md border border-slate-300 focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  />
                </div>
              )}
            </BarDropdown>
            <BarDropdown
              title="Attachments"
              width={340}
              label={
                <>
                  <Paperclip className="w-3.5 h-3.5" /> Attachments{attachments.length ? ` (${attachments.length})` : ''} <ChevronDown className="w-3 h-3" />
                </>
              }
            >
              {() => (
                <div>
                  <WpRefCell subId={sub.sub_id} attachments={attachments} canRemove={() => isPartner} onChanged={onAttachmentsChanged} onToast={onToast} />
                  <p className="mt-1 text-[11px] text-slate-400">Files save as soon as they upload. Click a file to preview it.</p>
                </div>
              )}
            </BarDropdown>
            <BarDropdown
              title="Status"
              width={220}
              label={
                <span className={`inline-flex items-center gap-1.5 px-1.5 -mx-1 rounded-full ${stStyle.pill} border`}>
                  <span className={`w-2 h-2 rounded-full ${stStyle.dot}`} /> {statusLabel(status)} <ChevronDown className="w-3 h-3" />
                </span>
              }
            >
              {(closeMenu) => (
                <StatusList
                  value={status}
                  current={currentStatus}
                  canReview={canReview}
                  onPick={(v) => {
                    setStatus(v);
                    closeMenu();
                  }}
                />
              )}
            </BarDropdown>
          </>
        }
      />
      <ConfirmDialog
        open={confirmLeave}
        title="Close without saving?"
        message="Your changes to this point are not saved."
        confirmLabel="Discard changes"
        danger
        onCancel={() => setConfirmLeave(false)}
        onConfirm={() => {
          setConfirmLeave(false);
          onCancel();
        }}
      />
    </>
  );
};
const detailTitle = (s: any) => pointName(s);


export const SubChecklist: React.FC = () => {
  const { engagementId: engParam, workingId: wiParam } = useParams();
  const engagementId = Number(engParam);
  const workingId = Number(wiParam);
  const [searchParams, setSearchParams] = useSearchParams();
  const highlightId = Number(searchParams.get('point')) || null;
  const folderId = Number(searchParams.get('f')) || null;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const isReviewer = hasRole(user?.role, REVIEWER_ROLES);
  const isPartner = canRemove(user?.role); // partners: remove anything
  const canEditDefaults = canEditPredefined(user?.role); // partner / admin / manager: edit predefined points, cut & paste
  const canEditDesc = (s: any) => !s.is_default || canEditDefaults;
  const [excelId, setExcelId] = useState<number | null>(null);
  const [tableId, setTableId] = useState<number | null>(null);
  /** the Excel copy kept from before a checklist became tables, opened read only */
  const [oldCopyId, setOldCopyId] = useState<number | null>(null);
  const [view, setView] = useViewMode();
  const [detailsId, setDetailsId] = useState<number | null>(null);
  const [panelSearch, setPanelSearch] = useState('');
  const [panelReady, setPanelReady] = useState(false);
  const [showDocs, setShowDocs] = useState(false);
  const [menu, setMenu] = useState<MenuState>(null);
  const [confirmMenuDelete, setConfirmMenuDelete] = useState<any | null>(null);
  const clip = useClipboard();
  const [selected, setSelected] = useState<number[]>([]);
  const [showHidden, setShowHidden] = useState(false);
  const [renameItem, setRenameItem] = useState<any | null>(null);
  const [renameText, setRenameText] = useState('');
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [confirmToExcel, setConfirmToExcel] = useState<any | null>(null);
  const [newKind, setNewKind] = useState<'point' | 'excel' | 'folder' | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [colWidths, setColW] = useStoredSizes('auditflow_cols_points');
  const [headingEdit, setHeadingEdit] = useState<string | null>(null);
  const [excelMenu, setExcelMenu] = useState(false);
  const namesRef = useRef<HTMLInputElement>(null);
  const wpRef = useRef<HTMLInputElement>(null);
  const newInputRef = useRef<HTMLInputElement>(null);

  const [newPoint, setNewPoint] = useState('');
  const [largeView, setLargeView] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [dragId, setDragId] = useState<number | null>(null);
  const [dragOverId, setDragOverId] = useState<number | null>(null);
  const scrolledRef = useRef<number | null>(null);
  // The checklist that is open stays in sight in the panel
  useEffect(() => {
    const el = document.querySelector<HTMLElement>('[data-active="true"]');
    const box = el?.parentElement;
    if (el && box && (el.offsetTop < box.scrollTop || el.offsetTop + el.offsetHeight > box.scrollTop + box.clientHeight)) box.scrollTop = el.offsetTop - box.clientHeight / 3;
  }, [workingId, engParam, panelReady]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3000);
    return () => clearTimeout(t);
  }, [toast]);

  const detailKey = ['workingItemDetail', workingId];
  const { data: detail, isLoading, isError } = useQuery<any>({
    queryKey: detailKey,
    queryFn: async () => (await api.get(`/working-items/${workingId}/detail`)).data.data,
    enabled: !!workingId,
  });

  // Trial balance lines linked to this checklist (shown on its lead schedule)
  const { data: tb, isLoading: tbLoading } = useQuery<WorkingItemTb | null>({
    queryKey: ['workingItemTb', workingId],
    queryFn: async () => (await api.get(`/working-items/${workingId}/trial-balance`)).data.data,
    enabled: !!workingId,
    staleTime: 60 * 1000,
  });
  const tbLeadIds = useMemo(() => new Set((tb?.lines || []).map((l) => l.lead_sub_id).filter(Boolean) as number[]), [tb]);

  // Sibling rows (for previous / next navigation)
  const { data: siblings } = useQuery<any[]>({
    queryKey: ['workingItems', engagementId],
    queryFn: async () => (await api.get(`/working-items/engagement/${engagementId}`)).data.data,
    enabled: !!engagementId,
    staleTime: 60 * 1000,
  });

  const ordered = useMemo(
    () => [...(siblings || [])].filter((w) => !w.is_hidden || w.working_id === workingId).sort(compareWorkingItems),
    [siblings, workingId]
  );
  useEffect(() => setPanelReady(!!siblings && !!detail), [siblings, detail]);
  const pos = ordered.findIndex((w) => w.working_id === workingId);
  const prev = pos > 0 ? ordered[pos - 1] : null;
  const next = pos >= 0 && pos < ordered.length - 1 ? ordered[pos + 1] : null;

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: detailKey });
    queryClient.invalidateQueries({ queryKey: ['workingItems', engagementId] });
    queryClient.invalidateQueries({ queryKey: ['engagements'] });
    queryClient.invalidateQueries({ queryKey: ['dashboardMetrics'] });
  };

  const onErr = (err: any) => setToast({ type: 'error', message: err.response?.data?.error || 'Action failed.' });

  const patchSubItem = (subId: number, patch: Record<string, any>) =>
    queryClient.setQueryData(detailKey, (old: any) =>
      old ? { ...old, sub_items: old.sub_items.map((x: any) => (x.sub_id === subId ? { ...x, ...patch } : x)) } : old
    );

  const updateMutation = useMutation({
    mutationFn: async ({ subId, data }: { subId: number; data: Record<string, any> }) =>
      (await api.put(`/sub-items/${subId}`, data)).data,
    // Show the change right away; the refetch below confirms it
    onMutate: ({ subId, data }) => patchSubItem(subId, data),
    onSuccess: (res, { subId }) => {
      if (res?.data) patchSubItem(subId, res.data);
      invalidate();
      setToast({
        type: 'success',
        message: res?.data?.status === MODIFIED_SINCE_REVIEWED ? 'Saved — marked "Modified Since Reviewed".' : 'Saved.',
      });
    },
    onError: (err: any) => {
      invalidate();
      onErr(err);
    },
  });

  const addMutation = useMutation({
    mutationFn: async ({ description, descriptions, kind }: { description?: string; descriptions?: string[]; kind: string }) =>
      (await api.post(`/working-items/${workingId}/sub-items`, { description, descriptions, item_kind: kind, parent_sub_id: folderId })).data,
    onSuccess: (res) => {
      // Put the new row in the table immediately instead of waiting for the refetch
      const created = res?.data;
      if (created) {
        queryClient.setQueryData(detailKey, (old: any) =>
          old && !old.sub_items.some((x: any) => x.sub_id === created.sub_id)
            ? { ...old, sub_items: [...old.sub_items, created] }
            : old
        );
      }
      setNewPoint('');
      invalidate();
      const n = res?.created || 1;
      setToast({ type: 'success', message: n > 1 ? `${n} sub checklists added.` : 'Sub checklist added.' });
    },
    onError: onErr,
  });

  const deleteMutation = useMutation({
    mutationFn: async (subId: number) => (await api.delete(`/sub-items/${subId}`)).data,
    onSuccess: () => {
      invalidate();
      setToast({ type: 'success', message: 'Audit procedure removed.' });
    },
    onError: onErr,
  });

  const reorderMutation = useMutation({
    mutationFn: async (order: number[]) =>
      (await api.put(`/working-items/${workingId}/sub-items/order`, { order, parent_sub_id: folderId })).data,
    onMutate: (order: number[]) =>
      queryClient.setQueryData(detailKey, (old: any) => {
        if (!old) return old;
        const pos = new Map(order.map((id, i) => [id, i + 1]));
        const items = old.sub_items.map((x: any) => (pos.has(x.sub_id) ? { ...x, sno: pos.get(x.sub_id) } : x));
        return { ...old, sub_items: [...items].sort((a: any, b: any) => a.sno - b.sno) };
      }),
    onSuccess: () => {
      invalidate();
      setToast({ type: 'success', message: 'Order saved.' });
    },
    onError: (err: any) => {
      invalidate();
      onErr(err);
    },
  });

  const allItems: any[] = detail?.sub_items || [];
  // The list on screen: the top level, or the folder being browsed
  const levelItems: any[] = useMemo(
    () => allItems.filter((x) => (x.parent_sub_id ?? null) === folderId).sort((a, b) => a.sno - b.sno),
    [allItems, folderId]
  );
  const hiddenCount = levelItems.filter((x) => x.is_hidden).length;
  const subItems: any[] = useMemo(() => levelItems.filter((x) => showHidden || !x.is_hidden), [levelItems, showHidden]);
  const itemById = useMemo(() => new Map(allItems.map((x) => [x.sub_id, x])), [allItems]);
  const currentFolder = folderId ? itemById.get(folderId) : null;
  const trail: any[] = [];
  for (let f = currentFolder; f; f = f.parent_sub_id ? itemById.get(f.parent_sub_id) : null) trail.unshift(f);
  const openFolder = (id: number | null) => {
    const next = new URLSearchParams();
    if (id) next.set('f', String(id));
    setSearchParams(next);
  };
  const childCount = (id: number) => allItems.filter((x) => x.parent_sub_id === id).length;

  // ---------------- Right-click: cut / copy / paste / delete ----------------
  const pasteMutation = useMutation({
    mutationFn: async (p: { after?: number | null; parent: number | null }) => {
      const ids = clip!.ids?.length ? clip!.ids : [clip!.id];
      // Pasting each one after the same row in reverse keeps the copied order
      const seq = p.after ? [...ids].reverse() : ids;
      for (const id of seq) {
        await api.post('/sub-items/paste', {
          mode: clip!.mode,
          source_sub_id: id,
          target_working_id: workingId,
          target_parent_sub_id: p.parent,
          after_sub_id: p.after || null,
        });
      }
      return ids.length;
    },
    onSuccess: (n) => {
      const moved = clip?.mode === 'cut';
      if (moved) clipboard.set(null);
      setSelected([]);
      queryClient.invalidateQueries({ queryKey: ['workingItemDetail'] });
      queryClient.invalidateQueries({ queryKey: ['workingItems'] });
      queryClient.invalidateQueries({ queryKey: ['engagements'] });
      setToast({ type: 'success', message: `${moved ? 'Moved' : 'Pasted'}${n > 1 ? ` ${n} items` : ''}.` });
    },
    onError: (err: any) => {
      queryClient.invalidateQueries({ queryKey: ['workingItemDetail'] });
      onErr(err);
    },
  });
  const pasteAll = (p: { after?: number | null; parent: number | null }) => pasteMutation.mutate(p);
  const pasteState = (into: number | null): { disabled: boolean; reason?: string; hint?: string } => {
    if (!clip) return { disabled: true, reason: 'Copy or cut a point first' };
    if (clip.kind !== 'point') return { disabled: true, reason: 'The clipboard holds a whole checklist: paste it in the checklist list' };
    if (clip.mode === 'cut' && !canEditDefaults) return { disabled: true, reason: 'Only a Partner, Admin or Manager can move points' };
    if (clip.mode === 'cut' && into !== null) {
      for (let f: any = itemById.get(into); f; f = f.parent_sub_id ? itemById.get(f.parent_sub_id) : null) {
        if ((clip.ids || [clip.id]).includes(f.sub_id)) return { disabled: true, reason: 'A folder cannot be pasted inside itself' };
      }
    }
    return { disabled: false, hint: `${clip.mode === 'cut' ? 'Move' : 'Copy'}: ${clip.label}` };
  };
  const pointLabel = (x: any) => `#${x.sno} ${pointName(x)}`.slice(0, 80);
  const openItem = (x: any) => {
    if (x.item_kind === 'folder') openFolder(x.sub_id);
    else if (x.item_kind === 'excel') setExcelId(x.sub_id);
    else if (x.item_kind === 'table') setTableId(x.sub_id);
    else setEditingId(x.sub_id);
  };
  /** Rows an action applies to: the ticked rows when the clicked row is one of them, else that row. */
  const targetsFor = (x: any): any[] => (selected.includes(x.sub_id) ? subItems.filter((s) => selected.includes(s.sub_id)) : [x]);
  const putClip = (rows: any[], mode: 'copy' | 'cut') => {
    if (!rows.length) return;
    clipboard.set({
      kind: 'point',
      mode,
      id: rows[0].sub_id,
      ids: rows.map((r) => r.sub_id),
      label: rows.length > 1 ? `${rows.length} items` : pointLabel(rows[0]),
      engagementId,
      workingId,
      isFolder: rows.length === 1 && rows[0].item_kind === 'folder',
    });
    setToast({
      type: 'success',
      message:
        mode === 'cut'
          ? `${rows.length > 1 ? `${rows.length} items cut` : 'Cut'} — right-click where they should go and choose Paste.`
          : rows.length > 1
          ? `${rows.length} items copied.`
          : rows[0].item_kind === 'folder'
          ? 'Folder copied with everything in it.'
          : 'Copied.',
    });
  };
  const editItem = (x: any) => {
    if (x.item_kind === 'point') setEditingId(x.sub_id);
    else {
      setRenameText(x.description || '');
      setRenameItem(x);
    }
  };
  /** Word document <-> Excel workbook. Emptying data was confirmed by the caller. */
  const convertKind = async (x: any, kind: 'point' | 'excel') => {
    try {
      const res = (await api.put(`/sub-items/${x.sub_id}`, { item_kind: kind, ...(kind === 'point' ? { discard_workbook: true } : {}) })).data;
      patchSubItem(x.sub_id, { ...(res?.data || {}), item_kind: kind, has_workbook: kind === 'point' ? false : x.has_workbook });
      invalidate();
      if (kind === 'point') {
        setExcelId(null);
        setEditingId(x.sub_id);
        setToast({ type: 'success', message: 'The workbook was empty, so it is now a Word document you can type in.' });
      } else {
        setEditingId(null);
        setExcelId(x.sub_id);
      }
    } catch (err: any) {
      onErr(err);
    }
  };
  const runBulk = async (rows: any[], fn: (r: any) => Promise<any>, done: string) => {
    setBulkBusy(true);
    let ok = 0;
    for (const r of rows) {
      try {
        await fn(r);
        ok++;
      } catch (err: any) {
        onErr(err);
        break;
      }
    }
    setBulkBusy(false);
    invalidate();
    if (ok) setToast({ type: 'success', message: done.replace('{n}', String(ok)) });
  };
  const setHidden = async (rows: any[], hidden: boolean) => {
    setBulkBusy(true);
    try {
      await api.put('/sub-items/bulk', { ids: rows.map((r) => r.sub_id), is_hidden: hidden });
      setToast({ type: 'success', message: `${rows.length} ${rows.length === 1 ? 'item' : 'items'} ${hidden ? 'hidden' : 'shown again'}.` });
      setSelected([]);
    } catch (err: any) {
      onErr(err);
    } finally {
      setBulkBusy(false);
      invalidate();
    }
  };
  const setStatusFor = (rows: any[], st: string) =>
    runBulk(
      rows.filter((r) => r.item_kind !== 'folder' && r.status !== st),
      (r) => api.put(`/sub-items/${r.sub_id}`, { status: st }),
      `{n} marked ${statusLabel(st)}.`
    ).then(() => setSelected([]));
  const deleteRows = (rows: any[]) =>
    runBulk(rows, (r) => api.delete(`/sub-items/${r.sub_id}`), '{n} removed.').then(() => {
      if (clip?.kind === 'point' && rows.some((r) => (clip.ids || [clip.id]).includes(r.sub_id))) clipboard.set(null);
      setSelected([]);
    });

  const rowMenu = (e: React.MouseEvent, x: any) => {
    e.preventDefault();
    e.stopPropagation();
    const rows = targetsFor(x);
    const many = rows.length > 1;
    const below = pasteState(folderId);
    const inside = pasteState(x.sub_id);
    const inClip = (id: number) => clip?.mode === 'cut' && (clip.ids || [clip.id]).includes(id);
    const allHidden = rows.every((r) => r.is_hidden);
    setMenu({
      x: e.clientX,
      y: e.clientY,
      title: many ? `${rows.length} selected` : pointLabel(x),
      items: [
        ...(!many
          ? [
              {
                label: x.item_kind === 'folder' ? 'Open folder' : x.item_kind === 'excel' ? 'Open in Excel view' : x.item_kind === 'table' ? 'Open table' : 'Open',
                icon: x.item_kind === 'folder' ? FolderOpen : x.item_kind === 'excel' ? FileSpreadsheet : x.item_kind === 'table' ? Table2 : ExternalLink,
                onSelect: () => openItem(x),
              },
              {
                label: x.item_kind === 'point' ? 'Edit' : 'Rename',
                icon: Pencil,
                disabled: x.item_kind !== 'point' && !canEditDesc(x),
                disabledReason: 'Only a Partner, Admin or Manager can rename predefined items',
                onSelect: () => editItem(x),
              },
              { label: 'Details, files and queries', icon: ClipboardList, onSelect: () => setDetailsId(x.sub_id) },
              ...(x.item_kind === 'table' && x.has_workbook ? [{ label: 'Open earlier Excel copy', icon: FileSpreadsheet, onSelect: () => setOldCopyId(x.sub_id) }] : []),
              { divider: true as const },
            ]
          : []),
        {
          label: 'Cut',
          icon: Scissors,
          disabled: !canEditDefaults,
          disabledReason: 'Only a Partner, Admin or Manager can move points',
          onSelect: () => putClip(rows, 'cut'),
        },
        { label: 'Copy', icon: Copy, onSelect: () => putClip(rows, 'copy') },
        {
          label: 'Paste below',
          icon: ClipboardPaste,
          disabled: below.disabled || inClip(x.sub_id),
          disabledReason: below.reason || 'Pick another row to move it to',
          hint: below.hint,
          onSelect: () => pasteAll({ after: x.sub_id, parent: folderId }),
        },
        ...(!many && x.item_kind === 'folder'
          ? [
              {
                label: 'Paste inside this folder',
                icon: ClipboardPaste,
                disabled: inside.disabled || inClip(x.sub_id),
                disabledReason: inside.reason || 'A folder cannot be pasted inside itself',
                onSelect: () => pasteAll({ parent: x.sub_id }),
              },
            ]
          : []),
        { divider: true as const },
        {
          label: allHidden ? 'Unhide' : 'Hide',
          icon: allHidden ? Eye : EyeOff,
          disabled: !canEditDefaults,
          disabledReason: 'Only a Partner, Admin or Manager can hide items',
          onSelect: () => setHidden(rows, !allHidden),
        },
        {
          label: many ? `Delete ${rows.length} items` : 'Delete',
          icon: Trash2,
          danger: true,
          disabled: !isPartner,
          disabledReason: 'Only a Partner or Admin can delete',
          onSelect: () => (many ? setConfirmBulkDelete(true) : setConfirmMenuDelete(x)),
        },
      ],
    });
  };
  const listMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    const ps = pasteState(folderId);
    setMenu({
      x: e.clientX,
      y: e.clientY,
      title: currentFolder ? currentFolder.description : 'Sub Check List',
      items: [
        {
          label: 'Paste at end of this list',
          icon: ClipboardPaste,
          disabled: ps.disabled,
          disabledReason: ps.reason,
          hint: ps.hint,
          onSelect: () => pasteAll({ parent: folderId }),
        },
        { divider: true as const },
        { label: 'New sub checklist', icon: Plus, onSelect: () => newInputRef.current?.focus() },
        { label: 'Import names from Excel', icon: ListPlus, onSelect: () => namesRef.current?.click() },
      ],
    });
  };

  const moveTo = (fromId: number, toId: number) => {
    if (fromId === toId) return;
    // The server needs the whole list, hidden points included (sending only the visible ones was
    // rejected, so dragging failed in every sub checklist that had a hidden point)
    const ids = levelItems.map((x) => x.sub_id);
    const from = ids.indexOf(fromId);
    const to = ids.indexOf(toId);
    if (from < 0 || to < 0) return;
    ids.splice(to, 0, ids.splice(from, 1)[0]);
    reorderMutation.mutate(ids);
  };
  const moveBy = (id: number, delta: number) => {
    const i = subItems.findIndex((x) => x.sub_id === id);
    const target = subItems[i + delta];
    if (target) moveTo(id, target.sub_id);
  };
  const endDrag = () => {
    setDragId(null);
    setDragOverId(null);
    document.body.style.cursor = '';
  };
  // Pointer-based drag (mouse, touch, pen): the grip captures the pointer, the row under it is the drop target
  const rowUnderPointer = (x: number, y: number): number | null => {
    const at = (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>('[data-sub-id]');
    if (at) return Number(at.dataset.subId);
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('tr[data-sub-id]'))) {
      const r = el.getBoundingClientRect();
      if (y >= r.top && y <= r.bottom) return Number(el.dataset.subId);
    }
    return null;
  };
  // Window-level listeners + refs so a fast drag never reads stale React state
  const startPointerDrag = (e: React.PointerEvent, id: number) => {
    if (e.button !== 0) return;
    e.preventDefault();
    let over = id;
    setDragId(id);
    setDragOverId(id);
    document.body.style.cursor = 'grabbing';
    document.body.style.userSelect = 'none';
    const onMove = (ev: PointerEvent) => {
      ev.preventDefault();
      const r = rowUnderPointer(ev.clientX, ev.clientY);
      if (r !== null && r !== over) {
        over = r;
        setDragOverId(r);
      }
    };
    const finish = (commit: boolean) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      document.body.style.userSelect = '';
      endDrag();
      if (commit && over !== id) moveTo(id, over);
    };
    const onUp = (ev: PointerEvent) => {
      const r = rowUnderPointer(ev.clientX, ev.clientY);
      if (r !== null) over = r;
      finish(true);
    };
    const onCancel = () => finish(false);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  };

  // A link to a point inside a folder opens that folder first
  useEffect(() => {
    if (!highlightId) return;
    const target = itemById.get(highlightId);
    if (target && (target.parent_sub_id ?? null) !== folderId) {
      const next = new URLSearchParams(searchParams);
      if (target.parent_sub_id) next.set('f', String(target.parent_sub_id));
      else next.delete('f');
      setSearchParams(next, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlightId, itemById]);

  // Scroll to & highlight the row a copied link points to
  useEffect(() => {
    if (!highlightId || subItems.length === 0 || scrolledRef.current === highlightId) return;
    const el = document.getElementById(`point-${highlightId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      scrolledRef.current = highlightId;
    }
  }, [highlightId, subItems.length]);

  // Reset local edit state when moving between checklists
  useEffect(() => {
    setEditingId(null);
    setExcelId(null);
    setTableId(null);
    setOldCopyId(null);
    setDetailsId(null);
    setNewPoint('');
    setSelected([]);
    scrolledRef.current = null;
  }, [workingId, folderId]);

  // ?open=<sub_id> opens that point straight away (e.g. a statutory workbook row on the checklist page)
  const openParam = Number(searchParams.get('open')) || null;
  useEffect(() => {
    if (!openParam || !allItems.length) return;
    const target = itemById.get(openParam);
    const next = new URLSearchParams(searchParams);
    next.delete('open');
    setSearchParams(next, { replace: true });
    if (!target) return;
    if (target.item_kind === 'excel') setExcelId(target.sub_id);
    else if (target.item_kind === 'table') setTableId(target.sub_id);
    else if (target.item_kind === 'point') setEditingId(target.sub_id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openParam, allItems.length]);

  // New items: Word points by default, Excel workbooks in the statutory (file based) checklists
  const addKind: 'point' | 'excel' | 'folder' = newKind || (detail?.file_based ? 'excel' : 'point');

  // ---------------- Excel: list import, working paper template ----------------
  const importNames = async (f: File) => {
    try {
      const names = namesFromRows(await readSheetRows(f));
      if (!names.length) {
        setToast({ type: 'error', message: 'No names found in the first column of that file.' });
        return;
      }
      if (names.length > 500) {
        setToast({ type: 'error', message: `The file has ${names.length} names; import at most 500 at a time.` });
        return;
      }
      addMutation.mutate({ descriptions: names, kind: addKind });
    } catch (err: any) {
      setToast({ type: 'error', message: err?.message || 'Could not read that file.' });
    }
  };
  const WP_HEAD = ['S No', 'Sub-Head', 'Audit Procedure', 'Procedures Performed', 'Assertion', 'Audit Observations'];
  const downloadTemplate = async () => {
    const plain = (v: string) => htmlToText(v || '').replace(/\s+/g, ' ').trim();
    const rows = levelItems
      .filter((x) => x.item_kind === 'point' && !x.is_hidden)
      .map((x) => [x.sno, x.sub_head || '', plain(x.description), plain(x.procedure_performed), x.assertion || '', plain(x.observations_remarks)]);
    const name = `${detail?.engagement?.client?.client_name || 'Client'} - ${detail?.heading || 'Working paper'}`;
    await downloadXlsx([WP_HEAD, ...rows], name, { sheetName: 'Working paper', widths: [7, 28, 60, 60, 24, 40] });
    setToast({ type: 'success', message: 'Template downloaded. Fill it in Excel and upload it back.' });
  };
  const uploadTemplate = async (f: File) => {
    try {
      const rows = await readSheetRows(f);
      const hi = rows.findIndex((r) => r.some((c) => /audit\s*procedure/i.test(c || '')));
      if (hi < 0) {
        setToast({ type: 'error', message: 'This is not the working paper template: the "Audit Procedure" column is missing.' });
        return;
      }
      const head = rows[hi].map((c) => (c || '').toLowerCase().replace(/[^a-z]/g, ''));
      const col = (...keys: string[]) => head.findIndex((h) => keys.includes(h));
      const c = {
        sno: col('sno', 'srno', 'sno.', 'serialno'),
        sub_head: col('subhead', 'subheading'),
        description: col('auditprocedure', 'auditprocedures'),
        procedure_performed: col('proceduresperformed', 'procedureperformed'),
        assertion: col('assertion', 'assertions'),
        observations_remarks: col('auditobservations', 'observations', 'observationsremarks', 'remarks'),
      };
      const out = rows
        .slice(hi + 1)
        .map((r) => {
          const get = (i: number) => (i >= 0 ? (r[i] || '').trim() : undefined);
          const sno = Number(get(c.sno));
          return {
            sno: Number.isFinite(sno) && sno > 0 ? sno : undefined,
            sub_head: get(c.sub_head),
            description: get(c.description),
            procedure_performed: get(c.procedure_performed),
            assertion: get(c.assertion),
            observations_remarks: get(c.observations_remarks),
          };
        })
        .filter((r) => r.sno || r.description);
      if (!out.length) {
        setToast({ type: 'error', message: 'The template has no rows filled in.' });
        return;
      }
      const res = (await api.put(`/working-items/${workingId}/sub-items/import`, { rows: out, parent_sub_id: folderId })).data;
      invalidate();
      setToast({
        type: 'success',
        message: `Working paper imported: ${res?.updated || 0} updated, ${res?.added || 0} added${res?.skipped ? `, ${res.skipped} unchanged` : ''}.`,
      });
    } catch (err: any) {
      onErr(err);
    }
  };

  if (isError) {
    return (
      <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-xs text-slate-500 space-y-3">
        <p>This checklist could not be found. The link may be outdated.</p>
        <Link to={`/engagements/${engagementId}/checklist`} className="text-blue-700 font-semibold hover:underline">
          ← Back to checklist
        </Link>
      </div>
    );
  }

  if (isLoading || !detail) {
    return (
      <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-xs text-slate-500">
        Loading sub checklist...
      </div>
    );
  }

  const ci = detail.checklist_item;
  // Progress counts every point / workbook of the checklist (folders only group them)
  const leaves = allItems.filter((s) => s.item_kind !== 'folder');
  const done = leaves.filter((s) => isDoneStatus(s.status)).length;
  const reviewed = leaves.filter((s) => s.status === REVIEWED_STATUS).length;
  const modified = leaves.filter((s) => s.status === MODIFIED_SINCE_REVIEWED).length;
  const heading = detail.heading || procedureHeading(ci.procedure);
  const queries = allItems.filter((s) => s.query_comment && !isBlankHtml(s.query_comment)).length;

  // Everyone chosen for the engagement in "Launch Audit Engagement" (multi-select)
  const team: any[] = detail.engagement?.team_members || [];
  const namesFor = (roles: string[], fallback?: string) =>
    team
      .filter((t) => roles.includes(t.assigned_role))
      .map((t) => t.user?.name)
      .filter(Boolean)
      .join(', ') || fallback || '';
  const performedBy = namesFor(['Performer', 'Performed By'], detail.performer?.name);
  const reviewedBy = namesFor(['Reviewer', 'Reviewed By'], detail.reviewer?.name) || 'Unassigned';


  const statutory = !!detail.file_based || /statutory/i.test(detail.engagement?.audit_type?.audit_name || '');
  const tableText = (s: any) => {
    const t = s.table_info;
    if (!t) return 'Table';
    return `Table · ${t.pages || 0} ${t.pages === 1 ? 'page' : 'pages'} · ${t.entries || 0} ${t.entries === 1 ? 'entry' : 'entries'}`;
  };

  /** A sub checklist as a card. Everything the table has is on the card, in its menu or under "Details". */
  const itemCard = (s: any, idx: number) => {
    const kind: string = s.item_kind;
    const kids = kind === 'folder' ? childCount(s.sub_id) : 0;
    const cut = clip?.kind === 'point' && clip.mode === 'cut' && (clip.ids || [clip.id]).includes(s.sub_id);
    const files = (s.attachments || []).length;
    const has = (v: string) => !!v && !isBlankHtml(v);
    const chipCls = 'inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-[13px] transition-colors cursor-pointer';
    const tools: [string, React.ComponentType<{ className?: string }>, string, boolean][] = [
      ['Files', Paperclip, files ? String(files) : '', files > 0],
      ['Observation', ClipboardList, '', has(s.observations_remarks)],
      ['Query', MessageSquareText, '', has(s.query_comment)],
      ['Assertion', Tag, '', !!s.assertion],
    ];
    return (
      <ItemCard
        key={s.sub_id}
        id={`point-${s.sub_id}`}
        data-sub-id={s.sub_id}
        icon={kind === 'folder' ? Folder : kind === 'table' ? Table2 : kind === 'excel' ? FileSpreadsheet : FileText}
        chip={kind === 'folder' ? CHIP.folder : kind === 'table' ? CHIP.table : kind === 'excel' ? (statutory ? CHIP.table : CHIP.excel) : CHIP.point}
        refText={[s.sno, s.sub_head].filter(Boolean).join(' · ')}
        title={
          <ClampText lines={4}>{kind === 'point' ? <RichTextView value={s.description || ''} /> : s.description}</ClampText>
        }
        meta={
          <>
            <span>
              {kind === 'folder'
                ? `${kids} ${kids === 1 ? 'item' : 'items'}${s.doc_count ? ` · ${s.doc_count} guided ${s.doc_count === 1 ? 'procedure' : 'procedures'}` : ''}`
                : kind === 'table'
                ? tableText(s)
                : kind === 'excel'
                ? `Excel workbook${s.has_workbook ? ' · saved copy' : s.template || tbLeadIds.has(s.sub_id) ? '' : ' · empty'}`
                : has(s.procedure_performed)
                ? 'Procedures performed recorded'
                : 'Procedure'}
            </span>
            {tbLeadIds.has(s.sub_id) && (
              <span className="inline-flex items-center gap-1 text-sheet-700">
                <Scale className="h-3.5 w-3.5" /> Trial balance
              </span>
            )}
            {s.is_hidden && (
              <span className="inline-flex items-center gap-1">
                <EyeOff className="h-3.5 w-3.5" /> Hidden
              </span>
            )}
            {!s.is_default && <span>Added by {s.creator?.name || 'user'}</span>}
          </>
        }
        footer={
          <div className="-ml-2 flex flex-wrap items-center gap-x-0.5">
            {tools.map(([label, Icon, n, on]) => (
              <button
                key={label}
                type="button"
                onClick={() => setDetailsId(s.sub_id)}
                title={on ? `${label}: open` : `Add ${label === 'Files' ? 'files' : `${label === 'Observation' || label === 'Assertion' ? 'an' : 'a'} ${label.toLowerCase()}`}`}
                className={`${chipCls} ${on ? (label === 'Query' ? 'font-medium text-amber-700 hover:bg-amber-50' : 'font-medium text-sheet-700 hover:bg-sheet-50') : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800'}`}
              >
                <Icon className="h-3.5 w-3.5" /> {label} {n}
              </button>
            ))}
          </div>
        }
        status={
          kind === 'folder' ? (
            <span title="A folder's status follows the items inside it">
              <StatusPill value={s.status} />
            </span>
          ) : (
            <StatusSelect value={s.status} large={false} canReview={isReviewer} onChange={(st) => updateMutation.mutate({ subId: s.sub_id, data: { status: st } })} />
          )
        }
        actionLabel={kind === 'folder' || !s.status || s.status === 'Not Started' || isDoneStatus(s.status) ? 'Open' : 'Continue'}
        selected={selected.includes(s.sub_id)}
        selectLabel={`Select ${pointLabel(s)}`}
        highlight={highlightId === s.sub_id}
        dim={s.is_hidden || dragId === s.sub_id}
        className={`${cut ? 'outline-dashed outline-2 outline-sheet-400' : ''} ${dragOverId === s.sub_id && dragId !== s.sub_id ? 'outline outline-2 outline-sheet-500' : ''}`}
        grip={<Grip label={`Move ${pointLabel(s)}`} onPointerDown={(e) => startPointerDrag(e, s.sub_id)} onPrev={() => idx > 0 && moveBy(s.sub_id, -1)} onNext={() => idx < subItems.length - 1 && moveBy(s.sub_id, 1)} />}
        onOpen={() => openItem(s)}
        onSelect={() => tick(s.sub_id)}
        onMenu={(e) => rowMenu(e, s)}
      />
    );
  };

  // The panel at the left: the checklists under the same heading
  const categoryName = (w: any) => w?.display_category || w?.checklist_item?.phase_category || 'Other Procedures';
  const hereCategory = detail.display_category || ci.phase_category || 'Other Procedures';
  const headings = Array.from(new Set(ordered.map(categoryName)));
  const panelItems = ordered.filter((w) => {
    const q = panelSearch.trim().toLowerCase();
    if (!q) return categoryName(w) === hereCategory;
    return `${w.custom_ref || w.checklist_item?.item_ref || ''} ${w.custom_title || procedureTitle(w.checklist_item?.procedure || '')}`.toLowerCase().includes(q);
  });
  const refName = (w: any) => w.custom_ref || w.checklist_item?.item_ref || '';
  const titleName = (w: any) => w.custom_title || procedureTitle(w.checklist_item?.procedure || '');

  const allTicked = subItems.length > 0 && subItems.every((x) => selected.includes(x.sub_id));
  const tick = (id: number) => setSelected((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));

  // Sub-Head only takes space when something on the list has one
  const showSubHead = subItems.some((x) => x.sub_head);
  const COLS: { key: string; label: string; w: number; large: number }[] = [
    ...(showSubHead ? [{ key: 'subhead', label: 'Sub-head', w: 140, large: 190 }] : []),
    { key: 'procedure', label: 'Audit procedure', w: 0, large: 0 },
    { key: 'assertion', label: 'Assertion', w: 110, large: 160 },
    { key: 'attachment', label: 'Attachment', w: 125, large: 190 },
    { key: 'observations', label: 'Observations', w: 145, large: 230 },
    { key: 'query', label: 'Query', w: 125, large: 210 },
    { key: 'status', label: 'Status', w: 150, large: 170 },
  ];

  const renderTable = (large: boolean) => {
    const w = (c: (typeof COLS)[number]): number | undefined => (large ? c.large : colWidths[c.key] || c.w) || undefined;
    const minWidth = (large ? 48 : 196) + COLS.reduce((n, c) => n + (w(c) || 250), 0);
    return (
    <table className={`w-full table-fixed text-left border-collapse ${large ? 'text-sm' : 'text-xs'}`} style={{ minWidth }}>
      {/* The procedure takes the space that is left */}
      <colgroup>
        {!large && <col style={{ width: 36 }} />}
        {!large && <col style={{ width: 28 }} />}
        <col style={{ width: 48 }} />
        {COLS.map((c) => (
          <col key={c.key} style={{ width: w(c) }} />
        ))}
        {!large && <col style={{ width: 84 }} />}
      </colgroup>
      <thead>
        <tr
          className={`bg-slate-100 text-slate-700 border-b border-slate-200 font-semibold ${
            large ? 'text-xs' : 'text-[11px]'
          }`}
        >
          {!large && (
            <th className="py-2.5 pl-2.5">
              <input
                type="checkbox"
                aria-label="Select all"
                checked={allTicked}
                onChange={() => setSelected(allTicked ? [] : subItems.map((x) => x.sub_id))}
                className="accent-blue-600 w-3.5 h-3.5 cursor-pointer"
              />
            </th>
          )}
          {!large && <th className="py-2.5 pl-1.5" aria-label="Reorder" />}
          <th className="py-2.5 px-1 text-center">No.</th>
          {COLS.map((c) => (
            <th key={c.key} className="relative py-2.5 px-2">
              {c.label}
              {!large && <ColResizer label={c.label} width={w(c) || 360} onResize={(px) => setColW(c.key, px)} />}
            </th>
          ))}
          {!large && <th className="py-2.5 px-1" aria-label="Actions" />}
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-100">
        {subItems.map((s, idx) => {
          const highlighted = highlightId === s.sub_id;
          const rowPath = checklistPath(engagementId, workingId, s.sub_id);
          const isDragTarget = !large && dragOverId === s.sub_id && dragId !== s.sub_id;
          const ticked = selected.includes(s.sub_id);
          const cut = clip?.kind === 'point' && clip.mode === 'cut' && (clip.ids || [clip.id]).includes(s.sub_id);
          return (
            <tr
              key={s.sub_id}
              id={large ? undefined : `point-${s.sub_id}`}
              data-sub-id={large ? undefined : s.sub_id}
              onContextMenu={large ? undefined : (e) => rowMenu(e, s)}
              className={`align-top transition ${dragId === s.sub_id ? 'opacity-40' : ''} ${
                cut ? 'opacity-50 outline outline-2 outline-dashed outline-blue-400 -outline-offset-2' : ''
              } ${isDragTarget ? 'outline outline-2 outline-blue-400 -outline-offset-2' : ''} ${s.is_hidden ? 'opacity-60' : ''} ${
                highlighted
                  ? 'bg-yellow-50 ring-2 ring-inset ring-yellow-300'
                  : ticked
                  ? 'bg-blue-50'
                  : s.status === MODIFIED_SINCE_REVIEWED
                  ? 'bg-orange-50/60'
                  : s.is_default
                  ? 'bg-white'
                  : 'bg-blue-50/30'
              }`}
            >
              {!large && (
                <td className="py-3 pl-2.5">
                  <input
                    type="checkbox"
                    aria-label={`Select ${pointLabel(s)}`}
                    checked={ticked}
                    onChange={() => tick(s.sub_id)}
                    className="accent-blue-600 w-3.5 h-3.5 cursor-pointer"
                  />
                </td>
              )}
              {!large && (
                <td className="py-3 pl-1">
                  <button
                    type="button"
                    title="Drag to reorder (or focus and use the arrow keys)"
                    aria-label={`Move point ${s.sno}. Use arrow up or down.`}
                    style={{ touchAction: 'none' }}
                    onPointerDown={(e) => startPointerDrag(e, s.sub_id)}
                    onKeyDown={(e) => {
                      if (e.key === 'ArrowUp' && idx > 0) {
                        e.preventDefault();
                        moveBy(s.sub_id, -1);
                      } else if (e.key === 'ArrowDown' && idx < subItems.length - 1) {
                        e.preventDefault();
                        moveBy(s.sub_id, 1);
                      }
                    }}
                    className="p-1 rounded select-none text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-grab active:cursor-grabbing focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <GripVertical className="w-4 h-4" />
                  </button>
                </td>
              )}
              <td className="py-3 px-1 text-center font-mono font-bold text-slate-700">{s.sno}</td>

              {/* Sub-Head */}
              {showSubHead && (
              <td className={`py-3 px-2 break-words ${large ? '' : 'cursor-pointer'}`} onClick={large ? undefined : () => openItem(s)}>
                {s.sub_head ? (
                  <ClampText lines={3} className="font-semibold text-slate-900 leading-snug">
                    {s.sub_head}
                  </ClampText>
                ) : (
                  <span className="text-slate-300">—</span>
                )}
              </td>
              )}

              {/* Audit procedure text (may carry formatting from the editor) */}
              <td
                className={`py-3 px-2 break-words ${large ? '' : 'cursor-pointer hover:bg-blue-50/60'}`}
                title={
                  large ? undefined : s.item_kind === 'folder' ? 'Open this folder' : s.item_kind === 'excel' ? 'Open in Excel view' : s.item_kind === 'table' ? 'Open as a table' : 'Click to open this point'
                }
                onClick={large ? undefined : () => openItem(s)}
              >
                <div className="space-y-1">
                  {s.item_kind === 'folder' ? (
                    <div className="flex items-start gap-2">
                      <span className="mt-0.5 w-7 h-7 rounded-lg bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center shrink-0">
                        <Folder className="w-4 h-4" />
                      </span>
                      <div className="min-w-0">
                        <ClampText lines={2} className={`text-slate-900 font-semibold leading-snug ${large ? 'text-sm' : ''}`}>
                          {s.description}
                        </ClampText>
                        <div className="text-[11px] font-semibold text-amber-700">
                          Folder · {childCount(s.sub_id)} {childCount(s.sub_id) === 1 ? 'item' : 'items'}
                          {s.doc_count ? ` · ${s.doc_count} guided procedure${s.doc_count === 1 ? '' : 's'}` : ''}
                        </div>
                      </div>
                    </div>
                  ) : s.item_kind === 'table' ? (
                    <div className="flex items-start gap-2">
                      <span className="mt-0.5 w-7 h-7 rounded-lg bg-sheet-50 border border-sheet-200 text-sheet-700 flex items-center justify-center shrink-0">
                        <Table2 className="w-4 h-4" />
                      </span>
                      <div className="min-w-0">
                        <ClampText lines={2} className={`text-slate-900 font-medium leading-snug ${large ? 'text-sm' : ''}`}>
                          {s.description}
                        </ClampText>
                        <div className="text-[11px] font-semibold text-sheet-700">
                          {tableText(s)}
                        </div>
                      </div>
                    </div>
                  ) : s.item_kind === 'excel' ? (
                    <div className="flex items-start gap-2">
                      <span className={`mt-0.5 w-7 h-7 rounded-lg ${statutory ? 'bg-sheet-50 border-sheet-200 text-sheet-700' : 'bg-emerald-50 border-emerald-200 text-emerald-700'} border flex items-center justify-center shrink-0`}>
                        <FileSpreadsheet className="w-4 h-4" />
                      </span>
                      <div className="min-w-0">
                        <ClampText lines={2} className={`text-slate-900 font-medium leading-snug ${large ? 'text-sm' : ''}`}>
                          {s.description}
                        </ClampText>
                        <div className={`text-[11px] font-semibold ${statutory ? 'text-sheet-700' : 'text-emerald-700'}`}>
                          Excel workbook{s.has_workbook ? ' · saved copy' : s.template || tbLeadIds.has(s.sub_id) ? '' : ' · empty'}
                          {tbLeadIds.has(s.sub_id) && (
                            <span className="ml-1.5 inline-flex items-center gap-0.5 px-1 rounded bg-blue-50 text-blue-700" title="Opens with a Trial Balance sheet holding the imported figures">
                              <Scale className="w-2.5 h-2.5" /> Trial balance
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <ClampText lines={large ? 12 : 4} className={`text-slate-900 font-medium leading-relaxed ${large ? 'text-sm' : ''}`}>
                      <RichTextView value={s.description || ''} />
                    </ClampText>
                  )}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {s.item_kind === 'point' && s.procedure_performed && !isBlankHtml(s.procedure_performed) && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#e8eef7] text-[#2b579a] text-[11px] font-semibold" title="Procedures performed are recorded (open the point to read them)">
                        <FileText className="w-3 h-3" /> Procedures performed
                      </span>
                    )}
                    {s.is_hidden && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 text-[11px] font-semibold">
                        <EyeOff className="w-3 h-3" /> Hidden
                      </span>
                    )}
                    {!large && !s.is_default && <span className="text-[11px] font-semibold text-blue-700">Added by {s.creator?.name || 'user'}</span>}
                  </div>
                </div>
              </td>

              {/* Assertion */}
              <td className="py-3 px-2">
                <AssertionCell
                  value={s.assertion || ''}
                  readOnly={large}
                  onSave={(v) => updateMutation.mutate({ subId: s.sub_id, data: { assertion: v } })}
                />
              </td>

              {/* Attachment */}
              <td className="py-3 px-2">
                <WpRefCell
                  subId={s.sub_id}
                  readOnly={large}
                  attachments={s.attachments || []}
                  canRemove={() => isPartner}
                  onChanged={invalidate}
                  onToast={(type, message) => setToast({ type, message })}
                />
              </td>

              {/* Observations / remarks (formatted; links pasted here are clickable) */}
              <td className="py-3 px-2 break-words">
                {large ? (
                  s.observations_remarks ? (
                    <RichTextView value={s.observations_remarks} />
                  ) : (
                    '—'
                  )
                ) : (
                  <ModalTextCell
                    value={s.observations_remarks || ''}
                    placeholder="Type observations or paste a copied checklist link..."
                    canEdit
                    modalTitle="Audit Observation"
                    modalSubtitle={`#${s.sno} — ${pointName(s)}`}
                    onSave={(v) => updateMutation.mutate({ subId: s.sub_id, data: { observations_remarks: v } })}
                  />
                )}
              </td>

              {/* Query sheet: reviewers write, everyone else reads */}
              <td className="py-3 px-2 break-words">
                {large ? (
                  s.query_comment ? (
                    <RichTextView value={s.query_comment} />
                  ) : (
                    '—'
                  )
                ) : (
                  <div className={s.query_comment ? 'p-2 rounded-lg bg-amber-50/70 border border-amber-200' : ''}>
                    <ModalTextCell
                      value={s.query_comment || ''}
                      placeholder="Reviewer comment / query..."
                      canEdit={isReviewer}
                      emptyText={isReviewer ? 'No query' : 'No query raised'}
                      modalTitle="Query"
                      modalSubtitle={`#${s.sno} — ${pointName(s)}`}
                      onSave={(v) => updateMutation.mutate({ subId: s.sub_id, data: { query_comment: v } })}
                      footer={
                        s.query_comment && s.query_user ? (
                          <p className="text-[11px] text-amber-700">
                            — {s.query_user.name}
                            {s.query_at
                              ? `, ${new Date(s.query_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}`
                              : ''}
                          </p>
                        ) : null
                      }
                    />
                  </div>
                )}
              </td>

              {/* Status */}
              <td className="py-3 px-2">
                {s.item_kind === 'folder' ? (
                  <span title="A folder's status follows the items inside it">
                    <StatusPill value={s.status} large={large} />
                  </span>
                ) : (
                  <StatusSelect
                    value={s.status}
                    large={large}
                    canReview={isReviewer}
                    onChange={(st) => updateMutation.mutate({ subId: s.sub_id, data: { status: st } })}
                  />
                )}
              </td>

              {!large && (
                <td className="py-3 px-1">
                  <div className="flex items-start justify-center gap-1">
                  <CopyLinkButton path={rowPath} iconOnly />
                  {!isPartner ? (
                    null
                  ) : confirmDeleteId === s.sub_id ? (
                    <div className="flex flex-col items-center gap-1">
                      <button
                        type="button"
                        title="Confirm remove"
                        aria-label={`Confirm removing point ${s.sno}`}
                        onClick={() => {
                          deleteMutation.mutate(s.sub_id);
                          setConfirmDeleteId(null);
                        }}
                        className="p-1 rounded-lg bg-red-600 text-white hover:bg-red-700 cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        title="Keep this point"
                        aria-label="Cancel remove"
                        onClick={() => setConfirmDeleteId(null)}
                        className="p-1 rounded-lg border border-slate-300 text-slate-500 hover:text-slate-800 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      title="Remove this point"
                      aria-label={`Remove point ${s.sno}`}
                      onClick={() => setConfirmDeleteId(s.sub_id)}
                      className="p-1.5 rounded-lg border border-transparent text-slate-400 hover:border-red-200 hover:bg-red-50 hover:text-red-700 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                  </div>
                </td>
              )}
            </tr>
          );
        })}
      </tbody>
    </table>
    );
  };

  return (
    <div className="space-y-4">
      {toast &&
        createPortal(
        <div
          role="status"
          className={`fixed top-4 right-4 z-[95] flex items-center space-x-2 px-4 py-2.5 rounded-xl shadow-lg border text-xs font-semibold ${
            toast.type === 'success' ? 'bg-emerald-50 text-emerald-800 border-emerald-300' : 'bg-red-50 text-red-800 border-red-300'
          }`}
        >
          {toast.type === 'success' ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
          <span>{toast.message}</span>
        </div>,
          document.body
        )}

      {/* Breadcrumb + prev/next */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          to={`/engagements/${engagementId}/checklist`}
          className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-blue-700"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Back to checklist
        </Link>
        <div className="flex items-center gap-2">
          <CopyLinkButton path={checklistPath(engagementId, workingId)} label="Copy link" />
          <button
            type="button"
            disabled={!prev}
            onClick={() => prev && navigate(checklistPath(engagementId, prev.working_id))}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" /> {prev ? `Ref ${prev.custom_ref || prev.checklist_item.item_ref}` : 'Previous'}
          </button>
          <button
            type="button"
            disabled={!next}
            onClick={() => next && navigate(checklistPath(engagementId, next.working_id))}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
          >
            {next ? `Ref ${next.custom_ref || next.checklist_item.item_ref}` : 'Next'} <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <Workspace
        small={
          <select aria-label="Checklist" value={workingId} onChange={(e) => navigate(checklistPath(engagementId, Number(e.target.value)))} className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-[14px] font-medium text-slate-900">
            {headings.map((h) => (
              <optgroup key={h} label={h}>
                {ordered
                  .filter((w) => categoryName(w) === h)
                  .map((w) => (
                    <option key={w.working_id} value={w.working_id}>
                      {refName(w)} {titleName(w)}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        }
        panel={
          <>
            <PanelHeader title="Checklists" subtitle={panelSearch.trim() ? `${panelItems.length} found in all headings` : undefined}>
              {headings.length > 1 && (
                <select
                  aria-label="Heading"
                  value={hereCategory}
                  onChange={(e) => {
                    const first = ordered.find((w) => categoryName(w) === e.target.value);
                    setPanelSearch('');
                    if (first) navigate(checklistPath(engagementId, first.working_id));
                  }}
                  className="h-10 w-full truncate rounded-xl border border-slate-300 bg-white px-3 text-[13px] font-medium text-slate-800 focus:border-sheet-500 focus:outline-none focus:ring-2 focus:ring-sheet-100 cursor-pointer"
                >
                  {headings.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
              )}
              <PanelSearch value={panelSearch} onChange={setPanelSearch} placeholder="Search all checklists" />
            </PanelHeader>
            <nav aria-label="Checklists" className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2.5">
              {panelItems.map((w) => {
                const on = w.working_id === workingId;
                const subs = (w.sub_items || []).filter((x: any) => !x.is_hidden && x.item_kind !== 'folder');
                const d = subs.filter((x: any) => isDoneStatus(x.status)).length;
                return (
                  <PanelItem
                    key={w.working_id}
                                        data-active={on || undefined}
                    active={on}
                    chip={<span className="truncate">{refName(w)}</span>}
                    title={titleName(w)}
                    meta={subs.length ? `${d} of ${subs.length} done` : statusLabel(w.status || 'Not Started')}
                    progress={subs.length ? Math.round((d / subs.length) * 100) : 0}
                    onOpen={() => {
                      if (on) return folderId ? openFolder(null) : undefined;
                      navigate(checklistPath(engagementId, w.working_id));
                    }}
                  />
                );
              })}
              {siblings && !panelItems.length && <p className="px-3 py-8 text-center text-[13px] text-slate-500">Nothing matches.</p>}
            </nav>
          </>
        }
      >
      {/* Check list Details */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-clip">
        <div className="p-5 space-y-4 text-xs">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="space-y-1.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[13px] font-semibold text-blue-700">{detail.custom_ref || ci.item_ref}</span>
                {ci.accounting_reference && (
                  <span className="text-[12px] text-slate-500">
                    {ci.accounting_reference}
                  </span>
                )}
                <span className="text-[12px] text-slate-500">{detail.display_category || ci.phase_category}</span>
                {detail.status && <StatusPill value={detail.status} />}
              </div>
              {headingEdit !== null ? (
                <form
                  className="flex items-center gap-2"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const v = headingEdit.replace(/\s+/g, ' ').trim();
                    if (!v) return;
                    try {
                      await api.put(`/working-items/${workingId}`, { custom_title: v });
                      setHeadingEdit(null);
                      invalidate();
                      setToast({ type: 'success', message: 'Checklist renamed.' });
                    } catch (err: any) {
                      onErr(err);
                    }
                  }}
                >
                  <input
                    autoFocus
                    value={headingEdit}
                    maxLength={500}
                    onChange={(e) => setHeadingEdit(e.target.value)}
                    onKeyDown={(e) => e.key === 'Escape' && setHeadingEdit(null)}
                    className="w-[min(36rem,70vw)] px-2.5 py-1.5 text-sm font-bold rounded-lg border border-blue-400 focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  />
                  <button type="submit" className="p-1.5 rounded-lg bg-blue-600 text-white hover:bg-blue-700 cursor-pointer" aria-label="Save name">
                    <Check className="w-4 h-4" />
                  </button>
                  <button type="button" onClick={() => setHeadingEdit(null)} className="p-1.5 rounded-lg border border-slate-300 text-slate-500 hover:text-slate-800 cursor-pointer" aria-label="Cancel">
                    <X className="w-4 h-4" />
                  </button>
                </form>
              ) : (
                <div className="flex items-start gap-2">
                  {(heading || procedureTitle(ci.procedure)) && (
                    <ClampText lines={2} className="text-xl font-semibold text-slate-900 leading-snug">
                      {heading || procedureTitle(ci.procedure)}
                    </ClampText>
                  )}
                  {canEditDefaults && (
                    <button
                      type="button"
                      title="Rename this checklist"
                      onClick={() => setHeadingEdit(heading || '')}
                      className="mt-1 p-1 rounded text-slate-400 hover:text-blue-700 hover:bg-blue-50 cursor-pointer shrink-0"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}
            </div>
            <div className="md:w-80 shrink-0 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-600">
                  {done} of {leaves.length} {leaves.length === 1 ? (detail.file_based ? 'item' : 'point') : detail.file_based ? 'items' : 'points'} done · {reviewed} reviewed
                </span>
                {queries > 0 && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 font-semibold text-[12px]">
                    <MessageSquareText className="w-3 h-3" /> {queries} {queries === 1 ? 'query' : 'queries'}
                  </span>
                )}
              </div>
              <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                <div
                  className="h-full rounded-full bg-emerald-500 transition-all"
                  style={{ width: `${leaves.length ? Math.round((done / leaves.length) * 100) : 0}%` }}
                />
              </div>
              {modified > 0 && (
                <p className="inline-flex items-center gap-1 text-[11px] font-semibold text-orange-700">
                  <History className="w-3 h-3" /> {modified} {modified === 1 ? 'point was' : 'points were'} modified since review
                </p>
              )}
            </div>
          </div>
          <dl className="flex flex-wrap gap-x-10 gap-y-2 border-t border-slate-100 pt-3">
            {[
              ['Client', detail.engagement?.client?.client_name],
              ['Engagement', detail.engagement?.audit_type?.audit_name],
              ['Performed by', performedBy],
              ['Reviewed by', reviewedBy],
            ].map(([k, v]) => (
              <div key={k} className="min-w-0">
                <dt className="text-[12px] text-slate-500">{k}</dt>
                <dd className="font-medium text-slate-900 truncate max-w-[22rem]" title={v || ''}>
                  {v || '-'}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </div>

      {/* Sub Check List */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-clip">
        <div className="px-5 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 flex flex-wrap items-center gap-1 text-sm">
            {trail.length === 0 ? (
              <h2 className="text-[15px] font-semibold text-slate-900">Sub checklist</h2>
            ) : (
              <nav aria-label="Folder path" className="flex flex-wrap items-center gap-1 min-w-0">
                <button type="button" onClick={() => openFolder(null)} className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline cursor-pointer">
                  <Home className="w-3.5 h-3.5" /> Sub checklist
                </button>
                {trail.map((f, i) => (
                  <React.Fragment key={f.sub_id}>
                    <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    {i === trail.length - 1 ? (
                      <span className="inline-flex items-center gap-1 font-bold text-slate-900 truncate max-w-[22rem]" title={f.description}>
                        <FolderOpen className="w-4 h-4 text-amber-600 shrink-0" /> {f.description}
                      </span>
                    ) : (
                      <button type="button" onClick={() => openFolder(f.sub_id)} className="font-semibold text-blue-700 hover:underline truncate max-w-[14rem] cursor-pointer" title={f.description}>
                        {f.description}
                      </button>
                    )}
                  </React.Fragment>
                ))}
              </nav>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {view === 'cards' && subItems.length > 0 && (
              <label className="inline-flex items-center gap-2 text-[13px] text-slate-600 cursor-pointer select-none">
                <input type="checkbox" checked={allTicked} onChange={() => setSelected(allTicked ? [] : subItems.map((x) => x.sub_id))} className="h-4 w-4 accent-[#0070C0]" /> Select all
              </label>
            )}
            <ViewToggle mode={view} onChange={setView} />
            {canEditDefaults && hiddenCount > 0 && (
              <label className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-slate-600 cursor-pointer select-none">
                <input type="checkbox" checked={showHidden} onChange={(e) => setShowHidden(e.target.checked)} className="accent-blue-600" />
                Show hidden ({hiddenCount})
              </label>
            )}
            <input
              ref={namesRef}
              type="file"
              accept=".xlsx,.csv,.tsv,.txt"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) importNames(f);
              }}
            />
            <input
              ref={wpRef}
              type="file"
              accept=".xlsx,.csv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) uploadTemplate(f);
              }}
            />
            <div className="relative">
              <button
                type="button"
                onClick={() => setExcelMenu((o) => !o)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50 cursor-pointer"
              >
                <Sheet className="w-4 h-4" /> Excel <ChevronDown className="w-3 h-3" />
              </button>
              {excelMenu && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setExcelMenu(false)} />
                  <div className="absolute right-0 mt-1 z-40 w-80 bg-white rounded-xl border border-slate-200 shadow-xl p-1.5 text-xs">
                    {[
                      {
                        icon: ListPlus,
                        label: 'Import names from Excel / CSV',
                        hint: `One name per row in the first column; each becomes a new ${addKind === 'excel' ? 'Excel workbook' : addKind === 'folder' ? 'folder' : 'sub checklist'}.`,
                        run: () => namesRef.current?.click(),
                      },
                      {
                        icon: FileDown,
                        label: 'Download working paper template',
                        hint: 'S No, Sub-Head, Audit Procedure, Procedures Performed, Assertion, Observations, filled with this list.',
                        run: downloadTemplate,
                      },
                      {
                        icon: FileUp,
                        label: 'Upload completed working paper',
                        hint: 'Rows with an S No update that point; rows without one are added.',
                        run: () => wpRef.current?.click(),
                      },
                    ].map((m) => (
                      <button
                        key={m.label}
                        type="button"
                        onClick={() => {
                          setExcelMenu(false);
                          m.run();
                        }}
                        className="w-full flex items-start gap-2.5 text-left px-2.5 py-2 rounded-lg hover:bg-emerald-50 cursor-pointer"
                      >
                        <m.icon className="w-4 h-4 mt-0.5 text-emerald-700 shrink-0" />
                        <span>
                          <span className="block font-semibold text-slate-800">{m.label}</span>
                          <span className="block text-[11px] text-slate-500">{m.hint}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
            {detail.file_based && (
              <button
                type="button"
                onClick={() => setShowDocs(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium cursor-pointer"
              >
                <BookOpenCheck className="w-4 h-4" /> Guided procedures
              </button>
            )}
            <button
              type="button"
              onClick={() => setLargeView(true)}
              title="Show this list full screen"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium cursor-pointer"
            >
              <Maximize2 className="w-4 h-4" /> Large view
            </button>
          </div>
        </div>

        {/* Actions for the ticked rows */}
        {selected.length > 0 && (
          <div className="sticky top-0 z-20 flex flex-wrap items-center gap-1.5 px-5 py-2 bg-blue-50 border-b border-blue-200 text-xs">
            <span className="font-bold text-blue-900 mr-1">{selected.length} selected</span>
            {(() => {
              const rows = subItems.filter((x) => selected.includes(x.sub_id));
              const allHidden = rows.every((r) => r.is_hidden);
              const btn = 'inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border bg-white font-semibold disabled:opacity-40 cursor-pointer';
              return (
                <>
                  <button type="button" disabled={bulkBusy} onClick={() => setStatusFor(rows, 'Completed')} className={`${btn} border-emerald-300 text-emerald-800 hover:bg-emerald-50`}>
                    <CheckCircle2 className="w-3.5 h-3.5" /> Completed
                  </button>
                  {isReviewer && (
                    <button type="button" disabled={bulkBusy} onClick={() => setStatusFor(rows, REVIEWED_STATUS)} className={`${btn} border-purple-300 text-purple-800 hover:bg-purple-50`}>
                      <ShieldCheck className="w-3.5 h-3.5" /> Reviewed
                    </button>
                  )}
                  <span className="w-px h-5 bg-blue-200 mx-1" />
                  <button
                    type="button"
                    disabled={rows.length !== 1 || (rows[0]?.item_kind !== 'point' && !canEditDesc(rows[0]))}
                    title={rows.length !== 1 ? 'Select one item to edit' : undefined}
                    onClick={() => rows[0] && editItem(rows[0])}
                    className={`${btn} border-slate-300 text-slate-700 hover:bg-slate-50`}
                  >
                    <Pencil className="w-3.5 h-3.5" /> Edit
                  </button>
                  <button type="button" disabled={!canEditDefaults} onClick={() => putClip(rows, 'cut')} className={`${btn} border-slate-300 text-slate-700 hover:bg-slate-50`}>
                    <Scissors className="w-3.5 h-3.5" /> Cut
                  </button>
                  <button type="button" onClick={() => putClip(rows, 'copy')} className={`${btn} border-slate-300 text-slate-700 hover:bg-slate-50`}>
                    <Copy className="w-3.5 h-3.5" /> Copy
                  </button>
                  <button
                    type="button"
                    disabled={pasteState(folderId).disabled || pasteMutation.isPending}
                    title={pasteState(folderId).reason || pasteState(folderId).hint}
                    onClick={() => pasteAll({ after: rows[rows.length - 1].sub_id, parent: folderId })}
                    className={`${btn} border-slate-300 text-slate-700 hover:bg-slate-50`}
                  >
                    <ClipboardPaste className="w-3.5 h-3.5" /> Paste below
                  </button>
                  <button
                    type="button"
                    disabled={!canEditDefaults || bulkBusy}
                    title={!canEditDefaults ? 'Only a Partner, Admin or Manager can hide items' : undefined}
                    onClick={() => setHidden(rows, !allHidden)}
                    className={`${btn} border-slate-300 text-slate-700 hover:bg-slate-50`}
                  >
                    {allHidden ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />} {allHidden ? 'Unhide' : 'Hide'}
                  </button>
                  <button
                    type="button"
                    disabled={!isPartner || bulkBusy}
                    title={!isPartner ? 'Only a Partner or Admin can delete' : undefined}
                    onClick={() => setConfirmBulkDelete(true)}
                    className={`${btn} border-red-300 text-red-700 hover:bg-red-50`}
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Delete
                  </button>
                  {bulkBusy && <Loader2 className="w-4 h-4 animate-spin text-blue-700" />}
                  <button type="button" onClick={() => setSelected([])} className="ml-auto text-[12px] font-semibold text-blue-800 hover:underline cursor-pointer">
                    Clear selection
                  </button>
                </>
              );
            })()}
          </div>
        )}

        {!currentFolder && tb && tb.lines.length > 0 && <TrialBalancePanel tb={tb} onOpenLead={(id) => itemById.get(id) && openItem(itemById.get(id))} onViewAll={() => navigate(`/engagements/${engagementId}/trial-balance`, { state: { from: checklistPath(engagementId, workingId) } })} />}

        <div onContextMenu={listMenu}>
          {subItems.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              {currentFolder ? 'This folder is empty.' : 'No sub checklists yet.'} Add one below, or import a list from Excel
              {clip?.kind === 'point' ? ', or right-click here to paste' : ''}.
            </div>
          ) : (
            view === 'cards' ? <div className="bg-slate-50/60 p-4" key={`${workingId}-${folderId || 0}`}><CardGrid>{subItems.map(itemCard)}</CardGrid></div> : <ScrollTable>{renderTable(false)}</ScrollTable>
          )}
        </div>

        {/* Add new: Word point, Excel workbook or folder */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (newPoint.trim()) addMutation.mutate({ description: newPoint.trim(), kind: addKind });
          }}
          className="flex flex-col sm:flex-row gap-2 p-4 border-t border-slate-200 bg-slate-50/60"
        >
          <select
            value={addKind}
            onChange={(e) => setNewKind(e.target.value as any)}
            aria-label="Type of the new sub checklist"
            className="px-2.5 py-2 text-xs rounded-lg border border-slate-300 bg-white font-semibold text-slate-700 cursor-pointer"
          >
            <option value="point">Word document (procedure)</option>
            <option value="excel">Excel workbook</option>
            <option value="folder">Folder</option>
          </select>
          <input
            ref={newInputRef}
            type="text"
            value={newPoint}
            onChange={(e) => setNewPoint(e.target.value)}
            placeholder={
              addKind === 'excel'
                ? 'Name of the new Excel workbook...'
                : addKind === 'folder'
                ? 'Name of the new folder...'
                : currentFolder
                ? `Add a new audit procedure to ${currentFolder.description}...`
                : 'Add a new audit procedure...'
            }
            className="flex-1 px-3 py-2 text-xs rounded-lg border border-slate-300 bg-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!newPoint.trim() || addMutation.isPending}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
          >
            <Plus className="w-4 h-4" /> {addMutation.isPending ? 'Adding...' : 'Add'}
          </button>
        </form>
      </div>

      </Workspace>

      {/* Everything about one item that is not its document: status, assertion, files, observation, query */}
      {detailsId !== null &&
        (() => {
          const s = allItems.find((x) => x.sub_id === detailsId);
          if (!s) return null;
          const block = (label: string, body: React.ReactNode) => (
            <section className="space-y-2 border-b border-slate-100 py-4 last:border-0">
              <h4 className="text-[13px] font-semibold text-slate-900">{label}</h4>
              <div className="text-[14px]">{body}</div>
            </section>
          );
          return createPortal(
            <>
              <div className="fixed inset-0 z-[70] bg-slate-900/25" onClick={() => setDetailsId(null)} />
              <aside role="dialog" aria-modal="true" aria-label="Details" className="fixed inset-y-0 right-0 z-[71] flex w-full max-w-[460px] flex-col bg-white shadow-2xl">
                <div className="flex shrink-0 items-start gap-3 border-b border-slate-200 px-5 py-4">
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] text-slate-500">{[s.sno, s.sub_head].filter(Boolean).join(' · ')}</div>
                    <h3 className="line-clamp-3 text-[16px] font-semibold leading-snug text-slate-900">{pointName(s)}</h3>
                  </div>
                  <button type="button" onClick={() => setDetailsId(null)} aria-label="Close" className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 cursor-pointer">
                    <X className="h-5 w-5" />
                  </button>
                </div>
                <div className="flex-1 overflow-y-auto px-5">
                  {block(
                    'Status',
                    s.item_kind === 'folder' ? <StatusPill value={s.status} /> : <StatusSelect value={s.status} large={false} canReview={isReviewer} onChange={(st) => updateMutation.mutate({ subId: s.sub_id, data: { status: st } })} />
                  )}
                  {block('Files', <WpRefCell subId={s.sub_id} readOnly={false} attachments={s.attachments || []} canRemove={() => isPartner} onChanged={invalidate} onToast={(type, message) => setToast({ type, message })} />)}
                  {block(
                    'Observations',
                    <ModalTextCell
                      value={s.observations_remarks || ''}
                      placeholder="Type observations or paste a copied checklist link..."
                      canEdit
                      modalTitle="Audit Observation"
                      modalSubtitle={`#${s.sno} — ${pointName(s)}`}
                      onSave={(v) => updateMutation.mutate({ subId: s.sub_id, data: { observations_remarks: v } })}
                    />
                  )}
                  {block(
                    'Query',
                    <ModalTextCell
                      value={s.query_comment || ''}
                      placeholder="Reviewer comment / query..."
                      canEdit={isReviewer}
                      emptyText={isReviewer ? 'No query' : 'No query raised'}
                      modalTitle="Query"
                      modalSubtitle={`#${s.sno} — ${pointName(s)}`}
                      onSave={(v) => updateMutation.mutate({ subId: s.sub_id, data: { query_comment: v } })}
                      footer={
                        s.query_comment && s.query_user ? (
                          <p className="text-[12px] text-amber-700">
                            {s.query_user.name}
                            {s.query_at ? `, ${new Date(s.query_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}` : ''}
                          </p>
                        ) : null
                      }
                    />
                  )}
                  {block('Assertion', <AssertionCell value={s.assertion || ''} readOnly={false} onSave={(v) => updateMutation.mutate({ subId: s.sub_id, data: { assertion: v } })} />)}
                </div>
                <div className="flex shrink-0 items-center justify-between gap-2 border-t border-slate-200 px-5 py-3">
                  <CopyLinkButton path={checklistPath(engagementId, workingId, s.sub_id)} label="Copy link" />
                  <button
                    type="button"
                    onClick={() => {
                      setDetailsId(null);
                      openItem(s);
                    }}
                    className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-sheet-600 px-4 text-[13px] font-semibold text-white hover:bg-sheet-700 cursor-pointer"
                  >
                    Open <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </aside>
            </>,
            document.body
          );
        })()}

      {/* Sheet-style point editor */}
      {editingId !== null &&
        (() => {
          const sub = allItems.find((x) => x.sub_id === editingId);
          if (!sub) return null;
          return (
            <SubPointEditor
              key={sub.sub_id}
              sub={sub}
              clientName={detail.engagement?.client?.client_name || 'Client'}
              onSwitchToExcel={(hasText) => (hasText ? setConfirmToExcel(sub) : convertKind(sub, 'excel'))}
              canEditProcedure={canEditDesc(sub)}
              canReview={isReviewer}
              isPartner={isPartner}
              saving={updateMutation.isPending}
              onCancel={() => setEditingId(null)}
              onSave={(data) =>
                updateMutation.mutate({ subId: sub.sub_id, data }, { onSuccess: () => setEditingId(null) })
              }
              onAttachmentsChanged={invalidate}
              onToast={(type, message) => setToast({ type, message })}
            />
          );
        })()}

      {/* Excel view of a workbook point */}
      {excelId !== null &&
        !tbLoading &&
        (() => {
          const sub = allItems.find((x) => x.sub_id === excelId);
          if (!sub) return null;
          return (
            <Suspense
              fallback={createPortal(
                <div className="fixed inset-0 z-[90] bg-white flex items-center justify-center gap-2 text-sm text-slate-500">
                  <Loader2 className="w-5 h-5 animate-spin text-emerald-600" /> Opening Excel view...
                </div>,
                document.body
              )}
            >
              <ExcelView
                key={sub.sub_id}
                sub={sub}
                statutory={statutory}
                lead={
                  tb && !sub.template && tbLeadIds.has(sub.sub_id)
                    ? {
                        client: detail.engagement?.client?.client_name || '',
                        area: heading || '',
                        curLabel: tb.cur_label,
                        prevLabel: tb.prev_label,
                        importedAt: tb.imported_at,
                        lines: tb.lines.filter((l) => l.lead_sub_id === sub.sub_id),
                      }
                    : null
                }
                extraSheet={tb && tbLeadIds.has(sub.sub_id) ? { name: 'Trial Balance', rows: tbSheetRows(tb, sub.sub_id) || [] } : null}
                clientName={detail.engagement?.client?.client_name}
                onSwitchToWord={() => convertKind(sub, 'point')}
                onClose={() => setExcelId(null)}
                onSaved={() => invalidate()}
                onToast={(type, message) => setToast({ type, message })}
              />
            </Suspense>
          );
        })()}

      {/* A questionnaire filled in as a table */}
      {tableId !== null &&
        (() => {
          const sub = allItems.find((x) => x.sub_id === tableId);
          if (!sub) return null;
          return (
            <Suspense
              fallback={createPortal(
                <div className="fixed inset-0 z-[80] bg-slate-50 flex items-center justify-center gap-2 text-sm text-slate-500">
                  <Loader2 className="w-5 h-5 animate-spin text-sheet-600" /> Opening table...
                </div>,
                document.body
              )}
            >
              <ChecklistTableView
                key={sub.sub_id}
                sub={sub}
                clientName={detail.engagement?.client?.client_name || 'Client'}
                onClose={() => {
                  setTableId(null);
                  invalidate();
                }}
                onChanged={() => invalidate()}
                onToast={(type, message) => setToast({ type, message })}
                onNotTable={() => {
                  setTableId(null);
                  setExcelId(sub.sub_id);
                }}
                onOpenWorkbook={() => setOldCopyId(sub.sub_id)}
              />
            </Suspense>
          );
        })()}

      {/* What the team had in Excel before the checklist became tables */}
      {oldCopyId !== null &&
        (() => {
          const sub = allItems.find((x) => x.sub_id === oldCopyId);
          if (!sub) return null;
          return (
            <Suspense fallback={null}>
              <ExcelView
                key={`old-${sub.sub_id}`}
                sub={sub}
                statutory
                readOnly
                clientName={detail.engagement?.client?.client_name}
                onClose={() => setOldCopyId(null)}
                onSaved={() => undefined}
                onToast={(type, message) => setToast({ type, message })}
              />
            </Suspense>
          );
        })()}

      {showDocs && (
        <GuidedDocsDialog
          workingId={workingId}
          folderId={folderId}
          folderName={currentFolder?.description}
          onClose={() => setShowDocs(false)}
        />
      )}

      <ContextMenu menu={menu} onClose={() => setMenu(null)} busy={pasteMutation.isPending || bulkBusy} />
      <ConfirmDialog
        open={confirmBulkDelete}
        title={`Delete ${selected.length} ${selected.length === 1 ? 'item' : 'items'}?`}
        message="The selected items are removed with their attachments, saved workbooks and (for folders) everything inside them. This cannot be undone."
        confirmLabel="Delete"
        danger
        busy={bulkBusy}
        onCancel={() => setConfirmBulkDelete(false)}
        onConfirm={() => {
          setConfirmBulkDelete(false);
          deleteRows(subItems.filter((x) => selected.includes(x.sub_id)));
        }}
      />
      <ConfirmDialog
        open={!!confirmToExcel}
        title="Switch to Excel?"
        message="The Word text in Procedures Performed will be lost when this becomes an Excel workbook. Download it as Word first if you need it."
        confirmLabel="Switch to Excel and discard the text"
        danger
        onCancel={() => setConfirmToExcel(null)}
        onConfirm={() => {
          const x = confirmToExcel;
          setConfirmToExcel(null);
          if (x) convertKind(x, 'excel');
        }}
      />
      {renameItem &&
        createPortal(
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm" onMouseDown={() => setRenameItem(null)}>
            <form
              onMouseDown={(e) => e.stopPropagation()}
              onSubmit={(e) => {
                e.preventDefault();
                const v = renameText.replace(/\s+/g, ' ').trim();
                if (!v) return;
                updateMutation.mutate({ subId: renameItem.sub_id, data: { description: v } }, { onSuccess: () => setRenameItem(null) });
              }}
              className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden text-xs"
            >
              <div className="px-5 pt-5 pb-3 space-y-2">
                <h3 className="text-sm font-bold text-slate-900">Rename {renameItem.item_kind === 'folder' ? 'folder' : 'workbook'}</h3>
                <input
                  autoFocus
                  value={renameText}
                  maxLength={300}
                  onChange={(e) => setRenameText(e.target.value)}
                  onKeyDown={(e) => e.key === 'Escape' && setRenameItem(null)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 focus:ring-2 focus:ring-blue-500 focus:outline-none"
                />
              </div>
              <div className="flex justify-end gap-2 px-5 py-3 border-t border-slate-200 bg-slate-50">
                <button type="button" onClick={() => setRenameItem(null)} className="px-4 py-2 rounded-lg border border-slate-300 bg-white font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer">
                  Cancel
                </button>
                <button type="submit" disabled={updateMutation.isPending} className="px-4 py-2 rounded-lg bg-blue-600 text-white font-semibold hover:bg-blue-700 disabled:opacity-50 cursor-pointer">
                  Save
                </button>
              </div>
            </form>
          </div>,
          document.body
        )}
      <ConfirmDialog
        open={!!confirmMenuDelete}
        title={confirmMenuDelete?.item_kind === 'folder' ? 'Delete this folder?' : 'Delete this point?'}
        message={
          confirmMenuDelete && (
            <>
              <strong>{pointLabel(confirmMenuDelete)}</strong>
              {confirmMenuDelete.item_kind === 'folder' ? ' and everything inside it' : ''} will be removed with its attachments
              {confirmMenuDelete.item_kind !== 'point' ? ' and saved workbook' : ''}. This cannot be undone.
            </>
          )
        }
        confirmLabel="Delete"
        danger
        busy={deleteMutation.isPending}
        onCancel={() => setConfirmMenuDelete(null)}
        onConfirm={() =>
          confirmMenuDelete &&
          deleteMutation.mutate(confirmMenuDelete.sub_id, {
            onSuccess: () => {
              if (clip?.kind === 'point' && clip.id === confirmMenuDelete.sub_id) clipboard.set(null);
              setConfirmMenuDelete(null);
            },
          })
        }
      />

      {/* Large view overlay */}
      {largeView && (
        <div className="fixed inset-0 z-50 bg-white flex flex-col">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4 bg-slate-50">
            <div>
              <div className="text-xs font-semibold text-slate-500">
                {detail.engagement?.client?.client_name} — {detail.engagement?.audit_type?.audit_name}
              </div>
              <h2 className="text-xl font-bold text-slate-900">
                Ref {detail.custom_ref || ci.item_ref} {heading ? `— ${heading}` : ''}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setLargeView(false)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-300 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              <X className="w-4 h-4" /> Close
            </button>
          </div>
          <div className="flex-1 overflow-auto p-6 space-y-4">
            <ScrollTable className="rounded-xl border border-slate-200 overflow-clip">{renderTable(true)}</ScrollTable>
          </div>
        </div>
      )}
    </div>
  );
};

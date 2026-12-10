import React, { Suspense, lazy, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ScrollTable } from '../components/ScrollTable';
import { createPortal } from 'react-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import axios from 'axios';
import api from '../services/api';
import { useAuth } from '../context/AuthContext';
import { put as blobPut } from '@vercel/blob/client';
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
import { CopyLinkButton } from '../components/CopyLinkButton';
import { checklistPath } from '../utils/links';
import { procedureHeading, STATUS_STYLE, statusLabel } from '../utils/checklist';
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
} from 'lucide-react';

// The spreadsheet grid is large: it only loads when a workbook is opened
const ExcelView = lazy(() => import('../components/ExcelView'));

/** Current status as a colour-coded pill. */
const StatusPill: React.FC<{ value: string; large?: boolean }> = ({ value, large }) => {
  const st = STATUS_STYLE[value] || STATUS_STYLE['Not Started'];
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border font-semibold whitespace-nowrap ${
        large ? 'text-xs' : 'text-[10px]'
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
          large ? 'text-xs' : 'text-[11px]'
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
            <span key={a} className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-semibold">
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
          className="inline-flex items-center gap-1 text-[10px] font-semibold text-blue-700 hover:text-blue-900 cursor-pointer"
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
                  <Tag className="w-4 h-4 text-indigo-600" /> Assertions
                </h3>
                <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="p-1 rounded text-slate-400 hover:text-slate-700 cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-4 space-y-3">
                <div className="grid grid-cols-2 gap-1.5">
                  {[...AUDIT_ASSERTIONS, ...extras].map((a) => (
                    <label key={a} className="flex items-center gap-2 px-2 py-1.5 rounded-lg border border-slate-200 text-xs cursor-pointer hover:bg-slate-50">
                      <input type="checkbox" checked={draft.includes(a)} onChange={() => toggle(a)} className="accent-indigo-600" />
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
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-200 bg-gradient-to-r from-slate-50 to-blue-50/60">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0 shadow-sm">
              <MessageSquareText className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900">{title}</h3>
              {subtitle && <p className="text-[11px] text-slate-500 mt-0.5 line-clamp-2">{subtitle}</p>}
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
          <div className="flex justify-between text-[10px] text-slate-400">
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
          className="inline-flex items-center gap-1 text-[10px] font-semibold text-blue-700 hover:text-blue-900 cursor-pointer"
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
// Any file type; large files go straight to storage (see requestSubItemUploadToken on the server)
const MAX_ATTACHMENT_BYTES = 500 * 1024 * 1024;

/** Uploads one file to a sub checklist point; returns when the attachment is saved. */
const uploadAttachment = async (subId: number, f: File, onProgress: (pct: number) => void) => {
  const ticket = (
    await api.post(`/sub-items/${subId}/attachments/token`, { file_name: f.name, size: f.size, mime_type: f.type || null })
  ).data;
  if (ticket.mode === 'spaces') {
    // Straight to DigitalOcean Spaces with a presigned URL (no app auth header on this request)
    await axios.put(ticket.url, f, {
      headers: { 'Content-Type': ticket.contentType },
      onUploadProgress: (e) => e.total && onProgress(Math.round((e.loaded / e.total) * 100)),
    });
    await api.post(`/sub-items/${subId}/attachments/register`, {
      pathname: ticket.pathname,
      file_name: f.name,
      mime_type: f.type || null,
    });
    return;
  }
  if (ticket.mode === 'direct') {
    await blobPut(ticket.pathname, f, {
      access: 'private',
      token: ticket.token,
      contentType: f.type || 'application/octet-stream',
      multipart: f.size > 8 * 1024 * 1024,
      onUploadProgress: (e) => onProgress(Math.round(e.percentage)),
    });
    await api.post(`/sub-items/${subId}/attachments/register`, {
      pathname: ticket.pathname,
      file_name: f.name,
      mime_type: f.type || null,
    });
    return;
  }
  const fd = new FormData();
  fd.append('file', f);
  await api.post(`/sub-items/${subId}/attachments`, fd, {
    onUploadProgress: (e) => e.total && onProgress(Math.round((e.loaded / e.total) * 100)),
  });
};
const formatSize = (n?: number | null) =>
  !n ? '' : n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;

const fetchAttachmentBlob = async (id: number) =>
  (await api.get(`/sub-items/attachments/${id}/file`, { responseType: 'blob' })).data as Blob;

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

  const open = async (a: WpAttachment) => {
    // Open the tab now so the browser doesn't treat it as a pop-up, then load the file into it
    const tab = window.open('', '_blank');
    try {
      setBusyId(a.attachment_id);
      const url = URL.createObjectURL(await fetchAttachmentBlob(a.attachment_id));
      if (tab) tab.location.href = url;
      else window.location.href = url;
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      tab?.close();
      onToast('error', `Could not open ${a.file_name}.`);
    } finally {
      setBusyId(null);
    }
  };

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
          className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-slate-50 border border-slate-200 text-[10px]"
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
        <div key={`up-${i}`} className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-blue-50 border border-blue-200 text-[10px]">
          <Loader2 className="w-3 h-3 text-blue-600 animate-spin shrink-0" />
          <span className="truncate font-semibold text-slate-700">{u.name}</span>
          <span className="ml-auto text-slate-400 shrink-0">{u.pct ? `${u.pct}%` : 'Uploading…'}</span>
        </div>
      ))}
    </div>
  );

  if (readOnly) {
    return attachments.length ? chips : <span className="text-slate-400">—</span>;
  }

  return (
    <div className="space-y-1.5">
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
        onClick={() => inputRef.current?.click()}
        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-dashed border-blue-300 bg-blue-50/60 text-[10px] font-semibold text-blue-700 hover:bg-blue-100 cursor-pointer"
      >
        <Paperclip className="w-3 h-3" /> Attach file
      </button>
      <p className="text-[9px] text-slate-400">Any file type, up to 500 MB</p>
    </div>
  );
};

/** Stored procedure text -> editor HTML (older points are plain text). */
const toEditorHtml = (v: string) => (looksLikeHtml(v) ? sanitizeHtml(v) : plainToHtml(v || ''));
/** Editor HTML -> stored value: plain text stays plain, formatted text is kept as safe HTML. */
const fromEditorHtml = (html: string) => {
  if (isBlankHtml(html)) return '';
  const clean = sanitizeHtml(html);
  return looksLikeHtml(clean) ? clean : (new DOMParser().parseFromString(clean, 'text/html').body.textContent || '').trim();
};
const splitAssertions = (v: string) => (v || '').split(',').map((x) => x.trim()).filter(Boolean);

/**
 * Full-screen, sheet-style editor for one sub checklist point (works like an Office page): the
 * page itself never scrolls, only the Audit Procedure text box does. Top right: "Modified Since
 * Reviewed" and "Save as Draft"; Cancel sits at the bottom.
 */
const SubPointEditor: React.FC<{
  sub: any;
  canEditProcedure: boolean;
  canReview: boolean;
  isPartner: boolean;
  saving: boolean;
  onCancel: () => void;
  onSave: (data: Record<string, any>) => void;
  onAttachmentsChanged: () => void;
  onToast: (type: 'success' | 'error', message: string) => void;
  onSwitchToExcel?: () => void;
}> = ({ sub, canEditProcedure, canReview, isPartner, saving, onCancel, onSave, onAttachmentsChanged, onToast, onSwitchToExcel }) => {
  const startHtml = useMemo(() => toEditorHtml(sub.description || ''), [sub.sub_id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [procHtml, setProcHtml] = useState(startHtml);
  const [assertions, setAssertions] = useState<string[]>(() => splitAssertions(sub.assertion));
  const [custom, setCustom] = useState('');
  const currentStatus = sub.status;
  const [status, setStatus] = useState<string>(currentStatus);
  const pointHeading = htmlToText(sub.description || '').replace(/\s+/g, ' ').trim() || `Point ${sub.sno}`;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel();
    document.addEventListener('keydown', onKey);
    // The page behind must not scroll while the editor covers it
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [onCancel]);

  const procedure = fromEditorHtml(procHtml);
  const procChanged = canEditProcedure && sanitizeHtml(procHtml) !== sanitizeHtml(startHtml) && procedure !== (sub.description || '');
  const assertionValue = assertions.join(', ');
  const assertionChanged = assertionValue !== splitAssertions(sub.assertion).join(', ');

  /** Save the edits (the status only changes when one is picked). */
  const save = (statusOverride?: string) => {
    if (canEditProcedure && !procedure) {
      onToast('error', 'Audit procedure text cannot be empty.');
      return;
    }
    const next = statusOverride ?? status;
    if (next === REVIEWED_STATUS && next !== currentStatus && !canReview) {
      onToast('error', 'Only reviewers (Senior and above) can mark a point as Reviewed.');
      return;
    }
    const data: Record<string, any> = {};
    if (procChanged) data.description = procedure;
    if (assertionChanged) data.assertion = assertionValue;
    if (next !== currentStatus) data.status = next;
    if (Object.keys(data).length === 0) {
      onCancel();
      return;
    }
    onSave(data);
  };

  const toggle = (a: string) => setAssertions((d) => (d.includes(a) ? d.filter((x) => x !== a) : [...d, a]));
  const extras = assertions.filter((d) => !(AUDIT_ASSERTIONS as readonly string[]).includes(d));
  const colHeadSm = 'shrink-0 px-2.5 py-1 bg-slate-100 border-b border-slate-200 text-[10px] font-bold uppercase tracking-wider text-slate-600';

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={pointHeading}
      className="fixed inset-0 z-[90] bg-slate-50 flex flex-col overflow-hidden"
    >
      {/* Title bar: actions top right */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 py-2.5 bg-gradient-to-r from-blue-900 via-slate-900 to-indigo-900 text-white">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-white/15 shrink-0">#{sub.sno}</span>
          <h3 className="text-sm font-bold truncate min-w-0" title={pointHeading}>
            {pointHeading}
          </h3>
          <span className="shrink-0">
            <StatusPill value={sub.status} />
          </span>
          {!sub.is_default && (
            <span className="hidden lg:inline-flex shrink-0 items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-blue-500/30 text-blue-100">
              Added by {sub.creator?.name || 'user'}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 ml-auto shrink-0">
          {onSwitchToExcel && (
            <div className="hidden sm:inline-flex items-center p-0.5 rounded-lg bg-white/10 text-[11px] font-semibold" role="tablist" aria-label="View">
              <span role="tab" aria-selected="true" className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white text-blue-800 shadow-sm">
                <FileText className="w-3.5 h-3.5" /> Word view
              </span>
              <button type="button" role="tab" aria-selected="false" onClick={onSwitchToExcel} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-white/80 hover:text-white cursor-pointer">
                <FileSpreadsheet className="w-3.5 h-3.5" /> Excel view
              </button>
            </div>
          )}
          <button
            type="button"
            disabled={saving}
            title="Save and mark this point Modified Since Reviewed"
            onClick={() => save(MODIFIED_SINCE_REVIEWED)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-orange-300 bg-orange-50 text-orange-800 text-xs font-semibold hover:bg-orange-100 disabled:opacity-50 cursor-pointer"
          >
            <History className="w-3.5 h-3.5" /> Modified Since Reviewed
          </button>
          <button
            type="button"
            disabled={saving}
            title="Save your changes (Ctrl + Enter)"
            onClick={() => save()}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-500 disabled:opacity-50 cursor-pointer shadow-sm"
          >
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />} Save as Draft
          </button>
          <button type="button" onClick={onCancel} aria-label="Close" className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Body fills the screen; only the procedure text box scrolls */}
      <div className="flex-1 min-h-0 flex flex-col gap-3 p-3 sm:p-4">
        <div className="flex-1 min-h-0 flex flex-col rounded-xl border border-slate-200 bg-white overflow-clip">
          <div className="shrink-0 px-3 py-2 bg-slate-100 border-b border-slate-200 text-[10px] font-bold uppercase tracking-wider text-slate-600 flex items-center justify-between">
            <span>Audit Procedure</span>
            {!canEditProcedure && (
              <span className="inline-flex items-center gap-1 normal-case tracking-normal font-semibold text-slate-500">
                <Lock className="w-3 h-3" /> Only a Partner, Admin or Manager can change this text
              </span>
            )}
          </div>
          <div className="flex-1 min-h-0 p-2">
            {canEditProcedure ? (
              <RichTextEditor ribbon fill initialHtml={startHtml} placeholder="Describe the audit procedure..." onChange={setProcHtml} onSubmit={() => save()} autoFocus contextMenu />
            ) : (
              <div className="h-full overflow-y-auto p-3 rounded-lg bg-slate-50 border border-slate-200 text-sm text-slate-800">
                <RichTextView value={sub.description || ''} />
              </div>
            )}
          </div>
        </div>

        {/* Assertion | Attachment | Status (like the sheet's columns) */}
        <div className="shrink-0 grid grid-cols-1 md:grid-cols-[1.4fr_1fr_0.8fr] max-h-[34vh] rounded-xl border border-slate-200 bg-white overflow-clip">
          <div className="md:border-r border-slate-200 flex flex-col min-h-0">
            <div className={colHeadSm}>Assertion</div>
            <div className="p-2 space-y-1.5 overflow-y-auto">
              <div className="flex flex-wrap gap-1">
                {[...AUDIT_ASSERTIONS, ...extras].map((a) => (
                  <label
                    key={a}
                    className={`flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[11px] cursor-pointer ${
                      assertions.includes(a) ? 'border-indigo-300 bg-indigo-50 text-indigo-800 font-semibold' : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                    }`}
                  >
                    <input type="checkbox" checked={assertions.includes(a)} onChange={() => toggle(a)} className="accent-indigo-600 w-3 h-3" />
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
                className="w-full px-2 py-1 text-[11px] rounded-md border border-slate-300 focus:ring-2 focus:ring-blue-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="md:border-r border-t md:border-t-0 border-slate-200 flex flex-col min-h-0">
            <div className={colHeadSm}>Attachment</div>
            <div className="p-2 overflow-y-auto">
              <WpRefCell
                subId={sub.sub_id}
                attachments={sub.attachments || []}
                canRemove={() => isPartner}
                onChanged={onAttachmentsChanged}
                onToast={onToast}
              />
              <p className="mt-1 text-[10px] text-slate-400">Files save as soon as they upload.</p>
            </div>
          </div>

          <div className="border-t md:border-t-0 border-slate-200 flex flex-col min-h-0">
            <div className={colHeadSm}>Status</div>
            <div className="p-2 space-y-1 overflow-y-auto">
              {STATUS_OPTIONS.map((st) => {
                const sty = STATUS_STYLE[st];
                const active = st === status;
                const locked = st === REVIEWED_STATUS && !canReview && currentStatus !== REVIEWED_STATUS;
                return (
                  <button
                    key={st}
                    type="button"
                    disabled={locked}
                    title={locked ? 'Only reviewers (Senior and above) can mark Reviewed' : undefined}
                    onClick={() => setStatus(st)}
                    className={`w-full flex items-center justify-between gap-2 px-2 py-0.5 rounded-md text-[11px] font-semibold border transition ${
                      active ? sty.pill : 'border-slate-200 text-slate-700 hover:bg-slate-50'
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
          </div>
        </div>
      </div>

      {/* Bottom bar: Cancel */}
      <div className="shrink-0 flex items-center justify-between gap-3 px-4 sm:px-6 py-2.5 border-t border-slate-200 bg-white">
        <p className="text-[10px] text-slate-500 hidden sm:block">
          Ctrl + Enter saves. Right-click the text for formatting. Editing a reviewed point marks it “Modified Since Reviewed”.
        </p>
        <button
          type="button"
          onClick={onCancel}
          className="ml-auto px-5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
        >
          Cancel
        </button>
      </div>
    </div>,
    document.body
  );
};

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
  const [excelId, setExcelId] = useState<number | null>(null);
  const [showDocs, setShowDocs] = useState(false);
  const [menu, setMenu] = useState<MenuState>(null);
  const [confirmMenuDelete, setConfirmMenuDelete] = useState<any | null>(null);
  const clip = useClipboard();

  const [newPoint, setNewPoint] = useState('');
  const [largeView, setLargeView] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [dragId, setDragId] = useState<number | null>(null);
  const [dragOverId, setDragOverId] = useState<number | null>(null);
  const scrolledRef = useRef<number | null>(null);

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

  // Sibling rows (for previous / next navigation)
  const { data: siblings } = useQuery<any[]>({
    queryKey: ['workingItems', engagementId],
    queryFn: async () => (await api.get(`/working-items/engagement/${engagementId}`)).data.data,
    enabled: !!engagementId,
    staleTime: 60 * 1000,
  });

  const ordered = useMemo(() => [...(siblings || [])].sort(compareWorkingItems), [siblings]);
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
    mutationFn: async (description: string) =>
      (await api.post(`/working-items/${workingId}/sub-items`, { description, parent_sub_id: folderId })).data,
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
      setToast({ type: 'success', message: 'Audit procedure added.' });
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
  const subItems: any[] = useMemo(
    () => allItems.filter((x) => (x.parent_sub_id ?? null) === folderId).sort((a, b) => a.sno - b.sno),
    [allItems, folderId]
  );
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
    mutationFn: async (p: { after?: number | null; parent: number | null }) =>
      (
        await api.post('/sub-items/paste', {
          mode: clip!.mode,
          source_sub_id: clip!.id,
          target_working_id: workingId,
          target_parent_sub_id: p.parent,
          after_sub_id: p.after || null,
        })
      ).data,
    onSuccess: () => {
      const moved = clip?.mode === 'cut';
      if (moved) clipboard.set(null);
      queryClient.invalidateQueries({ queryKey: ['workingItemDetail'] });
      queryClient.invalidateQueries({ queryKey: ['workingItems'] });
      queryClient.invalidateQueries({ queryKey: ['engagements'] });
      setToast({ type: 'success', message: moved ? 'Moved.' : 'Pasted.' });
    },
    onError: onErr,
  });
  const pasteState = (into: number | null): { disabled: boolean; reason?: string; hint?: string } => {
    if (!clip) return { disabled: true, reason: 'Copy or cut a point first' };
    if (clip.kind !== 'point') return { disabled: true, reason: 'The clipboard holds a whole checklist: paste it in the checklist list' };
    if (clip.mode === 'cut' && !canEditDefaults) return { disabled: true, reason: 'Only a Partner, Admin or Manager can move points' };
    if (clip.mode === 'cut' && into !== null) {
      for (let f: any = itemById.get(into); f; f = f.parent_sub_id ? itemById.get(f.parent_sub_id) : null) {
        if (f.sub_id === clip.id) return { disabled: true, reason: 'A folder cannot be pasted inside itself' };
      }
    }
    return { disabled: false, hint: `${clip.mode === 'cut' ? 'Move' : 'Copy'}: ${clip.label}` };
  };
  const pointLabel = (x: any) => `#${x.sno} ${htmlToText(x.description || '').replace(/\s+/g, ' ').trim()}`.slice(0, 80);
  const openItem = (x: any) => {
    if (x.item_kind === 'folder') openFolder(x.sub_id);
    else if (x.item_kind === 'excel') setExcelId(x.sub_id);
    else setEditingId(x.sub_id);
  };
  const rowMenu = (e: React.MouseEvent, x: any) => {
    e.preventDefault();
    e.stopPropagation();
    const below = pasteState(folderId);
    const inside = pasteState(x.sub_id);
    const put = (mode: 'copy' | 'cut') => {
      clipboard.set({ kind: 'point', mode, id: x.sub_id, label: pointLabel(x), engagementId, workingId, isFolder: x.item_kind === 'folder' });
      setToast({
        type: 'success',
        message: mode === 'cut' ? 'Cut — right-click where it should go and choose Paste.' : x.item_kind === 'folder' ? 'Folder copied with everything in it.' : 'Copied.',
      });
    };
    setMenu({
      x: e.clientX,
      y: e.clientY,
      title: pointLabel(x),
      items: [
        {
          label: x.item_kind === 'folder' ? 'Open folder' : x.item_kind === 'excel' ? 'Open in Excel view' : 'Open',
          icon: x.item_kind === 'folder' ? FolderOpen : x.item_kind === 'excel' ? FileSpreadsheet : ExternalLink,
          onSelect: () => openItem(x),
        },
        ...(x.item_kind === 'excel' ? [{ label: 'Open in Word view', icon: FileText, onSelect: () => setEditingId(x.sub_id) }] : []),
        { divider: true as const },
        {
          label: 'Cut',
          icon: Scissors,
          disabled: !canEditDefaults,
          disabledReason: 'Only a Partner, Admin or Manager can move points',
          onSelect: () => put('cut'),
        },
        { label: 'Copy', icon: Copy, onSelect: () => put('copy') },
        {
          label: 'Paste below',
          icon: ClipboardPaste,
          disabled: below.disabled || (clip?.mode === 'cut' && clip.id === x.sub_id),
          disabledReason: below.reason || 'Pick another row to move it to',
          hint: below.hint,
          onSelect: () => pasteMutation.mutate({ after: x.sub_id, parent: folderId }),
        },
        ...(x.item_kind === 'folder'
          ? [
              {
                label: 'Paste inside this folder',
                icon: ClipboardPaste,
                disabled: inside.disabled || (clip?.mode === 'cut' && clip.id === x.sub_id),
                disabledReason: inside.reason || 'A folder cannot be pasted inside itself',
                onSelect: () => pasteMutation.mutate({ parent: x.sub_id }),
              },
            ]
          : []),
        { divider: true as const },
        {
          label: 'Delete',
          icon: Trash2,
          danger: true,
          disabled: !isPartner,
          disabledReason: 'Only a Partner can delete points',
          onSelect: () => setConfirmMenuDelete(x),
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
          onSelect: () => pasteMutation.mutate({ parent: folderId }),
        },
      ],
    });
  };

  const moveTo = (fromId: number, toId: number) => {
    if (fromId === toId) return;
    const ids = subItems.map((x) => x.sub_id);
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
  const rowUnderPointer = (y: number): number | null => {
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
      const r = rowUnderPointer(ev.clientY);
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
      const r = rowUnderPointer(ev.clientY);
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
    setNewPoint('');
    scrolledRef.current = null;
  }, [workingId, folderId]);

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

  const canEditDesc = (s: any) => !s.is_default || canEditDefaults;

  const renderTable = (large: boolean) => (
    <table className={`w-full table-fixed text-left border-collapse ${large ? 'text-sm min-w-[1100px]' : 'text-xs min-w-[900px]'}`}>
      {/* Fixed widths for the narrow columns; procedure / observations / query share the rest */}
      <colgroup>
        {!large && <col className="w-7" />}
        <col className="w-10" />
        <col />
        <col className={large ? 'w-40' : 'w-28'} />
        <col className={large ? 'w-48' : 'w-36'} />
        <col className="w-[15%]" />
        <col className="w-[15%]" />
        <col className={large ? 'w-40' : 'w-36'} />
        {!large && <col className="w-11" />}
        {!large && <col className="w-11" />}
      </colgroup>
      <thead>
        <tr
          className={`bg-slate-100 text-slate-700 border-b border-slate-200 font-semibold uppercase tracking-wide ${
            large ? 'text-xs' : 'text-[10px]'
          }`}
        >
          {!large && <th className="py-2.5 pl-1.5" aria-label="Reorder" />}
          <th className="py-2.5 px-1 text-center">S No.</th>
          <th className="py-2.5 px-2">Audit Procedure</th>
          <th className="py-2.5 px-2">Assertion</th>
          <th className="py-2.5 px-2">Attachment</th>
          <th className="py-2.5 px-2">Audit Observations</th>
          <th className="py-2.5 px-2">Query Sheet</th>
          <th className="py-2.5 px-2">Status</th>
          {!large && <th className="py-2.5 px-1 text-center">Link</th>}
          {!large && <th className="py-2.5 px-1 text-center" aria-label="Remove" />}
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-100">
        {subItems.map((s, idx) => {
          const highlighted = highlightId === s.sub_id;
          const rowPath = checklistPath(engagementId, workingId, s.sub_id);
          const isDragTarget = !large && dragOverId === s.sub_id && dragId !== s.sub_id;
          return (
            <tr
              key={s.sub_id}
              id={large ? undefined : `point-${s.sub_id}`}
              data-sub-id={large ? undefined : s.sub_id}
              onContextMenu={large ? undefined : (e) => rowMenu(e, s)}
              className={`align-top transition ${dragId === s.sub_id ? 'opacity-40' : ''} ${
                clip?.kind === 'point' && clip.mode === 'cut' && clip.id === s.sub_id ? 'opacity-50 outline outline-2 outline-dashed outline-blue-400 -outline-offset-2' : ''
              } ${
                isDragTarget ? 'outline outline-2 outline-blue-400 -outline-offset-2' : ''
              } ${
                highlighted
                  ? 'bg-yellow-50 ring-2 ring-inset ring-yellow-300'
                  : s.status === MODIFIED_SINCE_REVIEWED
                  ? 'bg-orange-50/60'
                  : s.is_default
                  ? 'bg-white'
                  : 'bg-blue-50/30'
              }`}
            >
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

              {/* Audit procedure text (may carry formatting from the editor) */}
              <td
                className={`py-3 px-2 break-words ${large ? '' : 'cursor-pointer hover:bg-blue-50/60'}`}
                title={
                  large ? undefined : s.item_kind === 'folder' ? 'Open this folder' : s.item_kind === 'excel' ? 'Open in Excel view' : 'Click to open this point'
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
                        <div className={`text-slate-900 font-semibold leading-snug ${large ? 'text-sm' : ''}`}>{s.description}</div>
                        <div className="text-[10px] font-semibold text-amber-700">
                          Folder · {childCount(s.sub_id)} {childCount(s.sub_id) === 1 ? 'item' : 'items'}
                          {s.doc_count ? ` · ${s.doc_count} guided procedure${s.doc_count === 1 ? '' : 's'}` : ''}
                          {!large && ' — click to open'}
                        </div>
                      </div>
                    </div>
                  ) : s.item_kind === 'excel' ? (
                    <div className="flex items-start gap-2">
                      <span className="mt-0.5 w-7 h-7 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0">
                        <FileSpreadsheet className="w-4 h-4" />
                      </span>
                      <div className="min-w-0">
                        <div className={`text-slate-900 font-medium leading-snug ${large ? 'text-sm' : ''}`}>{s.description}</div>
                        <div className="text-[10px] font-semibold text-emerald-700">
                          Excel workbook{s.has_workbook ? ' · saved copy' : ''}
                          {!large && ' — click to open'}
                        </div>
                      </div>
                    </div>
                  ) : (
                  <div className={`text-slate-900 font-medium leading-relaxed ${large ? 'text-sm' : ''}`}>
                    <RichTextView value={s.description || ''} />
                  </div>
                  )}
                  {!large && !s.is_default && (
                    <span className="inline-flex items-center gap-2 text-[10px] font-semibold text-blue-700">Added by {s.creator?.name || 'user'}</span>
                  )}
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
                    modalSubtitle={`#${s.sno} — ${htmlToText(s.description)}`}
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
                      modalSubtitle={`#${s.sno} — ${htmlToText(s.description)}`}
                      onSave={(v) => updateMutation.mutate({ subId: s.sub_id, data: { query_comment: v } })}
                      footer={
                        s.query_comment && s.query_user ? (
                          <p className="text-[10px] text-amber-700">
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
                <td className="py-3 px-1 text-center">
                  <CopyLinkButton path={rowPath} iconOnly />
                </td>
              )}

              {!large && (
                <td className="py-3 px-1 text-center">
                  {!isPartner ? (
                    <span className="inline-flex text-slate-300" title="Only a Partner can remove points">
                      <Lock className="w-3.5 h-3.5" />
                    </span>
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
                      className="p-1.5 rounded-lg border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </td>
              )}
            </tr>
          );
        })}
      </tbody>
    </table>
  );

  return (
    <div className="space-y-5">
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
          <ArrowLeft className="w-3.5 h-3.5" /> Back to Checklist
        </Link>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={!prev}
            onClick={() => prev && navigate(checklistPath(engagementId, prev.working_id))}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" /> {prev ? `Ref ${prev.checklist_item.item_ref}` : 'Previous'}
          </button>
          <button
            type="button"
            disabled={!next}
            onClick={() => next && navigate(checklistPath(engagementId, next.working_id))}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
          >
            {next ? `Ref ${next.checklist_item.item_ref}` : 'Next'} <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Check list Details */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-clip">
        <div className="bg-gradient-to-r from-blue-900 via-slate-900 to-indigo-900 px-5 py-3 text-white flex items-center justify-between gap-3">
          <h1 className="text-base font-bold tracking-wide flex items-center gap-2">
            <ClipboardList className="w-5 h-5 text-teal-300" /> Check list Details
          </h1>
          <CopyLinkButton path={checklistPath(engagementId, workingId)} label="Copy Checklist Link" />
        </div>
        <div className="p-5 space-y-4 text-xs">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="space-y-1.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs font-bold px-2.5 py-1 rounded bg-slate-900 text-white">Ref {ci.item_ref}</span>
                {ci.accounting_reference && (
                  <span className="px-2 py-0.5 rounded bg-purple-50 text-purple-700 border border-purple-200 text-[10px] font-semibold">
                    {ci.accounting_reference}
                  </span>
                )}
                <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-semibold">{ci.phase_category}</span>
                {detail.status && <StatusPill value={detail.status} />}
              </div>
              {heading && <h2 className="text-lg font-bold text-slate-900">{heading}</h2>}
            </div>
            <div className="md:w-80 shrink-0 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-700">
                  {done} of {leaves.length} {leaves.length === 1 ? (detail.file_based ? 'item' : 'point') : detail.file_based ? 'items' : 'points'} done · {reviewed} reviewed
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold text-[10px]">
                  <MessageSquareText className="w-3 h-3" /> {queries} {queries === 1 ? 'query' : 'queries'}
                </span>
              </div>
              <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                <div
                  className="h-full rounded-full bg-emerald-500 transition-all"
                  style={{ width: `${leaves.length ? Math.round((done / leaves.length) * 100) : 0}%` }}
                />
              </div>
              {modified > 0 && (
                <p className="inline-flex items-center gap-1 text-[10px] font-semibold text-orange-700">
                  <History className="w-3 h-3" /> {modified} {modified === 1 ? 'point was' : 'points were'} modified since review
                </p>
              )}
            </div>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
            {[
              ['Client', detail.engagement?.client?.client_name],
              ['Engagement', detail.engagement?.audit_type?.audit_name],
              ['Performed By', performedBy],
              ['Reviewed By', reviewedBy],
            ].map(([k, v]) => (
              <div key={k} className="px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 min-w-0">
                <div className="text-[10px] uppercase tracking-wider font-semibold text-slate-500">{k}</div>
                <div className="font-semibold text-slate-900 truncate" title={v || ''}>
                  {v || '-'}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Sub Check List */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-clip">
        <div className="px-5 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 flex flex-wrap items-center gap-1 text-sm">
            {trail.length === 0 ? (
              <h2 className="font-bold text-slate-900">Sub Check List</h2>
            ) : (
              <nav aria-label="Folder path" className="flex flex-wrap items-center gap-1 min-w-0">
                <button type="button" onClick={() => openFolder(null)} className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline cursor-pointer">
                  <Home className="w-3.5 h-3.5" /> Sub Check List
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
          {detail.file_based && (
            <button
              type="button"
              onClick={() => setShowDocs(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-sm cursor-pointer"
            >
              <BookOpenCheck className="w-4 h-4" /> Guided Audit Procedures
            </button>
          )}
        </div>

        <div onContextMenu={listMenu}>
          {subItems.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              {currentFolder ? 'This folder is empty.' : 'No points yet.'} Add one below{clip?.kind === 'point' ? ', or right-click here to paste' : ''}.
            </div>
          ) : (
            <ScrollTable>{renderTable(false)}</ScrollTable>
          )}
        </div>

        {/* Add new point */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (newPoint.trim()) addMutation.mutate(newPoint.trim());
          }}
          className="flex flex-col sm:flex-row gap-2 p-4 border-t border-slate-200 bg-slate-50/60"
        >
          <input
            type="text"
            value={newPoint}
            onChange={(e) => setNewPoint(e.target.value)}
            placeholder={currentFolder ? `Add a new audit procedure to ${currentFolder.description}...` : 'Add a new audit procedure...'}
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

      {/* View Access */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900">View Access</h3>
          <p className="text-xs text-slate-500">Display the above data in large view.</p>
        </div>
        <button
          type="button"
          onClick={() => setLargeView(true)}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
        >
          <Maximize2 className="w-4 h-4" /> Display in Large View
        </button>
      </div>

      {/* Sheet-style point editor */}
      {editingId !== null &&
        (() => {
          const sub = subItems.find((x) => x.sub_id === editingId);
          if (!sub) return null;
          return (
            <SubPointEditor
              key={sub.sub_id}
              sub={sub}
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
              onSwitchToExcel={
                sub.item_kind === 'excel'
                  ? () => {
                      setEditingId(null);
                      setExcelId(sub.sub_id);
                    }
                  : undefined
              }
            />
          );
        })()}

      {/* Excel view of a workbook point */}
      {excelId !== null &&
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
                onClose={() => setExcelId(null)}
                onSwitchToWord={() => {
                  setExcelId(null);
                  setEditingId(sub.sub_id);
                }}
                onSaved={() => invalidate()}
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

      <ContextMenu menu={menu} onClose={() => setMenu(null)} busy={pasteMutation.isPending} />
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
                Ref {ci.item_ref} {heading ? `— ${heading}` : ''}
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

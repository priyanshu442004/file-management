import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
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
  DRAFT_STATUS,
  MODIFIED_SINCE_REVIEWED,
} from '@shared/types';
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
} from 'lucide-react';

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

/** The statuses a user can pick (stored value -> label via statusLabel). 'Modified Since Reviewed' is also set automatically. */
const STATUS_OPTIONS: string[] = ['Not Started', DRAFT_STATUS, 'Completed', REVIEWED_STATUS, MODIFIED_SINCE_REVIEWED];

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
  const current = value === 'Started' ? DRAFT_STATUS : value;

  useLayoutEffect(() => {
    if (!open || !btnRef.current) return;
    const r = btnRef.current.getBoundingClientRect();
    const menuH = STATUS_OPTIONS.length * 36 + 10;
    const below = window.innerHeight - r.bottom > menuH + 8;
    setPos({ top: below ? r.bottom + 4 : r.top - menuH - 4, left: r.left, width: Math.max(r.width, 180) });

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
        className={`w-full min-w-[140px] inline-flex items-center justify-between gap-2 py-1.5 pl-2.5 pr-2 rounded-full border font-semibold cursor-pointer focus:outline-none focus:ring-2 focus:ring-blue-500 ${
          large ? 'text-xs' : 'text-[11px]'
        } ${style.pill}`}
      >
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <span className={`w-2 h-2 rounded-full ${style.dot}`} />
          {statusLabel(value)}
        </span>
        <ChevronDown className={`w-3.5 h-3.5 opacity-70 transition ${open ? 'rotate-180' : ''}`} />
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

/** Page-level bulk actions from the client sheet: Started / Completed / Reviewed. */
const STATUS_ACTIONS: { status: string; label: string; icon: React.ElementType; on: string }[] = [
  { status: DRAFT_STATUS, label: 'Started', icon: Save, on: 'bg-blue-600 text-white border-blue-600' },
  { status: 'Completed', label: 'Completed', icon: CheckCircle2, on: 'bg-emerald-600 text-white border-emerald-600' },
  { status: REVIEWED_STATUS, label: 'Reviewed', icon: ShieldCheck, on: 'bg-purple-600 text-white border-purple-600' },
];

/** Shortcuts at the top of the point editor: "Save as Draft" saves and marks the point Started. */
const MODAL_ACTIONS = STATUS_ACTIONS.map((a) => (a.status === DRAFT_STATUS ? { ...a, label: 'Save as Draft' } : a));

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
            className="truncate font-semibold text-blue-700 hover:underline text-left cursor-pointer"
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
 * Sheet-style editor for one sub checklist point (client's Excel mock-up): an Excel-like ribbon
 * over the Audit Procedure, then Assertion / Attachment / Status. The top bar has Save as Draft /
 * Completed / Reviewed shortcuts that save and set the status in one step.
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
}> = ({ sub, canEditProcedure, canReview, isPartner, saving, onCancel, onSave, onAttachmentsChanged, onToast }) => {
  const startHtml = useMemo(() => toEditorHtml(sub.description || ''), [sub.sub_id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [procHtml, setProcHtml] = useState(startHtml);
  const [assertions, setAssertions] = useState<string[]>(() => splitAssertions(sub.assertion));
  const [custom, setCustom] = useState('');
  const [status, setStatus] = useState<string>(sub.status === 'Started' ? DRAFT_STATUS : sub.status);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onCancel]);

  const procedure = fromEditorHtml(procHtml);
  const procChanged = canEditProcedure && sanitizeHtml(procHtml) !== sanitizeHtml(startHtml) && procedure !== (sub.description || '');
  const assertionValue = assertions.join(', ');
  const assertionChanged = assertionValue !== splitAssertions(sub.assertion).join(', ');
  const currentStatus = sub.status === 'Started' ? DRAFT_STATUS : sub.status;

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
  const colHead = 'px-3 py-2 bg-slate-100 border-b border-slate-200 text-[10px] font-bold uppercase tracking-wider text-slate-600';
  const colHeadSm = 'px-2.5 py-1 bg-slate-100 border-b border-slate-200 text-[10px] font-bold uppercase tracking-wider text-slate-600';

  return createPortal(
    <div className="fixed inset-0 z-[90] flex items-start sm:items-center justify-center p-3 sm:p-6 bg-slate-900/50 backdrop-blur-sm overflow-y-auto" onClick={onCancel}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Edit sub checklist point ${sub.sno}`}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-5xl bg-white rounded-2xl shadow-2xl border border-slate-200 my-auto"
      >
        {/* Title bar */}
        <div className="flex items-center justify-between gap-3 px-5 py-3 rounded-t-2xl bg-gradient-to-r from-blue-900 via-slate-900 to-indigo-900 text-white">
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-white/15">#{sub.sno}</span>
            <h3 className="text-sm font-bold truncate">Edit Sub Checklist Point</h3>
            {!sub.is_default && (
              <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-blue-500/30 text-blue-100">
                Added by {sub.creator?.name || 'user'}
              </span>
            )}
          </div>
          <button type="button" onClick={onCancel} aria-label="Close" className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Action bar (top): Save as Draft / Completed / Reviewed save-and-mark shortcuts + Save */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-2 border-b border-slate-200 bg-slate-50">
          <p className="text-[10px] text-slate-500">Ctrl + Enter saves. Right-click the text for formatting. Editing a reviewed point marks it “Modified Since Reviewed”.</p>
          <div className="flex flex-wrap items-center gap-1.5">
            {MODAL_ACTIONS.map(({ status: st, label, icon: Icon }) => {
              const locked = st === REVIEWED_STATUS && !canReview;
              const tone = st === DRAFT_STATUS ? 'border-blue-300 text-blue-700 hover:bg-blue-50' : st === 'Completed' ? 'border-emerald-300 text-emerald-700 hover:bg-emerald-50' : 'border-purple-300 text-purple-700 hover:bg-purple-50';
              return (
                <button
                  key={st}
                  type="button"
                  disabled={locked || saving}
                  title={locked ? 'Only reviewers (Senior and above) can mark Reviewed' : st === DRAFT_STATUS ? 'Save as draft (marks the point Started)' : `Save and mark ${label}`}
                  onClick={() => save(st)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border bg-white text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer ${tone}`}
                >
                  <Icon className="w-3.5 h-3.5" /> {label}
                </button>
              );
            })}
            <button
              type="button"
              disabled={saving}
              onClick={() => save()}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50 cursor-pointer shadow-sm"
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />} Save
            </button>
            <button type="button" onClick={onCancel} className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer">
              Cancel
            </button>
          </div>
        </div>

        <div className="p-3 sm:p-4 space-y-3">
          {/* Audit Procedure with the Excel-style ribbon */}
          <div className="rounded-xl border border-slate-200 overflow-visible">
            <div className={`${colHead} rounded-t-xl flex items-center justify-between`}>
              <span>Audit Procedure</span>
              {!canEditProcedure && (
                <span className="inline-flex items-center gap-1 normal-case tracking-normal font-semibold text-slate-500">
                  <Lock className="w-3 h-3" /> Only a Partner can change this text
                </span>
              )}
            </div>
            <div className="p-2">
              {canEditProcedure ? (
                <RichTextEditor ribbon initialHtml={startHtml} placeholder="Describe the audit procedure..." onChange={setProcHtml} onSubmit={() => save()} autoFocus minHeight={320} contextMenu />
              ) : (
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-sm text-slate-800">
                  <RichTextView value={sub.description || ''} />
                </div>
              )}
            </div>
          </div>

          {/* Assertion | Attachment | Status (like the sheet's columns) */}
          <div className="grid grid-cols-1 md:grid-cols-[1.4fr_1fr_0.8fr] rounded-xl border border-slate-200 overflow-clip">
            <div className="md:border-r border-slate-200">
              <div className={colHeadSm}>Assertion</div>
              <div className="p-2 space-y-1.5">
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
                <div className="flex gap-2">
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
                    className="flex-1 px-2 py-1 text-[11px] rounded-md border border-slate-300 focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  />
                </div>
              </div>
            </div>

            <div className="md:border-r border-t md:border-t-0 border-slate-200">
              <div className={colHeadSm}>Attachment</div>
              <div className="p-2">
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

            <div className="border-t md:border-t-0 border-slate-200">
              <div className={colHeadSm}>Status</div>
              <div className="p-2 space-y-1">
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
                        {st === DRAFT_STATUS ? 'Save as Draft' : statusLabel(st)}
                      </span>
                      {active ? <Check className="w-3.5 h-3.5" /> : locked ? <Lock className="w-3 h-3" /> : null}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

      </div>
    </div>,
    document.body
  );
};

export const SubChecklist: React.FC = () => {
  const { engagementId: engParam, workingId: wiParam } = useParams();
  const engagementId = Number(engParam);
  const workingId = Number(wiParam);
  const [searchParams] = useSearchParams();
  const highlightId = Number(searchParams.get('point')) || null;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const isReviewer = hasRole(user?.role, REVIEWER_ROLES);
  const isPartner = canRemove(user?.role); // partners: remove anything, edit predefined points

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

  const ordered = useMemo(() => {
    const key = (r: string) => r.split('.').map((n) => Number(n) || 0);
    return [...(siblings || [])].sort((a, b) => {
      const x = key(a.checklist_item.item_ref);
      const y = key(b.checklist_item.item_ref);
      return x[0] - y[0] || (x[1] || 0) - (y[1] || 0) || a.working_id - b.working_id;
    });
  }, [siblings]);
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
      (await api.post(`/working-items/${workingId}/sub-items`, { description })).data,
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
    mutationFn: async (order: number[]) => (await api.put(`/working-items/${workingId}/sub-items/order`, { order })).data,
    onMutate: (order: number[]) =>
      queryClient.setQueryData(detailKey, (old: any) => {
        if (!old) return old;
        const byId = new Map(old.sub_items.map((x: any) => [x.sub_id, x]));
        return { ...old, sub_items: order.map((id, i) => ({ ...(byId.get(id) as any), sno: i + 1 })) };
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

  const bulkMutation = useMutation({
    mutationFn: async (status: string) => (await api.put(`/working-items/${workingId}/sub-items/status`, { status })).data,
    onSuccess: (res, status) => {
      invalidate();
      const label = statusLabel(status);
      setToast({
        type: 'success',
        message: res.updated ? `${res.updated} of ${res.total} points marked ${label}.` : `No points needed to change to ${label}.`,
      });
    },
    onError: onErr,
  });

  const subItems: any[] = detail?.sub_items || [];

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
    setNewPoint('');
    scrolledRef.current = null;
  }, [workingId]);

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
  const done = subItems.filter((s) => isDoneStatus(s.status)).length;
  const reviewed = subItems.filter((s) => s.status === REVIEWED_STATUS).length;
  const modified = subItems.filter((s) => s.status === MODIFIED_SINCE_REVIEWED).length;
  const heading = detail.heading || procedureHeading(ci.procedure);
  const queries = subItems.filter((s) => s.query_comment && !isBlankHtml(s.query_comment)).length;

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

  const canEditDesc = (s: any) => !s.is_default || isPartner;

  const renderTable = (large: boolean) => (
    <table className={`w-full text-left border-collapse ${large ? 'text-sm min-w-[1200px]' : 'text-xs min-w-[1280px]'}`}>
      <thead>
        <tr
          className={`bg-slate-100 text-slate-700 border-b border-slate-200 font-semibold uppercase tracking-wider whitespace-nowrap ${
            large ? 'text-xs' : 'text-[10px]'
          }`}
        >
          {!large && <th className="py-2.5 pl-2 w-8" aria-label="Drag to reorder" />}
          <th className="py-2.5 px-3 w-14 text-center">S No.</th>
          <th className="py-2.5 px-3 min-w-[220px]">Audit Procedure</th>
          <th className="py-2.5 px-3 w-44">Assertion</th>
          <th className="py-2.5 px-3 w-52">Attachment</th>
          <th className="py-2.5 px-3 min-w-[200px]">Audit Observations</th>
          <th className="py-2.5 px-3 min-w-[200px]">Query Sheet</th>
          <th className="py-2.5 px-3 w-[150px]">Status</th>
          {!large && <th className="py-2.5 px-2 w-24 text-center">Copy Link</th>}
          {!large && <th className="py-2.5 px-2 w-20 text-center">Action</th>}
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
              className={`align-top transition ${dragId === s.sub_id ? 'opacity-40' : ''} ${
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
                <td className="py-3 pl-2">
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
              <td className="py-3 px-3 text-center font-mono font-bold text-slate-700">{s.sno}</td>

              {/* Audit procedure text (may carry formatting from the editor) */}
              <td
                className={`py-3 px-3 ${large ? '' : 'cursor-pointer hover:bg-blue-50/60'}`}
                title={large ? undefined : 'Click to open this point'}
                onClick={large ? undefined : () => setEditingId(s.sub_id)}
              >
                <div className="space-y-1">
                  <div className={`text-slate-900 font-medium leading-relaxed ${large ? 'text-sm' : ''}`}>
                    <RichTextView value={s.description || ''} />
                  </div>
                  {!large && !s.is_default && (
                    <span className="inline-flex items-center gap-2 text-[10px] font-semibold text-blue-700">Added by {s.creator?.name || 'user'}</span>
                  )}
                </div>
              </td>

              {/* Assertion */}
              <td className="py-3 px-3">
                <AssertionCell
                  value={s.assertion || ''}
                  readOnly={large}
                  onSave={(v) => updateMutation.mutate({ subId: s.sub_id, data: { assertion: v } })}
                />
              </td>

              {/* Attachment */}
              <td className="py-3 px-3">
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
              <td className="py-3 px-3">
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
              <td className="py-3 px-3">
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

              {/* Status: Started / Completed / Reviewed */}
              <td className="py-3 px-3">
                <StatusSelect
                  value={s.status}
                  large={large}
                  canReview={isReviewer}
                  onChange={(st) => updateMutation.mutate({ subId: s.sub_id, data: { status: st } })}
                />
              </td>

              {!large && (
                <td className="py-3 px-3 text-center">
                  <CopyLinkButton path={rowPath} />
                </td>
              )}

              {!large && (
                <td className="py-3 px-3 text-center">
                  {!isPartner ? (
                    <span className="inline-flex items-center gap-1 text-[10px] text-slate-400 font-semibold" title="Only a Partner can remove points">
                      <Lock className="w-3 h-3" /> Partner only
                    </span>
                  ) : confirmDeleteId === s.sub_id ? (
                    <div className="flex flex-col items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          deleteMutation.mutate(s.sub_id);
                          setConfirmDeleteId(null);
                        }}
                        className="px-2 py-1 rounded-lg bg-red-600 text-white text-[11px] font-semibold hover:bg-red-700 cursor-pointer"
                      >
                        Confirm
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="text-[10px] text-slate-500 hover:text-slate-800 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(s.sub_id)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 text-[11px] font-semibold cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" /> Remove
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
                  {done} of {subItems.length} {subItems.length === 1 ? 'point' : 'points'} done · {reviewed} reviewed
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold text-[10px]">
                  <MessageSquareText className="w-3 h-3" /> {queries} {queries === 1 ? 'query' : 'queries'}
                </span>
              </div>
              <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                <div
                  className="h-full rounded-full bg-emerald-500 transition-all"
                  style={{ width: `${subItems.length ? Math.round((done / subItems.length) * 100) : 0}%` }}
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
          <h2 className="text-sm font-bold text-slate-900">Sub Check List</h2>
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
            <span className="inline-flex items-center gap-1">
              <GripVertical className="w-3 h-3" /> Drag to reorder
            </span>
            <span className="inline-flex items-center gap-1">
              <Pencil className="w-3 h-3" /> Click a point to open it
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded bg-blue-100 border border-blue-200" /> Added points
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded bg-orange-100 border border-orange-200" /> Modified since reviewed
            </span>
          </div>
        </div>

        <ScrollTable>{renderTable(false)}</ScrollTable>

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
            placeholder="Add a new audit procedure..."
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

        {/* Page-level actions: Started / Completed / Reviewed */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t border-slate-200">
          <p className="text-[11px] text-slate-500 max-w-xl">
            Apply to every point: <b>Started</b> marks points not started yet, <b>Completed</b> marks every unfinished point, and{' '}
            <b>Reviewed</b> (reviewers only) marks completed or modified points. Finished or reviewed work is never undone.
          </p>
          <div className="flex flex-wrap gap-2">
            {STATUS_ACTIONS.map(({ status, label, icon: Icon }) => {
              const locked = status === REVIEWED_STATUS && !isReviewer;
              const tone =
                status === DRAFT_STATUS
                  ? 'bg-blue-600 hover:bg-blue-700'
                  : status === 'Completed'
                  ? 'bg-emerald-600 hover:bg-emerald-700'
                  : 'bg-purple-600 hover:bg-purple-700';
              return (
                <button
                  key={status}
                  type="button"
                  disabled={locked || bulkMutation.isPending}
                  title={locked ? 'Only reviewers (Senior and above) can mark Reviewed' : `Mark points ${label}`}
                  onClick={() => bulkMutation.mutate(status)}
                  className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-white text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer ${tone}`}
                >
                  {bulkMutation.isPending && bulkMutation.variables === status ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Icon className="w-4 h-4" />
                  )}
                  {label}
                </button>
              );
            })}
          </div>
        </div>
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
            />
          );
        })()}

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

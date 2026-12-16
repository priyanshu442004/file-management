import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ScrollTable } from '../components/ScrollTable';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import api from '../services/api';
import { useAuth } from '../context/AuthContext';
import { MANAGEMENT_ROLES, REVIEWER_ROLES, REVIEWED_STATUS, hasRole, canEditPredefined, canRemove, compareWorkingItems } from '@shared/types';
import { ContextMenu, ConfirmDialog, MenuState, MenuItem, clipboard, useClipboard } from '../components/ContextMenu';
import { CopyLinkButton } from '../components/CopyLinkButton';
import { ClampText } from '../components/ClampText';
import { ClientLogo } from '../components/ClientLogo';
import { GuidedDocsDialog } from '../components/GuidedDocs';
import { checklistPath } from '../utils/links';
import { procedureTitle, STATUS_STYLE, statusLabel } from '../utils/checklist';
import { readSheetRows, namesFromRows, downloadXlsx } from '../utils/sheet';
import { formatAmount } from '../utils/trialBalance';
import { TrialBalanceImport } from '../components/TrialBalanceImport';
import {
  ArrowLeft,
  Search,
  ChevronDown,
  ChevronRight,
  FileSpreadsheet,
  Table2,
  Download,
  MessageSquareText,
  CheckCircle2,
  AlertCircle,
  ChevronRightCircle,
  ShieldCheck,
  Loader2,
  X,
  Copy,
  Scissors,
  ClipboardPaste,
  Trash2,
  ExternalLink,
  Pencil,
  Eye,
  EyeOff,
  Plus,
  FolderInput,
  MoreHorizontal,
  ArrowUp,
  ArrowDown,
  ListPlus,
  FileDown,
  BookOpenCheck,
  Heading,
  GripVertical,
  Scale,
} from 'lucide-react';

const categoryOf = (wi: any) => wi.display_category || wi.checklist_item?.phase_category || 'Other Procedures';
const refOf = (wi: any) => wi.custom_ref || wi.checklist_item?.item_ref || '';
const titleOf = (wi: any) => wi.custom_title || procedureTitle(wi.checklist_item?.procedure || '');

/** Header checkbox that shows a partial selection as indeterminate. */
const SelectAllBox: React.FC<{ checked: boolean; partial: boolean; onChange: () => void; label: string }> = ({ checked, partial, onChange, label }) => {
  const ref = React.useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = partial;
  }, [partial]);
  return (
    <input ref={ref} type="checkbox" checked={checked} onChange={onChange} aria-label={label} title={label} className="w-4 h-4 accent-blue-600 cursor-pointer align-middle" />
  );
};

const QuerySheetSummary: React.FC<{ subItems: any[] }> = ({ subItems }) => {
  const queries = (subItems || []).filter((s) => s.query_comment && s.query_comment.trim());
  if (queries.length === 0) {
    return <span className="text-[11px] text-slate-400 italic">No queries</span>;
  }
  const latest = [...queries].sort((a, b) => new Date(b.query_at || 0).getTime() - new Date(a.query_at || 0).getTime())[0];
  const text = (v: string) => (new DOMParser().parseFromString(v || '', 'text/html').body.textContent || '').trim();
  return (
    <div className="space-y-1" title={queries.map((q) => `#${q.sno}: ${text(q.query_comment)}`).join('\n')}>
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200 text-[10px] font-bold">
        <MessageSquareText className="w-3 h-3" />
        {queries.length} {queries.length === 1 ? 'Query' : 'Queries'}
      </span>
      <p className="text-[11px] text-slate-600 line-clamp-2 leading-snug">
        <span className="font-semibold text-slate-700">#{latest.sno}:</span> {text(latest.query_comment)}
      </p>
      {latest.query_user?.name && <p className="text-[10px] text-slate-400">— {latest.query_user.name}</p>}
    </div>
  );
};

/** Small form dialog (name / heading pickers). */
const FormDialog: React.FC<{
  title: string;
  submitLabel: string;
  busy?: boolean;
  onClose: () => void;
  onSubmit: () => void;
  children: React.ReactNode;
}> = ({ title, submitLabel, busy, onClose, onSubmit, children }) =>
  createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm" onMouseDown={onClose}>
      <form
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit();
        }}
        className="w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden text-xs"
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 bg-slate-50">
          <h3 className="text-sm font-bold text-slate-900">{title}</h3>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1 rounded text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 space-y-3">{children}</div>
        <div className="flex justify-end gap-2 px-5 py-3 border-t border-slate-200 bg-slate-50">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-slate-300 bg-white font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer">
            Cancel
          </button>
          <button type="submit" disabled={busy} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-white font-semibold hover:bg-blue-700 disabled:opacity-50 cursor-pointer">
            {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />} {submitLabel}
          </button>
        </div>
      </form>
    </div>,
    document.body
  );

const inputCls = 'w-full px-3 py-2 rounded-lg border border-slate-300 bg-white focus:ring-2 focus:ring-blue-500 focus:outline-none';
const NEW_HEADING = '__new__';

/** Heading picker with "New heading..." */
const HeadingPicker: React.FC<{ headings: string[]; value: string; onChange: (v: string) => void; newName: string; onNewName: (v: string) => void }> = ({
  headings,
  value,
  onChange,
  newName,
  onNewName,
}) => (
  <div className="space-y-2">
    <label className="block font-semibold text-slate-700">Heading</label>
    <select value={value} onChange={(e) => onChange(e.target.value)} className={inputCls}>
      {headings.map((h) => (
        <option key={h} value={h}>
          {h}
        </option>
      ))}
      <option value={NEW_HEADING}>+ New heading...</option>
    </select>
    {value === NEW_HEADING && <input autoFocus value={newName} maxLength={160} onChange={(e) => onNewName(e.target.value)} placeholder="Name of the new heading" className={inputCls} />}
  </div>
);

export const EngagementChecklist: React.FC = () => {
  const { engagementId: engIdParam } = useParams();
  const engagementId = Number(engIdParam);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const canAssign = hasRole(user?.role, MANAGEMENT_ROLES);
  const isReviewer = hasRole(user?.role, REVIEWER_ROLES);
  const canArrange = canEditPredefined(user?.role);
  const canDelete = canRemove(user?.role);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [searchTerm, setSearchTerm] = useState('');
  const [showHidden, setShowHidden] = useState(false);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [docsFor, setDocsFor] = useState<{ id: number; name: string } | null>(null);

  // Headings start closed; the ones the user opened stay open when they come back from a checklist
  const openKey = `checklist-open-${engagementId}`;
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(sessionStorage.getItem(openKey) || '[]'));
    } catch {
      return new Set();
    }
  });
  useEffect(() => {
    if (!searchTerm.trim()) sessionStorage.setItem(openKey, JSON.stringify([...expanded]));
  }, [expanded, openKey, searchTerm]);

  // Dialogs
  const [newDialog, setNewDialog] = useState<null | { heading: string; after?: number; names: string; fromFile?: string }>(null);
  const [newHeadingName, setNewHeadingName] = useState('');
  const [renameRow, setRenameRow] = useState<null | { wi: any; title: string; ref: string }>(null);
  const [moveDialog, setMoveDialog] = useState<null | { ids: number[]; heading: string }>(null);
  const [headingDialog, setHeadingDialog] = useState<null | { mode: 'add' | 'rename'; name: string; to: string }>(null);
  const [confirmDelete, setConfirmDelete] = useState<any[] | null>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const importHeading = useRef<string>('');

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);
  const fail = (err: any, fallback = 'Action failed.') => setToast({ type: 'error', message: err?.response?.data?.error || err?.message || fallback });

  const { data: engagement, isError: engError } = useQuery<any>({
    queryKey: ['engagement', engagementId],
    queryFn: async () => (await api.get(`/engagements/${engagementId}`)).data.data,
    enabled: !!engagementId,
  });
  const { data: workingItems, isLoading } = useQuery<any[]>({
    queryKey: ['workingItems', engagementId],
    queryFn: async () => (await api.get(`/working-items/engagement/${engagementId}`)).data.data,
    enabled: !!engagementId,
  });
  const { data: meta } = useQuery<{ headings: { name: string; hidden?: boolean; order?: number }[]; sections: { category: string; checklist_item_id: number; doc_count: number }[] }>({
    queryKey: ['checklistMeta', engagementId],
    queryFn: async () => (await api.get(`/engagements/${engagementId}/checklist-meta`)).data.data,
    enabled: !!engagementId,
  });
  // Imported trial balance: totals linked to each checklist row
  const { data: tbSummary } = useQuery<any>({
    queryKey: ['trialBalance', engagementId],
    queryFn: async () => (await api.get(`/engagements/${engagementId}/trial-balance`)).data.data,
    enabled: !!engagementId,
  });
  const tbByRow = useMemo(() => new Map<number, any>((tbSummary?.rows || []).map((r: any) => [r.working_id, r])), [tbSummary]);
  const [showTbImport, setShowTbImport] = useState(false);
  const [confirmRemoveTb, setConfirmRemoveTb] = useState(false);
  const { data: users } = useQuery<any[]>({
    queryKey: ['allUsersForAssignment'],
    queryFn: async () => (await api.get('/users?all=true')).data.data,
    staleTime: 10 * 60 * 1000,
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['workingItems'] });
    queryClient.invalidateQueries({ queryKey: ['checklistMeta', engagementId] });
    queryClient.invalidateQueries({ queryKey: ['workingItemDetail'] });
    queryClient.invalidateQueries({ queryKey: ['engagements'] });
    queryClient.invalidateQueries({ queryKey: ['engagement'] });
    queryClient.invalidateQueries({ queryKey: ['dashboardMetrics'] });
  };

  const assignMutation = useMutation({
    mutationFn: async (payload: { id: number; performed_by?: number; reviewed_by?: number | null }) => (await api.put(`/working-items/${payload.id}`, payload)).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['workingItems', engagementId] });
      setToast({ type: 'success', message: 'Assignment updated.' });
    },
    onError: (err: any) => fail(err, 'Failed to update.'),
  });

  const bulkMutation = useMutation({
    mutationFn: async ({ ids, status }: { ids: number[]; status: string }) => (await api.put('/working-items/sub-items/status', { working_ids: ids, status })).data,
    onSuccess: (res, { status }) => {
      refresh();
      setSelected(new Set());
      const label = statusLabel(status);
      setToast({
        type: 'success',
        message: res.updated
          ? `${res.updated} of ${res.total} points in ${res.checklists} ${res.checklists === 1 ? 'checklist' : 'checklists'} marked ${label}.`
          : `No points needed to change to ${label}.`,
      });
    },
    onError: (err: any) => fail(err, 'Could not update the status.'),
  });

  const toggleSelected = (id: number) =>
    setSelected((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  const setMany = (ids: number[], on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
      return next;
    });

  // ---------------- Headings (layout order, renamed / hidden / added per engagement) ----------------
  const layout = meta?.headings || [];
  const hiddenHeadings = new Set(layout.filter((h) => h.hidden).map((h) => h.name));
  const categories = useMemo(() => {
    const groups = new Map<string, any[]>();
    const order: string[] = [];
    [...(workingItems || [])].sort(compareWorkingItems).forEach((wi) => {
      const cat = categoryOf(wi);
      if (!groups.has(cat)) {
        groups.set(cat, []);
        order.push(cat);
      }
      groups.get(cat)!.push(wi);
    });
    // Saved order first (it also brings in new empty headings), then headings only rows know about
    const names = [...layout.map((h) => h.name).filter((n) => groups.has(n) || layout.find((h) => h.name === n)), ...order.filter((n) => !layout.some((h) => h.name === n))];
    return Array.from(new Set(names)).map((name) => ({ name, items: groups.get(name) || [], hidden: hiddenHeadings.has(name) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workingItems, meta]);
  const headingNames = categories.map((c) => c.name);
  const hiddenRowCount = (workingItems || []).filter((w) => w.is_hidden).length + categories.filter((c) => c.hidden).length;

  const filtered = useMemo(() => {
    const q = searchTerm.toLowerCase().trim();
    return categories
      .filter((c) => showHidden || !c.hidden)
      .map((c) => ({
        ...c,
        items: c.items.filter(
          (wi) =>
            (showHidden || !wi.is_hidden) &&
            (!q ||
              refOf(wi).toLowerCase().includes(q) ||
              titleOf(wi).toLowerCase().includes(q) ||
              (wi.checklist_item.procedure || '').toLowerCase().includes(q) ||
              (wi.checklist_item.accounting_reference || '').toLowerCase().includes(q) ||
              c.name.toLowerCase().includes(q))
        ),
      }))
      .filter((c) => !q || c.items.length > 0);
  }, [categories, searchTerm, showHidden]);
  const visibleRows = filtered.flatMap((c) => c.items);

  const isOpen = (name: string) => !!searchTerm.trim() || expanded.has(name);
  const toggle = (name: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      next.has(name) ? next.delete(name) : next.add(name);
      return next;
    });

  const headingAction = async (body: Record<string, any>, done: string) => {
    setBusy(true);
    try {
      await api.put(`/engagements/${engagementId}/headings`, body);
      if (body.action === 'rename' && expanded.has(body.name)) {
        setExpanded((prev) => new Set([...prev].map((n) => (n === body.name ? body.to : n))));
      }
      refresh();
      setToast({ type: 'success', message: done });
      return true;
    } catch (err: any) {
      fail(err);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const moveHeading = (name: string, delta: number) => {
    const names = [...headingNames];
    const i = names.indexOf(name);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= names.length) return;
    [names[i], names[j]] = [names[j], names[i]];
    headingAction({ action: 'order', names }, 'Heading moved.');
  };

  // ---------------- Drag and drop: checklist rows (also across headings) and headings ----------------
  type Drop = { kind: 'row'; id: number; pos: 'before' | 'after' } | { kind: 'heading'; name: string; pos: 'before' | 'after' | 'into' };
  const [drag, setDrag] = useState<{ kind: 'row'; id: number } | { kind: 'heading'; name: string } | null>(null);
  const [drop, setDrop] = useState<Drop | null>(null);
  const targetAt = (x: number, y: number, rowMode: boolean): Drop | null => {
    const el = document.elementFromPoint(x, y) as HTMLElement | null;
    const row = rowMode ? (el?.closest('tr[data-wid]') as HTMLElement | null) : null;
    if (row) {
      const r = row.getBoundingClientRect();
      return { kind: 'row', id: Number(row.dataset.wid), pos: y < r.top + r.height / 2 ? 'before' : 'after' };
    }
    const head = el?.closest('[data-heading]') as HTMLElement | null;
    if (head) {
      const r = head.getBoundingClientRect();
      // A row dropped on a heading goes to the end of it; a heading goes before / after it
      return { kind: 'heading', name: head.dataset.heading || '', pos: rowMode ? 'into' : y < r.top + r.height / 2 ? 'before' : 'after' };
    }
    return null;
  };
  const dropRow = async (id: number, d: Drop) => {
    const all = categories.map((c) => ({ name: c.name, ids: c.items.map((w) => w.working_id) }));
    const from = all.find((c) => c.ids.includes(id));
    let target: { name: string; ids: number[] } | undefined;
    let at = 0;
    if (d.kind === 'row') {
      if (d.id === id) return;
      target = all.find((c) => c.ids.includes(d.id));
      if (!target) return;
      const ids = target.ids.filter((x) => x !== id);
      at = ids.indexOf(d.id) + (d.pos === 'after' ? 1 : 0);
      target.ids = ids;
    } else {
      target = all.find((c) => c.name === d.name);
      if (!target) return;
      target.ids = target.ids.filter((x) => x !== id);
      at = target.ids.length;
    }
    const order = [...target.ids.slice(0, at), id, ...target.ids.slice(at)];
    const before = (from?.name === target.name ? categories.find((c) => c.name === target!.name)?.items.map((w) => w.working_id) : null) || [];
    if (before.length === order.length && before.every((x, i) => x === order[i])) return;
    // Show the new order straight away; the server confirms it
    queryClient.setQueryData(['workingItems', engagementId], (old: any[] | undefined) =>
      (old || []).map((w) => {
        const i = order.indexOf(w.working_id);
        return i < 0 ? w : { ...w, sort_index: (i + 1) * 1024, display_category: w.checklist_item?.phase_category === target!.name ? null : target!.name };
      })
    );
    setBusy(true);
    try {
      await api.put(`/engagements/${engagementId}/checklist-order`, { category: target.name, order });
      if (from && from.name !== target.name) setExpanded((prev) => new Set([...prev, target!.name]));
      setToast({ type: 'success', message: from && from.name !== target.name ? `Moved under ${target.name}.` : 'Order saved.' });
    } catch (err) {
      fail(err, 'Could not save the new order.');
    } finally {
      setBusy(false);
      refresh();
    }
  };
  const dropHeading = (name: string, d: Drop) => {
    if (d.kind !== 'heading' || d.name === name || d.pos === 'into') return;
    const names = headingNames.filter((n) => n !== name);
    const at = names.indexOf(d.name) + (d.pos === 'after' ? 1 : 0);
    names.splice(at, 0, name);
    if (names.every((n, i) => n === headingNames[i])) return;
    headingAction({ action: 'order', names }, 'Heading moved.');
  };
  /** Pointer drag (mouse, touch, pen) from a grip handle; the element under the pointer is the drop target. */
  const startDrag = (e: React.PointerEvent, what: { kind: 'row'; id: number } | { kind: 'heading'; name: string }) => {
    if (e.button !== 0 || !canArrange) return;
    e.preventDefault();
    e.stopPropagation();
    setDrag(what);
    setDrop(null);
    let last: Drop | null = null;
    document.body.style.cursor = 'grabbing';
    document.body.style.userSelect = 'none';
    const onMove = (ev: PointerEvent) => {
      last = targetAt(ev.clientX, ev.clientY, what.kind === 'row');
      setDrop(last);
    };
    const finish = (commit: boolean) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      setDrag(null);
      setDrop(null);
      if (commit && last) {
        if (what.kind === 'row') dropRow(what.id, last);
        else dropHeading(what.name, last);
      }
    };
    const onUp = (ev: PointerEvent) => {
      last = targetAt(ev.clientX, ev.clientY, what.kind === 'row') || last;
      finish(true);
    };
    const onCancel = () => finish(false);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  };
  const dropLine = (pos?: 'before' | 'after' | 'into') =>
    pos === 'before' ? 'shadow-[inset_0_3px_0_0_#2563eb]' : pos === 'after' ? 'shadow-[inset_0_-3px_0_0_#2563eb]' : pos === 'into' ? 'ring-2 ring-inset ring-blue-500' : '';

  // ---------------- Clipboard: cut / copy / paste checklists ----------------
  const clip = useClipboard();
  const [menu, setMenu] = useState<MenuState>(null);
  const pasteMutation = useMutation({
    mutationFn: async (p: { after?: number; category: string }) => {
      const ids = clip!.ids?.length ? clip!.ids : [clip!.id];
      const seq = p.after ? [...ids].reverse() : ids;
      let last: any = null;
      for (const id of seq) {
        last = (
          await api.post('/working-items/paste', {
            mode: clip!.mode,
            source_working_id: id,
            target_engagement_id: engagementId,
            after_working_id: p.after || null,
            category: p.category,
          })
        ).data;
      }
      return { last, n: ids.length };
    },
    onSuccess: ({ last, n }) => {
      const moved = clip?.mode === 'cut';
      if (moved) clipboard.set(null);
      setSelected(new Set());
      refresh();
      setToast({ type: 'success', message: moved ? `${n > 1 ? `${n} checklists` : 'Checklist'} moved.` : `${n > 1 ? `${n} checklists` : 'Checklist'} pasted with all sub checklists.` });
      const id = last?.working_id;
      if (id) setTimeout(() => document.getElementById(`row-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 400);
    },
    onError: (err: any) => {
      refresh();
      fail(err, 'Could not paste.');
    },
  });
  const pasteState = (): { disabled: boolean; reason?: string; hint?: string } => {
    if (!clip) return { disabled: true, reason: 'Copy or cut a checklist first' };
    if (clip.kind !== 'checklist') return { disabled: true, reason: 'The clipboard holds a sub checklist point: paste it inside a sub checklist' };
    if (!canArrange) return { disabled: true, reason: 'Only a Partner, Admin or Manager can paste checklists' };
    return { disabled: false, hint: `${clip.mode === 'cut' ? 'Move' : 'Copy'}: ${clip.label}` };
  };
  const labelOf = (wi: any) => `Ref ${refOf(wi)} — ${titleOf(wi)}`.slice(0, 120);
  const putClip = (rows: any[], mode: 'copy' | 'cut') => {
    if (!rows.length) return;
    clipboard.set({ kind: 'checklist', mode, id: rows[0].working_id, ids: rows.map((r) => r.working_id), label: rows.length > 1 ? `${rows.length} checklists` : labelOf(rows[0]), engagementId });
    setToast({
      type: 'success',
      message: mode === 'cut' ? 'Cut — right-click where it should go and choose Paste.' : `${rows.length > 1 ? `${rows.length} checklists` : 'Checklist'} copied with all sub checklists.`,
    });
  };

  // ---------------- Row actions ----------------
  const setHidden = async (rows: any[], hidden: boolean) => {
    setBusy(true);
    try {
      await api.put('/working-items/bulk', { ids: rows.map((r) => r.working_id), is_hidden: hidden });
      setSelected(new Set());
      refresh();
      setToast({ type: 'success', message: `${rows.length} ${rows.length === 1 ? 'checklist' : 'checklists'} ${hidden ? 'hidden' : 'shown again'}.` });
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };
  const deleteRows = async (rows: any[]) => {
    setBusy(true);
    let ok = 0;
    try {
      for (const r of rows) {
        await api.delete(`/working-items/${r.working_id}`);
        ok++;
      }
    } catch (err) {
      fail(err, 'Could not delete.');
    } finally {
      setBusy(false);
      setConfirmDelete(null);
      setSelected(new Set());
      if (clip?.kind === 'checklist' && rows.some((r) => (clip.ids || [clip.id]).includes(r.working_id))) clipboard.set(null);
      refresh();
      if (ok) setToast({ type: 'success', message: `${ok} ${ok === 1 ? 'checklist' : 'checklists'} deleted.` });
    }
  };
  const openRow = (wi: any) => {
    // A statutory row that is a single workbook opens straight in Excel view
    const top = (wi.sub_items || []).filter((s: any) => !s.parent_sub_id && !s.is_hidden);
    if (top.length === 1 && (top[0].item_kind === 'excel' || top[0].item_kind === 'table')) navigate(`${checklistPath(engagementId, wi.working_id)}?open=${top[0].sub_id}`);
    else navigate(checklistPath(engagementId, wi.working_id));
  };
  const rowsFor = (wi: any) => (selected.has(wi.working_id) ? visibleRows.filter((r) => selected.has(r.working_id)) : [wi]);

  const rowMenu = (e: React.MouseEvent, wi: any, cat: string) => {
    e.preventDefault();
    const rows = rowsFor(wi);
    const many = rows.length > 1;
    const ps = pasteState();
    const allHidden = rows.every((r) => r.is_hidden);
    const items: MenuItem[] = [
      ...(!many
        ? ([
            { label: 'Open', icon: ExternalLink, onSelect: () => openRow(wi) },
            {
              label: 'Edit name / ref',
              icon: Pencil,
              disabled: !canArrange,
              disabledReason: 'Only a Partner, Admin or Manager can rename checklists',
              onSelect: () => setRenameRow({ wi, title: titleOf(wi), ref: refOf(wi) }),
            },
            { divider: true },
          ] as MenuItem[])
        : []),
      { label: 'Cut', icon: Scissors, disabled: !canArrange, disabledReason: 'Only a Partner, Admin or Manager can move checklists', onSelect: () => putClip(rows, 'cut') },
      { label: 'Copy', icon: Copy, onSelect: () => putClip(rows, 'copy') },
      {
        label: 'Paste below',
        icon: ClipboardPaste,
        disabled: ps.disabled || (clip?.mode === 'cut' && (clip.ids || [clip.id]).includes(wi.working_id)),
        disabledReason: ps.reason || 'Pick another row to move it to',
        hint: ps.hint,
        onSelect: () => pasteMutation.mutate({ after: wi.working_id, category: cat }),
      },
      { divider: true },
      {
        label: 'Move to heading...',
        icon: FolderInput,
        disabled: !canArrange,
        disabledReason: 'Only a Partner, Admin or Manager can move checklists',
        onSelect: () => setMoveDialog({ ids: rows.map((r) => r.working_id), heading: cat }),
      },
      {
        label: allHidden ? 'Unhide' : 'Hide',
        icon: allHidden ? Eye : EyeOff,
        disabled: !canArrange,
        disabledReason: 'Only a Partner, Admin or Manager can hide checklists',
        onSelect: () => setHidden(rows, !allHidden),
      },
      {
        label: 'New checklist below',
        icon: Plus,
        disabled: !canArrange,
        disabledReason: 'Only a Partner, Admin or Manager can create checklists',
        onSelect: () => setNewDialog({ heading: cat, after: wi.working_id, names: '' }),
      },
      { divider: true },
      {
        label: many ? `Delete ${rows.length} checklists` : 'Delete',
        icon: Trash2,
        danger: true,
        disabled: !canDelete,
        disabledReason: 'Only a Partner or Admin can delete checklists',
        onSelect: () => setConfirmDelete(rows),
      },
    ];
    setMenu({ x: e.clientX, y: e.clientY, title: many ? `${rows.length} selected` : labelOf(wi), items });
  };

  const headingMenuItems = (cat: { name: string; items: any[]; hidden: boolean }): MenuItem[] => {
    const ps = pasteState();
    const i = headingNames.indexOf(cat.name);
    return [
      { label: 'New checklist here', icon: Plus, disabled: !canArrange, disabledReason: 'Only a Partner, Admin or Manager can create checklists', onSelect: () => setNewDialog({ heading: cat.name, names: '' }) },
      {
        label: 'Import checklists from Excel',
        icon: ListPlus,
        disabled: !canArrange,
        disabledReason: 'Only a Partner, Admin or Manager can create checklists',
        onSelect: () => {
          importHeading.current = cat.name;
          importRef.current?.click();
        },
      },
      { label: 'Paste at end', icon: ClipboardPaste, disabled: ps.disabled, disabledReason: ps.reason, hint: ps.hint, onSelect: () => pasteMutation.mutate({ category: cat.name }) },
      { divider: true },
      { label: 'Rename heading', icon: Pencil, disabled: !canArrange, disabledReason: 'Only a Partner, Admin or Manager can rename headings', onSelect: () => setHeadingDialog({ mode: 'rename', name: cat.name, to: cat.name }) },
      {
        label: cat.hidden ? 'Show heading' : 'Hide heading',
        icon: cat.hidden ? Eye : EyeOff,
        disabled: !canArrange,
        disabledReason: 'Only a Partner, Admin or Manager can hide headings',
        onSelect: () => headingAction({ action: cat.hidden ? 'show' : 'hide', name: cat.name }, cat.hidden ? 'Heading shown.' : 'Heading hidden. Tick "Show hidden" to see it again.'),
      },
      { label: 'Move up', icon: ArrowUp, disabled: !canArrange || i <= 0, onSelect: () => moveHeading(cat.name, -1) },
      { label: 'Move down', icon: ArrowDown, disabled: !canArrange || i >= headingNames.length - 1, onSelect: () => moveHeading(cat.name, 1) },
      { divider: true },
      {
        label: 'Remove heading',
        icon: Trash2,
        danger: true,
        disabled: !canArrange || cat.items.length > 0,
        disabledReason: cat.items.length ? 'Only an empty heading can be removed (or hide it)' : 'Only a Partner, Admin or Manager can remove headings',
        onSelect: () => headingAction({ action: 'remove', name: cat.name }, 'Heading removed.'),
      },
    ];
  };
  const headingMenu = (e: React.MouseEvent, cat: any) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu({ x: e.clientX, y: e.clientY, title: cat.name, items: headingMenuItems(cat) });
  };

  // ---------------- Create / import / export ----------------
  const createChecklists = async (titles: string[], heading: string, after?: number) => {
    setBusy(true);
    try {
      const res = (await api.post(`/engagements/${engagementId}/checklists`, { titles, category: heading, after_working_id: after || null })).data;
      setExpanded((prev) => new Set([...prev, heading]));
      refresh();
      const n = res?.created ?? titles.length;
      setToast({ type: 'success', message: `${n} ${n === 1 ? 'checklist' : 'checklists'} created under ${heading}.` });
      return true;
    } catch (err) {
      fail(err, 'Could not create the checklist.');
      return false;
    } finally {
      setBusy(false);
    }
  };
  const importFile = async (f: File) => {
    try {
      const names = namesFromRows(await readSheetRows(f));
      if (!names.length) {
        setToast({ type: 'error', message: 'No names found in the first column of that file.' });
        return;
      }
      setNewDialog({ heading: importHeading.current || headingNames[0] || 'Checklist', names: names.join('\n'), fromFile: f.name });
    } catch (err) {
      fail(err, 'Could not read that file.');
    }
  };
  const exportList = async () => {
    const name = (id?: number | null) => (users || []).find((u) => u.user_id === id)?.name || '';
    const rows: (string | number)[][] = [['Heading', 'Ref', 'Checklist', 'Status', 'Performed By', 'Reviewed By', 'Sub checklists', 'Hidden']];
    categories.forEach((c) =>
      c.items.forEach((wi) =>
        rows.push([
          c.name,
          refOf(wi),
          titleOf(wi),
          statusLabel(wi.status || 'Not Started'),
          wi.performer?.name || name(wi.performed_by),
          wi.reviewer?.name || name(wi.reviewed_by),
          (wi.sub_items || []).filter((s: any) => !s.parent_sub_id).length,
          wi.is_hidden || c.hidden ? 'Yes' : '',
        ])
      )
    );
    await downloadXlsx(rows, `${engagement?.client?.client_name || 'Client'} - ${engagement?.audit_type?.audit_name || 'Checklist'}`, {
      sheetName: 'Checklist',
      widths: [34, 10, 70, 18, 22, 22, 14, 8],
    });
  };

  const totalQueries = (workingItems || []).reduce((n, wi) => n + (wi.sub_items || []).filter((s: any) => s.query_comment && s.query_comment.trim()).length, 0);
  const sectionOf = (name: string) => (meta?.sections || []).find((s) => s.category === name);
  const selectedRows = visibleRows.filter((r) => selected.has(r.working_id));

  if (engError) {
    return (
      <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-xs text-slate-500 space-y-3">
        <p>This engagement could not be found.</p>
        <Link to="/engagements" className="text-blue-700 font-semibold hover:underline">
          ← Back to Audit Engagements
        </Link>
      </div>
    );
  }

  const btn = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer';

  return (
    <div className="space-y-5">
      {toast &&
        createPortal(
          <div
            role="status"
            className={`fixed top-4 right-4 z-[150] flex items-center space-x-2 px-4 py-2.5 rounded-xl shadow-lg border text-xs font-semibold ${
              toast.type === 'success' ? 'bg-emerald-50 text-emerald-800 border-emerald-300' : 'bg-red-50 text-red-800 border-red-300'
            }`}
          >
            {toast.type === 'success' ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
            <span>{toast.message}</span>
          </div>,
          document.body
        )}

      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-2 border-b border-slate-200">
        <div className="space-y-1 min-w-0">
          <Link to="/engagements" className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-blue-700">
            <ArrowLeft className="w-3.5 h-3.5" /> Audit Engagements
          </Link>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
            {engagement?.client ? <ClientLogo client={engagement.client} size="md" /> : <FileSpreadsheet className="w-6 h-6 text-blue-700 shrink-0" />}
            <span className="truncate">{engagement?.client?.client_name || 'Audit Checklist'}</span>
          </h1>
          {engagement && (
            <p className="text-xs text-slate-600">
              <strong>{engagement.audit_type?.audit_name} Checklist</strong>
              {engagement.period_from || engagement.period_to
                ? ` • Period ${engagement.period_from ? new Date(engagement.period_from).toLocaleDateString('en-IN') : '…'} – ${
                    engagement.period_to ? new Date(engagement.period_to).toLocaleDateString('en-IN') : '…'
                  }`
                : ''}{' '}
              • Work window {new Date(engagement.start_date).toLocaleDateString('en-IN')} → {new Date(engagement.end_date).toLocaleDateString('en-IN')}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 text-xs font-semibold">
            <MessageSquareText className="w-3.5 h-3.5" /> {totalQueries} open queries
          </span>
          {/limited review/i.test(engagement?.audit_type?.audit_name || '') && (
            <a
              href="/Book1.xlsx"
              download="Limited_Review_Audit_Checklist_Book1.xlsx"
              className="inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200 transition"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Book1.xlsx</span>
            </a>
          )}
        </div>
      </div>

      {/* Toolbar */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 bg-white p-3 rounded-xl border border-slate-200 shadow-xs">
        <div className="relative w-full xl:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search checklist, ref (e.g. 4.1), standard..."
            className="w-full pl-9 pr-4 py-1.5 text-xs rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canArrange && (
            <>
              <button type="button" onClick={() => setNewDialog({ heading: headingNames[0] || '', names: '' })} className={`${btn} border-blue-600 bg-blue-600 text-white hover:bg-blue-700`}>
                <Plus className="w-3.5 h-3.5" /> New checklist
              </button>
              <button type="button" onClick={() => setHeadingDialog({ mode: 'add', name: '', to: '' })} className={`${btn} border-slate-300 bg-white text-slate-700 hover:bg-slate-50`}>
                <Heading className="w-3.5 h-3.5" /> New heading
              </button>
              <button
                type="button"
                onClick={() => {
                  importHeading.current = '';
                  importRef.current?.click();
                }}
                title="Excel / CSV with the checklist names in the first column"
                className={`${btn} border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100`}
              >
                <ListPlus className="w-3.5 h-3.5" /> Import from Excel
              </button>
            </>
          )}
          <button type="button" onClick={exportList} className={`${btn} border-slate-300 bg-white text-slate-700 hover:bg-slate-50`}>
            <FileDown className="w-3.5 h-3.5" /> Export
          </button>
          <button
            type="button"
            onClick={() => setShowTbImport(true)}
            title="Excel / CSV trial balance: each group is linked to its checklist and shown on the lead schedule"
            className={`${btn} border-indigo-300 bg-indigo-50 text-indigo-800 hover:bg-indigo-100`}
          >
            <Scale className="w-3.5 h-3.5" /> {tbSummary ? 'Replace Trial Balance' : 'Import Trial Balance'}
          </button>
          {tbSummary && (
            <span
              className="inline-flex items-center gap-1.5 pl-2 pr-1 py-1 rounded-lg bg-indigo-50/60 border border-indigo-100 text-[11px] text-indigo-800"
              title={`Imported ${new Date(tbSummary.imported_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}${tbSummary.imported_by_name ? ` by ${tbSummary.imported_by_name}` : ''}`}
            >
              <span className="font-semibold truncate max-w-[180px]">{tbSummary.file_name}</span>
              <span className="text-indigo-500">
                · {tbSummary.lines} lines{tbSummary.unlinked ? ` · ${tbSummary.unlinked} not linked` : ''}
              </span>
              {canArrange && (
                <button
                  type="button"
                  onClick={() => setConfirmRemoveTb(true)}
                  aria-label="Remove the trial balance"
                  title="Remove the trial balance"
                  className="p-0.5 rounded text-indigo-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </span>
          )}
          {canArrange && hiddenRowCount > 0 && (
            <label className="inline-flex items-center gap-1.5 px-2 text-[11px] font-semibold text-slate-600 cursor-pointer select-none">
              <input type="checkbox" checked={showHidden} onChange={(e) => setShowHidden(e.target.checked)} className="accent-blue-600" /> Show hidden ({hiddenRowCount})
            </label>
          )}
          <span className="w-px h-5 bg-slate-200" />
          <button type="button" onClick={() => setExpanded(new Set(filtered.map((c) => c.name)))} className={`${btn} border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100`}>
            Expand all
          </button>
          <button type="button" onClick={() => setExpanded(new Set())} className={`${btn} border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100`}>
            Collapse all
          </button>
        </div>
        <input
          ref={importRef}
          type="file"
          accept=".xlsx,.csv,.tsv,.txt"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) importFile(f);
          }}
        />
      </div>

      {/* Actions for the ticked checklists */}
      <div className="sticky -top-6 lg:-top-8 z-30 flex flex-wrap items-center gap-2 bg-white px-4 py-2.5 rounded-xl border border-slate-200 shadow-sm text-xs">
        {selected.size > 0 ? (
          <>
            <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-blue-600 text-white font-bold">{selected.size}</span>
            <span className="font-semibold text-slate-800 mr-1">selected</span>
            <button
              type="button"
              disabled={bulkMutation.isPending}
              onClick={() => bulkMutation.mutate({ ids: [...selected], status: 'Completed' })}
              className={`${btn} border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-700`}
            >
              <CheckCircle2 className="w-3.5 h-3.5" /> Completed
            </button>
            <button
              type="button"
              disabled={!isReviewer || bulkMutation.isPending}
              title={!isReviewer ? 'Only reviewers (Senior and above) can mark Reviewed' : undefined}
              onClick={() => bulkMutation.mutate({ ids: [...selected], status: REVIEWED_STATUS })}
              className={`${btn} border-purple-600 bg-purple-600 text-white hover:bg-purple-700`}
            >
              <ShieldCheck className="w-3.5 h-3.5" /> Reviewed
            </button>
            <span className="w-px h-5 bg-slate-200 mx-0.5" />
            <button
              type="button"
              disabled={!canArrange || selectedRows.length !== 1}
              title={selectedRows.length !== 1 ? 'Select one checklist to edit' : undefined}
              onClick={() => selectedRows[0] && setRenameRow({ wi: selectedRows[0], title: titleOf(selectedRows[0]), ref: refOf(selectedRows[0]) })}
              className={`${btn} border-slate-300 bg-white text-slate-700 hover:bg-slate-50`}
            >
              <Pencil className="w-3.5 h-3.5" /> Edit
            </button>
            <button type="button" disabled={!canArrange} onClick={() => putClip(selectedRows, 'cut')} className={`${btn} border-slate-300 bg-white text-slate-700 hover:bg-slate-50`}>
              <Scissors className="w-3.5 h-3.5" /> Cut
            </button>
            <button type="button" onClick={() => putClip(selectedRows, 'copy')} className={`${btn} border-slate-300 bg-white text-slate-700 hover:bg-slate-50`}>
              <Copy className="w-3.5 h-3.5" /> Copy
            </button>
            <button
              type="button"
              disabled={pasteState().disabled || !selectedRows.length}
              title={pasteState().reason || pasteState().hint}
              onClick={() => {
                const last = selectedRows[selectedRows.length - 1];
                pasteMutation.mutate({ after: last.working_id, category: categoryOf(last) });
              }}
              className={`${btn} border-slate-300 bg-white text-slate-700 hover:bg-slate-50`}
            >
              <ClipboardPaste className="w-3.5 h-3.5" /> Paste below
            </button>
            <button
              type="button"
              disabled={!canArrange}
              onClick={() => setMoveDialog({ ids: selectedRows.map((r) => r.working_id), heading: categoryOf(selectedRows[0]) })}
              className={`${btn} border-slate-300 bg-white text-slate-700 hover:bg-slate-50`}
            >
              <FolderInput className="w-3.5 h-3.5" /> Move
            </button>
            <button
              type="button"
              disabled={!canArrange || busy}
              onClick={() => setHidden(selectedRows, !selectedRows.every((r) => r.is_hidden))}
              className={`${btn} border-slate-300 bg-white text-slate-700 hover:bg-slate-50`}
            >
              {selectedRows.every((r) => r.is_hidden) ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
              {selectedRows.every((r) => r.is_hidden) ? 'Unhide' : 'Hide'}
            </button>
            <button type="button" disabled={!canDelete || busy} onClick={() => setConfirmDelete(selectedRows)} className={`${btn} border-red-300 bg-white text-red-700 hover:bg-red-50`}>
              <Trash2 className="w-3.5 h-3.5" /> Delete
            </button>
            {(busy || bulkMutation.isPending || pasteMutation.isPending) && <Loader2 className="w-4 h-4 animate-spin text-blue-700" />}
            <button type="button" onClick={() => setSelected(new Set())} className="ml-auto inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-slate-800 cursor-pointer">
              <X className="w-3 h-3" /> Clear
            </button>
          </>
        ) : (
          <span className="text-slate-500">
            Tick checklists for actions (Completed, Reviewed, edit, cut, copy, paste, move, hide, delete) · click a row to open it · drag the grip handle to reorder · right-click for more
          </span>
        )}
      </div>

      {/* Headings */}
      <div className="space-y-3">
        {isLoading ? (
          <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-slate-500 text-xs">Loading checklist...</div>
        ) : filtered.length === 0 ? (
          <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-slate-500 text-xs">
            {searchTerm ? 'No checklist rows match your search.' : 'No checklists yet. Use “New checklist” or “Import from Excel”.'}
          </div>
        ) : (
          filtered.map((cat) => {
            const open = isOpen(cat.name);
            const section = sectionOf(cat.name);
            const ids = cat.items.map((wi) => wi.working_id);
            const all = ids.length > 0 && ids.every((id) => selected.has(id));
            const some = ids.some((id) => selected.has(id));
            return (
              <div key={cat.name} className={`bg-white rounded-xl border shadow-xs overflow-clip ${cat.hidden ? 'border-dashed border-slate-300 opacity-70' : 'border-slate-200'}`}>
                <div
                  data-heading={cat.name}
                  onClick={() => toggle(cat.name)}
                  onContextMenu={(e) => headingMenu(e, cat)}
                  className={`flex items-center justify-between gap-3 px-4 py-3 cursor-pointer hover:bg-slate-50/80 select-none bg-slate-50/40 ${
                    drop?.kind === 'heading' && drop.name === cat.name && !(drag?.kind === 'heading' && drag.name === cat.name) ? dropLine(drop.pos) : ''
                  } ${drag?.kind === 'heading' && drag.name === cat.name ? 'opacity-40' : ''}`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {canArrange && (
                      <button
                        type="button"
                        title="Drag to move this heading (or use the arrow keys)"
                        aria-label={`Move heading ${cat.name}`}
                        style={{ touchAction: 'none' }}
                        onClick={(e) => e.stopPropagation()}
                        onPointerDown={(e) => startDrag(e, { kind: 'heading', name: cat.name })}
                        onKeyDown={(e) => {
                          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                            e.preventDefault();
                            e.stopPropagation();
                            moveHeading(cat.name, e.key === 'ArrowUp' ? -1 : 1);
                          }
                        }}
                        className="-ml-2 p-1 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 cursor-grab active:cursor-grabbing focus:outline-none focus:ring-2 focus:ring-blue-500"
                      >
                        <GripVertical className="w-4 h-4" />
                      </button>
                    )}
                    <span onClick={(e) => e.stopPropagation()} className="flex items-center">
                      <SelectAllBox checked={all} partial={some && !all} onChange={() => setMany(ids, !all)} label={`Select all checklists in ${cat.name}`} />
                    </span>
                    <div className={`flex items-center justify-center w-7 h-7 rounded-lg shrink-0 ${open ? 'bg-blue-600 text-white' : 'bg-slate-200/70 text-slate-600'}`}>
                      {open ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                    </div>
                    <div className="min-w-0">
                      <h2 className="text-sm font-bold text-slate-900 truncate" title={cat.name}>
                        {cat.name}
                        {cat.hidden && <span className="ml-2 text-[10px] font-semibold text-slate-500">(hidden)</span>}
                      </h2>
                      <p className="text-[11px] text-slate-500">
                        {cat.items.length} {cat.items.length === 1 ? 'checklist' : 'checklists'}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                    {section && section.doc_count > 0 && (
                      <button
                        type="button"
                        onClick={() => setDocsFor({ id: section.checklist_item_id, name: cat.name })}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold cursor-pointer"
                      >
                        <BookOpenCheck className="w-3.5 h-3.5" /> Guided Audit Procedures ({section.doc_count})
                      </button>
                    )}
                    {canArrange && (
                      <button
                        type="button"
                        title="New checklist under this heading"
                        onClick={() => setNewDialog({ heading: cat.name, names: '' })}
                        className="p-1.5 rounded-lg text-slate-500 hover:text-blue-700 hover:bg-blue-50 cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    )}
                    <button type="button" title="Heading options" onClick={(e) => headingMenu(e, cat)} className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 cursor-pointer">
                      <MoreHorizontal className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {open &&
                  (cat.items.length === 0 ? (
                    <div className="border-t border-slate-200 p-5 text-center text-xs text-slate-500">
                      No checklists under this heading yet.
                      {canArrange && (
                        <button type="button" onClick={() => setNewDialog({ heading: cat.name, names: '' })} className="ml-1 font-semibold text-blue-700 hover:underline cursor-pointer">
                          Create one
                        </button>
                      )}
                    </div>
                  ) : (
                    <ScrollTable className="border-t border-slate-200">
                      <table className="w-full text-xs text-left border-collapse min-w-[1180px]">
                        <thead className="bg-slate-100">
                          <tr className="bg-slate-100 text-slate-700 border-b border-slate-200 font-semibold uppercase tracking-wider text-[10px] whitespace-nowrap">
                            {canArrange && <th className="py-2.5 pl-2 w-7" aria-label="Drag to reorder" />}
                            <th className={`py-2.5 ${canArrange ? 'pl-1' : 'pl-4'} pr-1 w-10`}>
                              <SelectAllBox checked={all} partial={some && !all} onChange={() => setMany(ids, !all)} label={`Select all checklists in ${cat.name}`} />
                            </th>
                            <th className="py-2.5 px-3 w-24 text-center">Item Ref</th>
                            <th className="py-2.5 px-4 min-w-[320px]">Specific Audit Procedure</th>
                            <th className="py-2.5 px-3 w-32">Standard</th>
                            <th className="py-2.5 px-3 w-36">Status</th>
                            <th className="py-2.5 px-3 w-44">Performed By</th>
                            <th className="py-2.5 px-3 w-44">Reviewed By</th>
                            <th className="py-2.5 px-3 min-w-[220px]">Query Sheet</th>
                            <th className="py-2.5 px-3 w-28 text-center">Copy Link</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {cat.items.map((wi, idx) => {
                            const tops = (wi.sub_items || []).filter((x: any) => !x.parent_sub_id && !x.is_hidden);
                            const single = tops.length === 1 && (tops[0].item_kind === 'excel' || tops[0].item_kind === 'table');
                            const path = checklistPath(engagementId, wi.working_id);
                            const st = STATUS_STYLE[wi.status] || STATUS_STYLE['Not Started'];
                            return (
                              <tr
                                key={wi.working_id}
                                id={`row-${wi.working_id}`}
                                data-wid={wi.working_id}
                                onClick={() => openRow(wi)}
                                onContextMenu={(e) => rowMenu(e, wi, cat.name)}
                                className={`cursor-pointer hover:bg-blue-50/60 transition ${selected.has(wi.working_id) ? 'bg-blue-50' : idx % 2 ? 'bg-slate-50/30' : 'bg-white'} ${
                                  wi.is_hidden ? 'opacity-60' : ''
                                } ${
                                  clip?.kind === 'checklist' && clip.mode === 'cut' && (clip.ids || [clip.id]).includes(wi.working_id)
                                    ? 'opacity-50 outline outline-2 outline-dashed outline-blue-400 -outline-offset-2'
                                    : ''
                                } ${drag?.kind === 'row' && drag.id === wi.working_id ? 'opacity-40' : ''} ${
                                  drop?.kind === 'row' && drop.id === wi.working_id && drag?.kind === 'row' && drag.id !== wi.working_id ? dropLine(drop.pos) : ''
                                }`}
                                title={single ? (tops[0].item_kind === 'table' ? 'Open as a table' : 'Open in Excel view') : 'Open Sub Checklist'}
                              >
                                {canArrange && (
                                  <td className="py-3 pl-2 align-top" onClick={(e) => e.stopPropagation()}>
                                    <button
                                      type="button"
                                      title="Drag to reorder or move under another heading (or use the arrow keys)"
                                      aria-label={`Move checklist ${refOf(wi)}`}
                                      style={{ touchAction: 'none' }}
                                      onPointerDown={(e) => startDrag(e, { kind: 'row', id: wi.working_id })}
                                      onKeyDown={(e) => {
                                        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
                                        e.preventDefault();
                                        const j = idx + (e.key === 'ArrowUp' ? -1 : 1);
                                        const other = cat.items[j];
                                        if (other) dropRow(wi.working_id, { kind: 'row', id: other.working_id, pos: e.key === 'ArrowUp' ? 'before' : 'after' });
                                      }}
                                      className="p-1 rounded select-none text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-grab active:cursor-grabbing focus:outline-none focus:ring-2 focus:ring-blue-500"
                                    >
                                      <GripVertical className="w-4 h-4" />
                                    </button>
                                  </td>
                                )}
                                <td className={`py-3 ${canArrange ? 'pl-1' : 'pl-4'} pr-1 align-top`} onClick={(e) => e.stopPropagation()}>
                                  <input
                                    type="checkbox"
                                    checked={selected.has(wi.working_id)}
                                    onChange={() => toggleSelected(wi.working_id)}
                                    aria-label={`Select checklist ${refOf(wi)}`}
                                    className="w-4 h-4 mt-0.5 accent-blue-600 cursor-pointer"
                                  />
                                </td>
                                <td className="py-3 px-3 text-center align-top">
                                  <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-slate-100 border border-slate-300 text-slate-800 whitespace-nowrap">{refOf(wi)}</span>
                                </td>
                                <td className="py-3 px-4 align-top">
                                  <ClampText lines={3} className="text-slate-900 leading-relaxed font-medium">
                                    {titleOf(wi)}
                                  </ClampText>
                                  <span className="inline-flex items-center gap-1 mt-1.5 text-[10px] font-semibold text-blue-700">
                                    {single && tops[0].item_kind === 'table' ? (
                                      <>
                                        <Table2 className="w-3 h-3 text-teal-700" /> <span className="text-teal-700">Table — opens as a table</span>
                                      </>
                                    ) : single ? (
                                      <>
                                        <FileSpreadsheet className="w-3 h-3 text-emerald-700" /> <span className="text-emerald-700">Excel workbook — opens in Excel view</span>
                                      </>
                                    ) : (
                                      <>
                                        <ChevronRightCircle className="w-3 h-3" />
                                        {tops.length > 0 ? `${tops.length} sub checklist${tops.length === 1 ? '' : 's'}` : 'Open sub checklist'}
                                      </>
                                    )}
                                    {wi.is_hidden && (
                                      <span className="ml-2 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-200 text-slate-700">
                                        <EyeOff className="w-3 h-3" /> Hidden
                                      </span>
                                    )}
                                  </span>
                                  {tbByRow.get(wi.working_id) && (
                                    <span
                                      className="ml-0 mt-1 flex w-fit items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[10px] font-semibold"
                                      title={`${tbByRow.get(wi.working_id).lines} trial balance lines · ${tbSummary.prev_label}: ${formatAmount(tbByRow.get(wi.working_id).prev)}`}
                                    >
                                      <Scale className="w-3 h-3" /> TB {tbSummary.cur_label}: {formatAmount(tbByRow.get(wi.working_id).cur)}
                                    </span>
                                  )}
                                </td>
                                <td className="py-3 px-3 align-top">
                                  {wi.checklist_item.accounting_reference ? (
                                    <span className="inline-block px-2 py-0.5 rounded bg-purple-50 text-purple-700 border border-purple-200 text-[10px] font-semibold">
                                      {wi.checklist_item.accounting_reference}
                                    </span>
                                  ) : (
                                    <span className="text-slate-400">-</span>
                                  )}
                                </td>
                                <td className="py-3 px-3 align-top">
                                  <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[10px] font-semibold whitespace-nowrap ${st.pill}`}>
                                    <span className={`w-2 h-2 rounded-full ${st.dot}`} />
                                    {statusLabel(wi.status || 'Not Started')}
                                  </span>
                                </td>
                                <td className="py-3 px-3 align-top" onClick={(e) => e.stopPropagation()}>
                                  {canAssign ? (
                                    <select
                                      value={wi.performed_by || ''}
                                      onChange={(e) => e.target.value && assignMutation.mutate({ id: wi.working_id, performed_by: Number(e.target.value) })}
                                      className="w-full text-xs py-1.5 px-2 bg-slate-50 hover:bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:outline-none cursor-pointer"
                                    >
                                      <option value="" disabled>
                                        Select
                                      </option>
                                      {users?.map((u) => (
                                        <option key={u.user_id} value={u.user_id}>
                                          {u.name} ({u.role})
                                        </option>
                                      ))}
                                    </select>
                                  ) : (
                                    <span className="text-slate-700">{wi.performer?.name || '-'}</span>
                                  )}
                                </td>
                                <td className="py-3 px-3 align-top" onClick={(e) => e.stopPropagation()}>
                                  {canAssign ? (
                                    <select
                                      value={wi.reviewed_by || ''}
                                      onChange={(e) => assignMutation.mutate({ id: wi.working_id, reviewed_by: e.target.value ? Number(e.target.value) : null })}
                                      className="w-full text-xs py-1.5 px-2 bg-slate-50 hover:bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:outline-none cursor-pointer"
                                    >
                                      <option value="">Unassigned</option>
                                      {users?.map((u) => (
                                        <option key={u.user_id} value={u.user_id}>
                                          {u.name} ({u.role})
                                        </option>
                                      ))}
                                    </select>
                                  ) : (
                                    <span className="text-slate-700">{wi.reviewer?.name || 'Unassigned'}</span>
                                  )}
                                </td>
                                <td className="py-3 px-3 align-top">
                                  <QuerySheetSummary subItems={wi.sub_items} />
                                </td>
                                <td className="py-3 px-3 align-top text-center" onClick={(e) => e.stopPropagation()}>
                                  <CopyLinkButton path={path} />
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </ScrollTable>
                  ))}
              </div>
            );
          })
        )}
      </div>

      <ContextMenu menu={menu} onClose={() => setMenu(null)} busy={pasteMutation.isPending || busy} />
      <ConfirmDialog
        open={!!confirmDelete}
        title={confirmDelete && confirmDelete.length > 1 ? `Delete ${confirmDelete.length} checklists?` : 'Delete this checklist?'}
        message={
          confirmDelete && (
            <>
              <strong>{confirmDelete.length > 1 ? `${confirmDelete.length} checklists` : labelOf(confirmDelete[0])}</strong> and all of {confirmDelete.length > 1 ? 'their' : 'its'} sub
              checklists, attachments and saved workbooks will be deleted from this engagement. This cannot be undone.
            </>
          )
        }
        confirmLabel="Delete"
        danger
        busy={busy}
        onCancel={() => setConfirmDelete(null)}
        onConfirm={() => confirmDelete && deleteRows(confirmDelete)}
      />

      {newDialog && (
        <FormDialog
          title={newDialog.fromFile ? `Import checklists from ${newDialog.fromFile}` : 'New checklist'}
          submitLabel={(() => {
            const n = newDialog.names.split('\n').filter((x) => x.trim()).length;
            return n > 1 ? `Create ${n} checklists` : 'Create checklist';
          })()}
          busy={busy}
          onClose={() => setNewDialog(null)}
          onSubmit={async () => {
            const titles = newDialog.names.split('\n').map((x) => x.trim()).filter(Boolean);
            const heading = newDialog.heading === NEW_HEADING ? newHeadingName.replace(/\s+/g, ' ').trim() : newDialog.heading;
            if (!titles.length) return setToast({ type: 'error', message: 'Type the name of the checklist.' });
            if (!heading) return setToast({ type: 'error', message: 'Choose or type a heading.' });
            if (await createChecklists(titles, heading, newDialog.heading === NEW_HEADING ? undefined : newDialog.after)) {
              setNewDialog(null);
              setNewHeadingName('');
            }
          }}
        >
          <HeadingPicker
            headings={headingNames.length ? headingNames : ['Checklist']}
            value={newDialog.heading || headingNames[0] || NEW_HEADING}
            onChange={(v) => setNewDialog({ ...newDialog, heading: v, after: undefined })}
            newName={newHeadingName}
            onNewName={setNewHeadingName}
          />
          <div className="space-y-1">
            <label className="block font-semibold text-slate-700">{newDialog.fromFile ? 'Checklists to create (one per line)' : 'Checklist name'}</label>
            <textarea
              autoFocus={!newDialog.fromFile}
              rows={newDialog.fromFile ? 10 : 3}
              value={newDialog.names}
              onChange={(e) => setNewDialog({ ...newDialog, names: e.target.value })}
              placeholder="e.g. Revenue from Operations (one name per line to create several)"
              className={inputCls}
            />
            <p className="text-[10px] text-slate-500">Each line becomes a checklist with its own sub checklist. The table headings stay the same.</p>
          </div>
        </FormDialog>
      )}

      {renameRow && (
        <FormDialog
          title="Edit checklist"
          submitLabel="Save"
          busy={busy}
          onClose={() => setRenameRow(null)}
          onSubmit={async () => {
            const title = renameRow.title.replace(/\s+/g, ' ').trim();
            if (!title) return setToast({ type: 'error', message: 'The name cannot be empty.' });
            setBusy(true);
            try {
              await api.put(`/working-items/${renameRow.wi.working_id}`, { custom_title: title, custom_ref: renameRow.ref.trim() });
              setRenameRow(null);
              refresh();
              setToast({ type: 'success', message: 'Checklist updated.' });
            } catch (err) {
              fail(err);
            } finally {
              setBusy(false);
            }
          }}
        >
          <div className="grid grid-cols-[7rem_1fr] gap-3">
            <div className="space-y-1">
              <label className="block font-semibold text-slate-700">Ref</label>
              <input value={renameRow.ref} maxLength={20} onChange={(e) => setRenameRow({ ...renameRow, ref: e.target.value })} className={inputCls} />
            </div>
            <div className="space-y-1">
              <label className="block font-semibold text-slate-700">Name</label>
              <textarea autoFocus rows={3} value={renameRow.title} onChange={(e) => setRenameRow({ ...renameRow, title: e.target.value })} className={inputCls} />
            </div>
          </div>
        </FormDialog>
      )}

      {moveDialog && (
        <FormDialog
          title={`Move ${moveDialog.ids.length} ${moveDialog.ids.length === 1 ? 'checklist' : 'checklists'}`}
          submitLabel="Move"
          busy={busy}
          onClose={() => setMoveDialog(null)}
          onSubmit={async () => {
            const heading = moveDialog.heading === NEW_HEADING ? newHeadingName.replace(/\s+/g, ' ').trim() : moveDialog.heading;
            if (!heading) return;
            setBusy(true);
            try {
              await api.put('/working-items/bulk', { ids: moveDialog.ids, category: heading });
              setMoveDialog(null);
              setNewHeadingName('');
              setSelected(new Set());
              setExpanded((prev) => new Set([...prev, heading]));
              refresh();
              setToast({ type: 'success', message: `Moved to ${heading}.` });
            } catch (err) {
              fail(err);
            } finally {
              setBusy(false);
            }
          }}
        >
          <HeadingPicker headings={headingNames} value={moveDialog.heading} onChange={(v) => setMoveDialog({ ...moveDialog, heading: v })} newName={newHeadingName} onNewName={setNewHeadingName} />
        </FormDialog>
      )}

      {headingDialog && (
        <FormDialog
          title={headingDialog.mode === 'add' ? 'New heading' : 'Rename heading'}
          submitLabel={headingDialog.mode === 'add' ? 'Add heading' : 'Rename'}
          busy={busy}
          onClose={() => setHeadingDialog(null)}
          onSubmit={async () => {
            const v = headingDialog.to.replace(/\s+/g, ' ').trim();
            if (!v) return;
            const ok =
              headingDialog.mode === 'add'
                ? await headingAction({ action: 'add', name: v }, `Heading "${v}" added.`)
                : await headingAction({ action: 'rename', name: headingDialog.name, to: v }, 'Heading renamed.');
            if (ok) {
              if (headingDialog.mode === 'add') setExpanded((prev) => new Set([...prev, v]));
              setHeadingDialog(null);
            }
          }}
        >
          <div className="space-y-1">
            <label className="block font-semibold text-slate-700">Heading name</label>
            <input autoFocus value={headingDialog.to} maxLength={160} onChange={(e) => setHeadingDialog({ ...headingDialog, to: e.target.value })} className={inputCls} />
            {headingDialog.mode === 'rename' && <p className="text-[10px] text-slate-500">Every checklist under this heading moves with it. Applies to this engagement only.</p>}
          </div>
        </FormDialog>
      )}

      {docsFor && <GuidedDocsDialog checklistItemId={docsFor.id} folderId={null} folderName={docsFor.name} onClose={() => setDocsFor(null)} />}
      {showTbImport && (
        <TrialBalanceImport
          engagementId={engagementId}
          onClose={() => setShowTbImport(false)}
          onImported={(message) => {
            setShowTbImport(false);
            setToast({ type: 'success', message });
            queryClient.invalidateQueries({ queryKey: ['trialBalance', engagementId] });
            queryClient.invalidateQueries({ queryKey: ['workingItemTb'] });
          }}
          onError={(message) => setToast({ type: 'error', message })}
        />
      )}
      <ConfirmDialog
        open={confirmRemoveTb}
        title="Remove the trial balance?"
        message="Its figures are removed from every checklist and lead schedule of this engagement. You can import a trial balance again at any time."
        confirmLabel="Remove trial balance"
        danger
        onCancel={() => setConfirmRemoveTb(false)}
        onConfirm={async () => {
          setConfirmRemoveTb(false);
          try {
            await api.delete(`/engagements/${engagementId}/trial-balance`);
            queryClient.invalidateQueries({ queryKey: ['trialBalance', engagementId] });
            queryClient.invalidateQueries({ queryKey: ['workingItemTb'] });
            setToast({ type: 'success', message: 'Trial balance removed.' });
          } catch (e) {
            fail(e, 'Could not remove the trial balance.');
          }
        }}
      />
    </div>
  );
};

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ScrollTable } from '../components/ScrollTable';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import api from '../services/api';
import { useAuth } from '../context/AuthContext';
import { MANAGEMENT_ROLES, REVIEWER_ROLES, REVIEWED_STATUS, isDoneStatus, hasRole, canEditPredefined, canRemove, compareWorkingItems } from '@shared/types';
import { ColResizer, useStoredSizes } from '../components/ColumnResize';
import { ContextMenu, ConfirmDialog, MenuState, MenuItem, clipboard, useClipboard } from '../components/ContextMenu';
import { CopyLinkButton } from '../components/CopyLinkButton';
import { ClampText } from '../components/ClampText';
import { CardGrid, CHIP, Grip, ItemCard, PanelHeader, PanelItem, PanelSearch, ViewToggle, Workspace, useViewMode } from '../components/Workspace';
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
  Users,
  ListChecks,
} from 'lucide-react';

const categoryOf = (wi: any) => wi.display_category || wi.checklist_item?.phase_category || 'Other Procedures';
const refOf = (wi: any) => wi.custom_ref || wi.checklist_item?.item_ref || '';
const titleOf = (wi: any) => wi.custom_title || procedureTitle(wi.checklist_item?.procedure || '');

/** Columns of the checklist table; the procedure takes the space that is left. */
const shortDate = (d: string | Date) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

const LIST_COLS: { key: string; label: string; width: number }[] = [
  { key: 'ref', label: 'Ref', width: 72 },
  { key: 'title', label: 'Audit procedure', width: 0 },
  { key: 'standard', label: 'Standard', width: 110 },
  { key: 'status', label: 'Status', width: 130 },
  { key: 'performer', label: 'Performed by', width: 145 },
  { key: 'reviewer', label: 'Reviewed by', width: 145 },
  { key: 'queries', label: 'Queries', width: 110 },
];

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
    return <span className="text-[12px] text-slate-400">No queries</span>;
  }
  const latest = [...queries].sort((a, b) => new Date(b.query_at || 0).getTime() - new Date(a.query_at || 0).getTime())[0];
  const text = (v: string) => (new DOMParser().parseFromString(v || '', 'text/html').body.textContent || '').trim();
  return (
    <div className="space-y-1" title={queries.map((q) => `#${q.sno}: ${text(q.query_comment)}`).join('\n')}>
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200 text-[11px] font-bold">
        <MessageSquareText className="w-3 h-3" />
        {queries.length} {queries.length === 1 ? 'Query' : 'Queries'}
      </span>
      <p className="text-[12px] text-slate-600 line-clamp-2 leading-snug">
        <span className="font-semibold text-slate-700">#{latest.sno}:</span> {text(latest.query_comment)}
      </p>
      {latest.query_user?.name && <p className="text-[11px] text-slate-400">— {latest.query_user.name}</p>}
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
  const [colWidths, setColW] = useStoredSizes('auditflow_cols_checklists');
  const [searchTerm, setSearchTerm] = useState('');
  const [showHidden, setShowHidden] = useState(false);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [docsFor, setDocsFor] = useState<{ id: number; name: string } | null>(null);

  // The heading on show; the one the user was in is opened again when they come back from a checklist
  const activeKey = `checklist-heading-${engagementId}`;
  const [activeName, setActiveName] = useState<string>(() => sessionStorage.getItem(activeKey) || '');
  const setActive = (name: string) => {
    sessionStorage.setItem(activeKey, name);
    setActiveName(name);
  };
  const [view, setView] = useViewMode();
  const [assignRow, setAssignRow] = useState<null | { wi: any; performed_by: string; reviewed_by: string }>(null);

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

  const searching = !!searchTerm.trim();
  const active = filtered.find((c) => c.name === activeName) || filtered[0] || null;
  /** What the right side shows: the chosen heading, or every match of a search. */
  const shownCats = searching ? filtered : active ? [active] : [];

  const visibleRows = shownCats.flatMap((c) => c.items);

  const headingAction = async (body: Record<string, any>, done: string) => {
    setBusy(true);
    try {
      await api.put(`/engagements/${engagementId}/headings`, body);
      if (body.action === 'rename' && activeName === body.name) setActive(body.to);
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
    const row = rowMode ? (el?.closest('[data-wid]') as HTMLElement | null) : null;
    if (row) {
      const r = row.getBoundingClientRect();
      return { kind: 'row', id: Number(row.dataset.wid), pos: (row.tagName === 'TR' ? y < r.top + r.height / 2 : x < r.left + r.width / 2) ? 'before' : 'after' };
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
    e.stopPropagation();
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
            {
              label: 'Assign people',
              icon: Users,
              disabled: !canAssign,
              disabledReason: 'Only a Partner, Admin or Manager can assign people',
              onSelect: () => setAssignRow({ wi, performed_by: String(wi.performed_by || ''), reviewed_by: String(wi.reviewed_by || '') }),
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
      setActive(heading);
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

  const colW = (key: string): number | undefined => colWidths[key] || LIST_COLS.find((c) => c.key === key)?.width || undefined;
  const listMin = 130 + LIST_COLS.reduce((n, c) => n + (colW(c.key) || 260), 0);
  const moreItems: MenuItem[] = [
    { label: 'View trial balance', icon: Scale, onSelect: () => navigate(`/engagements/${engagementId}/trial-balance`) },
    { label: tbSummary ? 'Change trial balance' : 'Import trial balance', icon: FileDown, onSelect: () => setShowTbImport(true) },
    { divider: true },
    ...(canArrange
      ? ([
          { label: 'New heading', icon: Heading, onSelect: () => setHeadingDialog({ mode: 'add', name: '', to: '' }) },
          {
            label: 'Import checklists from Excel',
            icon: ListPlus,
            onSelect: () => {
              importHeading.current = '';
              importRef.current?.click();
            },
          },
        ] as MenuItem[])
      : []),
    { label: 'Export to Excel', icon: FileDown, onSelect: exportList },
    ...(canArrange && tbSummary ? ([{ divider: true }, { label: 'Remove trial balance', icon: Trash2, danger: true, onSelect: () => setConfirmRemoveTb(true) }] as MenuItem[]) : []),
  ];

  const statutory = /statutory/i.test(engagement?.audit_type?.audit_name || '');
  const countAll = categories.filter((c) => !c.hidden).reduce((n, c) => n + c.items.filter((w) => !w.is_hidden).length, 0);
  const doneAll = categories.filter((c) => !c.hidden).reduce((n, c) => n + c.items.filter((w) => !w.is_hidden && isDoneStatus(w.status)).length, 0);

  /** A checklist as a card: click opens it, right-click gives the full menu. */
  const rowCard = (wi: any, idx: number, cat: { name: string; items: any[] }) => {
    const subs = (wi.sub_items || []).filter((x: any) => !x.is_hidden);
    const tops = subs.filter((x: any) => !x.parent_sub_id);
    const only = tops.length === 1 ? tops[0].item_kind : '';
    const leaves = subs.filter((x: any) => x.item_kind !== 'folder');
    const done = leaves.filter((x: any) => isDoneStatus(x.status)).length;
    const queries = subs.filter((x: any) => x.query_comment && x.query_comment.trim()).length;
    const st = STATUS_STYLE[wi.status] || STATUS_STYLE['Not Started'];
    const tbRow = tbByRow.get(wi.working_id);
    const step = (d: number) => {
      const other = cat.items[idx + d];
      if (other) dropRow(wi.working_id, { kind: 'row', id: other.working_id, pos: d < 0 ? 'before' : 'after' });
    };
    const cut = clip?.kind === 'checklist' && clip.mode === 'cut' && (clip.ids || [clip.id]).includes(wi.working_id);
    const d = drop?.kind === 'row' && drop.id === wi.working_id && drag?.kind === 'row' && drag.id !== wi.working_id ? drop.pos : null;
    return (
      <ItemCard
        key={wi.working_id}
        id={`row-${wi.working_id}`}
        data-wid={wi.working_id}
        icon={only === 'table' ? Table2 : only === 'excel' ? FileSpreadsheet : ListChecks}
        chip={only === 'excel' && !statutory ? CHIP.excel : only === 'table' ? CHIP.table : CHIP.list}
        refText={refOf(wi)}
        title={<ClampText lines={3}>{titleOf(wi)}</ClampText>}
        meta={
          <>
            <span>{only === 'table' ? 'Table' : only === 'excel' ? 'Excel workbook' : `${tops.length} ${tops.length === 1 ? 'sub checklist' : 'sub checklists'}`}</span>
            {leaves.length > 1 && (
              <span>
                {done} of {leaves.length} done
              </span>
            )}
            {wi.checklist_item?.accounting_reference && <span>{wi.checklist_item.accounting_reference}</span>}
            {wi.is_hidden && (
              <span className="inline-flex items-center gap-1">
                <EyeOff className="h-3.5 w-3.5" /> Hidden
              </span>
            )}
            {queries > 0 && (
              <span className="inline-flex items-center gap-1 font-medium text-amber-700">
                <MessageSquareText className="h-3.5 w-3.5" /> {queries} {queries === 1 ? 'query' : 'queries'}
              </span>
            )}
            {tbRow && (
              <span className="inline-flex items-center gap-1 tabular-nums text-sheet-700" title={`${tbRow.lines} trial balance lines · ${tbSummary.prev_label}: ${formatAmount(tbRow.prev)}`}>
                <Scale className="h-3.5 w-3.5" /> {formatAmount(tbRow.cur)}
              </span>
            )}
          </>
        }
        footer={
          <div className="grid grid-cols-[1fr_1fr_auto] items-end gap-3 text-[13px]">
            {[
              ['Performed by', wi.performer?.name || 'Not assigned'],
              ['Reviewed by', wi.reviewer?.name || 'Not assigned'],
            ].map(([k, v]) => (
              <span key={k} className="min-w-0">
                <span className="block text-[12px] text-slate-500">{k}</span>
                <span className="block truncate font-medium" title={v}>
                  {v}
                </span>
              </span>
            ))}
            {canAssign && (
              <button
                type="button"
                onClick={() => setAssignRow({ wi, performed_by: String(wi.performed_by || ''), reviewed_by: String(wi.reviewed_by || '') })}
                title="Change who performs and reviews this checklist"
                aria-label={`Assign people to ${refOf(wi)}`}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-sheet-50 hover:text-sheet-700 cursor-pointer"
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        }
        status={
          <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-[12px] font-semibold ${st.pill}`}>
            <span className={`h-2 w-2 rounded-full ${st.dot}`} /> {statusLabel(wi.status || 'Not Started')}
          </span>
        }
        actionLabel={!wi.status || wi.status === 'Not Started' || isDoneStatus(wi.status) ? 'Open' : 'Continue'}
        selected={selected.has(wi.working_id)}
        selectLabel={`Select checklist ${refOf(wi)}`}
        dim={wi.is_hidden || (drag?.kind === 'row' && drag.id === wi.working_id)}
        className={`${cut ? 'outline-dashed outline-2 outline-sheet-400' : ''} ${d === 'before' ? 'shadow-[-4px_0_0_0_#0070C0]' : d === 'after' ? 'shadow-[4px_0_0_0_#0070C0]' : ''}`}
        grip={canArrange ? <Grip label={`Move checklist ${refOf(wi)}`} onPointerDown={(e) => startDrag(e, { kind: 'row', id: wi.working_id })} onPrev={() => step(-1)} onNext={() => step(1)} /> : undefined}
        onOpen={() => openRow(wi)}
        onSelect={() => toggleSelected(wi.working_id)}
        onMenu={(e) => rowMenu(e, wi, cat.name)}
      />
    );
  };

  const btn = 'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-medium disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer';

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
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <Link to="/engagements" className="inline-flex items-center gap-1 text-[12px] font-semibold text-slate-500 hover:text-blue-700">
            <ArrowLeft className="w-3.5 h-3.5" /> Audit Engagements
          </Link>
          <h1 className="text-[22px] font-semibold tracking-tight text-slate-900 flex items-center gap-2">
            {engagement?.client ? <ClientLogo client={engagement.client} size="md" /> : <FileSpreadsheet className="w-6 h-6 text-blue-700 shrink-0" />}
            <span className="truncate">{engagement?.client?.client_name || 'Audit Checklist'}</span>
          </h1>
          {engagement && (
            <p className="text-xs text-slate-600">
              {engagement.audit_type?.audit_name}
              {engagement.period_from || engagement.period_to
                ? ` · Period ${engagement.period_from ? shortDate(engagement.period_from) : '…'} – ${
                    engagement.period_to ? shortDate(engagement.period_to) : '…'
                  }`
                : ''}{' '}
              · Work window {shortDate(engagement.start_date)} – {shortDate(engagement.end_date)}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {totalQueries > 0 && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-50 text-amber-800 text-xs font-medium">
              <MessageSquareText className="w-3.5 h-3.5" /> {totalQueries} open {totalQueries === 1 ? 'query' : 'queries'}
            </span>
          )}
          {/limited review/i.test(engagement?.audit_type?.audit_name || '') && (
            <a
              href="/Book1.xlsx"
              download="Limited_Review_Audit_Checklist_Book1.xlsx"
              className="inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white text-slate-700 hover:bg-slate-50 border border-slate-300 transition"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Book1.xlsx</span>
            </a>
          )}
        </div>
      </div>

      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <ViewToggle mode={view} onChange={setView} />
        <div className="relative w-full sm:w-80 lg:hidden">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search by name, ref or standard"
            className="w-full pl-9 pr-4 py-1.5 text-xs rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {tbSummary && (
            <span
              className="text-xs text-slate-500"
              title={`${tbSummary.file_name}, imported ${new Date(tbSummary.imported_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}${tbSummary.imported_by_name ? ` by ${tbSummary.imported_by_name}` : ''}`}
            >
              Trial balance: {tbSummary.lines} lines{tbSummary.unlinked ? `, ${tbSummary.unlinked} not linked` : ''}
            </span>
          )}
          {canArrange && hiddenRowCount > 0 && (
            <label className="inline-flex items-center gap-1.5 px-2 text-xs text-slate-600 cursor-pointer select-none">
              <input type="checkbox" checked={showHidden} onChange={(e) => setShowHidden(e.target.checked)} className="accent-blue-600" /> Show hidden ({hiddenRowCount})
            </label>
          )}
          <button
            type="button"
            onClick={() => setShowTbImport(true)}
            className={`${btn} border-slate-300 bg-white text-slate-700 hover:bg-slate-50`}
          >
            <Scale className="w-4 h-4" /> {tbSummary ? 'Change trial balance' : 'Import trial balance'}
          </button>
          <button
            type="button"
            aria-label="More actions"
            title="More actions"
            onClick={(e) => {
              const box = e.currentTarget.getBoundingClientRect();
              setMenu({ x: box.left, y: box.bottom + 4, title: 'Checklists', items: moreItems });
            }}
            className={`${btn} border-slate-300 bg-white text-slate-700 hover:bg-slate-50`}
          >
            More <ChevronDown className="w-3.5 h-3.5" />
          </button>
          {canArrange && (
            <button type="button" onClick={() => setNewDialog({ heading: headingNames[0] || '', names: '' })} className={`${btn} border-sheet-600 bg-sheet-600 text-white hover:bg-sheet-700`}>
              <Plus className="w-4 h-4" /> New checklist
            </button>
          )}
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
      {selected.size > 0 && (
      <div className="sticky -top-5 lg:-top-6 z-30 flex flex-wrap items-center gap-2 bg-white px-4 py-2.5 rounded-xl border border-slate-200 shadow-sm text-xs">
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
            <button type="button" onClick={() => setSelected(new Set())} className="ml-auto inline-flex items-center gap-1 text-[12px] font-semibold text-slate-500 hover:text-slate-800 cursor-pointer">
              <X className="w-3 h-3" /> Clear
            </button>
          </>
      </div>
      )}

      {/* Headings at the left, their checklists at the right */}
      {isLoading ? (
        <div className="flex items-center justify-center gap-2 py-24 text-[14px] text-slate-500">
          <Loader2 className="h-5 w-5 animate-spin text-sheet-600" /> Loading the checklists
        </div>
      ) : (
      <Workspace
        small={
          <div className="flex items-center gap-2">
            <select aria-label="Checklist heading" value={active?.name || ''} onChange={(e) => setActive(e.target.value)} className="h-11 min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 text-[14px] font-medium text-slate-900">
              {filtered.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name} ({c.items.length})
                </option>
              ))}
            </select>
          </div>
        }
        panel={
          <>
            <PanelHeader
              title="Checklists"
              subtitle={`${doneAll} of ${countAll} completed`}
              action={
                canArrange ? (
                  <button type="button" title="New heading" aria-label="New heading" onClick={() => setHeadingDialog({ mode: 'add', name: '', to: '' })} className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-sheet-600 text-white hover:bg-sheet-700 cursor-pointer">
                    <Plus className="h-4 w-4" />
                  </button>
                ) : undefined
              }
            >
              <PanelSearch value={searchTerm} onChange={setSearchTerm} placeholder="Search name, ref or standard" />
            </PanelHeader>
            <nav aria-label="Checklist headings" className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2.5">
              {filtered.map((cat, i) => {
                const done = cat.items.filter((w) => isDoneStatus(w.status)).length;
                const letter = cat.name.match(/^section\s+([a-z0-9]+)/i)?.[1];
                const label = letter ? cat.name.replace(/^section\s+[a-z0-9]+\s*[-–—:.]*\s*/i, '') || cat.name : cat.name;
                return (
                  <PanelItem
                    key={cat.name}
                    data-heading={cat.name}
                    onContextMenu={(e) => headingMenu(e, cat)}
                    active={!searching && active?.name === cat.name}
                    title={label}
                    chip={letter ? letter.toUpperCase() : i + 1}
                    meta={cat.hidden ? 'Hidden' : searching ? `${cat.items.length} found` : `${done} of ${cat.items.length} completed`}
                    progress={searching ? undefined : cat.items.length ? Math.round((done / cat.items.length) * 100) : 0}
                    dim={cat.hidden || (drag?.kind === 'heading' && drag.name === cat.name)}
                    className={drop?.kind === 'heading' && drop.name === cat.name && !(drag?.kind === 'heading' && drag.name === cat.name) ? dropLine(drop.pos) : ''}
                    grip={canArrange ? <Grip label={`Move heading ${cat.name}`} onPointerDown={(e) => startDrag(e, { kind: 'heading', name: cat.name })} onPrev={() => moveHeading(cat.name, -1)} onNext={() => moveHeading(cat.name, 1)} /> : undefined}
                    onOpen={() => {
                      setSearchTerm('');
                      setActive(cat.name);
                      document.querySelector('main')?.scrollTo({ top: 0 });
                    }}
                  />
                );
              })}
              {!filtered.length && <p className="px-3 py-8 text-center text-[13px] text-slate-500">{searching ? 'Nothing matches.' : 'No headings yet.'}</p>}
            </nav>
          </>
        }
      >
        {shownCats.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white py-20 text-center text-[14px] text-slate-600">
            {searching ? 'No checklist matches your search.' : 'No checklists yet. Use “New checklist”, or import a list from the More menu.'}
          </div>
        ) : (
          shownCats.map((cat) => {
            const section = sectionOf(cat.name);
            const ids = cat.items.map((wi) => wi.working_id);
            const all = ids.length > 0 && ids.every((id) => selected.has(id));
            const some = ids.some((id) => selected.has(id));
            return (
              <section key={cat.name} aria-label={cat.name} className="space-y-3">
                <div onContextMenu={(e) => headingMenu(e, cat)} className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <SelectAllBox checked={all} partial={some && !all} onChange={() => setMany(ids, !all)} label={`Select all checklists in ${cat.name}`} />
                  <h2 className="min-w-0 text-[18px] font-semibold text-slate-900">
                    {cat.name}
                    {cat.hidden && <span className="ml-2 text-[13px] font-medium text-slate-500">hidden</span>}
                  </h2>
                  <span className="text-[13px] text-slate-500">
                    {cat.items.length} {cat.items.length === 1 ? 'checklist' : 'checklists'}
                  </span>
                  <div className="ml-auto flex items-center gap-1">
                    {section && section.doc_count > 0 && (
                      <button type="button" onClick={() => setDocsFor({ id: section.checklist_item_id, name: cat.name })} className={`${btn} border-slate-300 bg-white text-slate-700 hover:bg-slate-50`}>
                        <BookOpenCheck className="h-4 w-4" /> Guided procedures ({section.doc_count})
                      </button>
                    )}
                    {canArrange && (
                      <button type="button" title="New checklist under this heading" aria-label="New checklist under this heading" onClick={() => setNewDialog({ heading: cat.name, names: '' })} className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-slate-500 hover:bg-sheet-50 hover:text-sheet-700 cursor-pointer">
                        <Plus className="h-4 w-4" />
                      </button>
                    )}
                    <button type="button" title="Heading options" aria-label="Heading options" onClick={(e) => headingMenu(e, cat)} className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-800 cursor-pointer">
                      <MoreHorizontal className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {cat.items.length === 0 ? (
                  <div onContextMenu={(e) => headingMenu(e, cat)} className="rounded-2xl border border-dashed border-slate-300 bg-white py-16 text-center text-[14px] text-slate-600">
                    No checklists under this heading yet.
                    {canArrange && (
                      <button type="button" onClick={() => setNewDialog({ heading: cat.name, names: '' })} className="ml-1 font-semibold text-sheet-700 hover:underline cursor-pointer">
                        Create one
                      </button>
                    )}
                  </div>
                ) : view === 'cards' ? (
                  <CardGrid>{cat.items.map((wi, idx) => rowCard(wi, idx, cat))}</CardGrid>
                ) : (
                    <ScrollTable className="rounded-2xl border border-slate-200 bg-white overflow-clip">
                      <table className="w-full text-xs text-left border-collapse table-fixed" style={{ minWidth: listMin }}>
                        <thead className="bg-slate-100">
                          <tr className="bg-slate-100 text-slate-700 border-b border-slate-200 font-semibold text-[11px] whitespace-nowrap">
                            {canArrange && <th className="py-2.5 pl-2 w-7" aria-label="Drag to reorder" />}
                            <th className={`py-2.5 ${canArrange ? 'pl-1' : 'pl-4'} pr-1 w-10`}>
                              <SelectAllBox checked={all} partial={some && !all} onChange={() => setMany(ids, !all)} label={`Select all checklists in ${cat.name}`} />
                            </th>
                            {LIST_COLS.map((c) => (
                              <th key={c.key} style={{ width: colW(c.key) }} className="relative py-2.5 px-3">
                                {c.label}
                                <ColResizer label={c.label} width={colW(c.key) || 420} onResize={(px) => setColW(c.key, px)} />
                              </th>
                            ))}
                            <th className="py-2.5 px-2 w-14" aria-label="Copy link" />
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
                                <td className="py-3 px-3 align-top">
                                  <span className="text-xs font-semibold text-slate-700 whitespace-nowrap">{refOf(wi)}</span>
                                </td>
                                <td className="py-3 px-3 align-top">
                                  <ClampText lines={3} className="text-slate-900 leading-relaxed font-medium">
                                    {titleOf(wi)}
                                  </ClampText>
                                  <span className="inline-flex items-center gap-1 mt-1.5 text-[11px] font-semibold text-blue-700">
                                    {single && tops[0].item_kind === 'table' ? (
                                      <>
                                        <Table2 className="w-3 h-3 text-sheet-700" /> <span className="text-sheet-700">Table</span>
                                      </>
                                    ) : single ? (
                                      <>
                                        <FileSpreadsheet className="w-3 h-3 text-emerald-700" /> <span className="text-emerald-700">Excel workbook</span>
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
                                      className="ml-0 mt-1 flex w-fit items-center gap-1 px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 text-[11px] font-semibold"
                                      title={`${tbByRow.get(wi.working_id).lines} trial balance lines · ${tbSummary.prev_label}: ${formatAmount(tbByRow.get(wi.working_id).prev)}`}
                                    >
                                      <Scale className="w-3 h-3" /> TB {tbSummary.cur_label}: {formatAmount(tbByRow.get(wi.working_id).cur)}
                                    </span>
                                  )}
                                </td>
                                <td className="py-3 px-3 align-top">
                                  {wi.checklist_item.accounting_reference ? (
                                    <span className="text-[12px] text-slate-600">
                                      {wi.checklist_item.accounting_reference}
                                    </span>
                                  ) : (
                                    <span className="text-slate-400">-</span>
                                  )}
                                </td>
                                <td className="py-3 px-3 align-top">
                                  <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-semibold whitespace-nowrap ${st.pill}`}>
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
                                          {u.name}{u.user_id === wi.performed_by ? '' : ` (${u.role})`}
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
                                          {u.name}{u.user_id === wi.reviewed_by ? '' : ` (${u.role})`}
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
                                  <CopyLinkButton path={path} iconOnly />
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </ScrollTable>
                )}
              </section>
            );
          })
        )}
      </Workspace>
      )}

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
            <p className="text-[11px] text-slate-500">Each line becomes a checklist with its own sub checklist. The table headings stay the same.</p>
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

      {assignRow && (
        <FormDialog
          title="Assign people"
          submitLabel="Save"
          busy={assignMutation.isPending}
          onClose={() => setAssignRow(null)}
          onSubmit={() => {
            const { wi, performed_by, reviewed_by } = assignRow;
            assignMutation.mutate(
              { id: wi.working_id, ...(performed_by ? { performed_by: Number(performed_by) } : {}), reviewed_by: reviewed_by ? Number(reviewed_by) : null },
              { onSuccess: () => setAssignRow(null) }
            );
          }}
        >
          <p className="text-[14px] font-medium text-slate-900">{labelOf(assignRow.wi)}</p>
          {(
            [
              ['performed_by', 'Performed by', 'Select'],
              ['reviewed_by', 'Reviewed by', 'Unassigned'],
            ] as const
          ).map(([k, label, none]) => (
            <label key={k} className="block space-y-1">
              <span className="block font-semibold text-slate-700">{label}</span>
              <select value={assignRow[k]} onChange={(e) => setAssignRow({ ...assignRow, [k]: e.target.value })} className={inputCls}>
                <option value="" disabled={k === 'performed_by'}>
                  {none}
                </option>
                {users?.map((u) => (
                  <option key={u.user_id} value={u.user_id}>
                    {u.name} ({u.role})
                  </option>
                ))}
              </select>
            </label>
          ))}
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
              setActive(heading);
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
              if (headingDialog.mode === 'add') setActive(v);
              setHeadingDialog(null);
            }
          }}
        >
          <div className="space-y-1">
            <label className="block font-semibold text-slate-700">Heading name</label>
            <input autoFocus value={headingDialog.to} maxLength={160} onChange={(e) => setHeadingDialog({ ...headingDialog, to: e.target.value })} className={inputCls} />
            {headingDialog.mode === 'rename' && <p className="text-[11px] text-slate-500">Every checklist under this heading moves with it. Applies to this engagement only.</p>}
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
            queryClient.invalidateQueries({ queryKey: ['trialBalanceLines', engagementId] });
            queryClient.invalidateQueries({ queryKey: ['workingItemTb'] });
            refresh();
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
            queryClient.invalidateQueries({ queryKey: ['trialBalanceLines', engagementId] });
            queryClient.invalidateQueries({ queryKey: ['workingItemTb'] });
            refresh();
            setToast({ type: 'success', message: 'Trial balance removed.' });
          } catch (e) {
            fail(e, 'Could not remove the trial balance.');
          }
        }}
      />
    </div>
  );
};

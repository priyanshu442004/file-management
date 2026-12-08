import React, { useEffect, useMemo, useState } from 'react';
import { ScrollTable } from '../components/ScrollTable';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import api from '../services/api';
import { useAuth } from '../context/AuthContext';
import { ORIGINAL_EXCEL_CATEGORIES, MANAGEMENT_ROLES, REVIEWER_ROLES, REVIEWED_STATUS, hasRole } from '@shared/types';
import { CopyLinkButton } from '../components/CopyLinkButton';
import { checklistPath } from '../utils/links';
import { procedureTitle, STATUS_STYLE, statusLabel } from '../utils/checklist';
import {
  ArrowLeft,
  Search,
  ChevronDown,
  ChevronRight,
  FileSpreadsheet,
  Download,
  MessageSquareText,
  CheckCircle2,
  AlertCircle,
  ChevronRightCircle,
  ShieldCheck,
  Loader2,
  X,
} from 'lucide-react';

/** Item refs like "4.10" sort after "4.9". */
const refKey = (ref: string) => ref.split('.').map((n) => Number(n) || 0);
const compareRefs = (a: string, b: string) => {
  const x = refKey(a);
  const y = refKey(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  }
  return 0;
};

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

/** Parent-level bulk actions for the selected checklists. */
const BULK_ACTIONS = [
  { status: 'Completed', label: 'Completed', icon: CheckCircle2, tone: 'bg-emerald-600 hover:bg-emerald-700' },
  { status: REVIEWED_STATUS, label: 'Reviewed', icon: ShieldCheck, tone: 'bg-purple-600 hover:bg-purple-700' },
];

const QuerySheetSummary: React.FC<{ subItems: any[] }> = ({ subItems }) => {
  const queries = (subItems || []).filter((s) => s.query_comment && s.query_comment.trim());
  if (queries.length === 0) {
    return <span className="text-[11px] text-slate-400 italic">No queries</span>;
  }
  const latest = [...queries].sort(
    (a, b) => new Date(b.query_at || 0).getTime() - new Date(a.query_at || 0).getTime()
  )[0];
  return (
    <div className="space-y-1" title={queries.map((q) => `#${q.sno}: ${q.query_comment}`).join('\n')}>
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200 text-[10px] font-bold">
        <MessageSquareText className="w-3 h-3" />
        {queries.length} {queries.length === 1 ? 'Query' : 'Queries'}
      </span>
      <p className="text-[11px] text-slate-600 line-clamp-2 leading-snug">
        <span className="font-semibold text-slate-700">#{latest.sno}:</span> {latest.query_comment}
      </p>
      {latest.query_user?.name && <p className="text-[10px] text-slate-400">— {latest.query_user.name}</p>}
    </div>
  );
};

export const EngagementChecklist: React.FC = () => {
  const { engagementId: engIdParam } = useParams();
  const engagementId = Number(engIdParam);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const canAssign = hasRole(user?.role, MANAGEMENT_ROLES);
  const isReviewer = hasRole(user?.role, REVIEWER_ROLES);
  const [selected, setSelected] = useState<Set<number>>(new Set());

  const [searchTerm, setSearchTerm] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3000);
    return () => clearTimeout(t);
  }, [toast]);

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

  const { data: users } = useQuery<any[]>({
    queryKey: ['allUsersForAssignment'],
    queryFn: async () => (await api.get('/users?all=true')).data.data,
    staleTime: 10 * 60 * 1000,
  });

  const assignMutation = useMutation({
    mutationFn: async (payload: { id: number; performed_by?: number; reviewed_by?: number | null }) =>
      (await api.put(`/working-items/${payload.id}`, payload)).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['workingItems', engagementId] });
      setToast({ type: 'success', message: 'Assignment updated.' });
    },
    onError: (err: any) => setToast({ type: 'error', message: err.response?.data?.error || 'Failed to update.' }),
  });

  const bulkMutation = useMutation({
    mutationFn: async ({ ids, status }: { ids: number[]; status: string }) =>
      (await api.put('/working-items/sub-items/status', { working_ids: ids, status })).data,
    onSuccess: (res, { status }) => {
      queryClient.invalidateQueries({ queryKey: ['workingItems', engagementId] });
      queryClient.invalidateQueries({ queryKey: ['workingItemDetail'] });
      queryClient.invalidateQueries({ queryKey: ['engagements'] });
      queryClient.invalidateQueries({ queryKey: ['dashboardMetrics'] });
      setSelected(new Set());
      const label = statusLabel(status);
      setToast({
        type: 'success',
        message: res.updated
          ? `${res.updated} of ${res.total} points in ${res.checklists} ${res.checklists === 1 ? 'checklist' : 'checklists'} marked ${label}.`
          : `No points needed to change to ${label}.`,
      });
    },
    onError: (err: any) => setToast({ type: 'error', message: err.response?.data?.error || 'Could not update the status.' }),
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

  const categories = useMemo(() => {
    const map = new Map<string, any[]>();
    (workingItems || []).forEach((wi) => {
      const cat = wi.checklist_item?.phase_category || 'Other Procedures';
      if (!map.has(cat)) map.set(cat, []);
      map.get(cat)!.push(wi);
    });
    const ordered: { name: string; items: any[] }[] = [];
    ORIGINAL_EXCEL_CATEGORIES.forEach((c) => {
      if (map.has(c)) {
        ordered.push({ name: c, items: map.get(c)! });
        map.delete(c);
      }
    });
    map.forEach((items, name) => ordered.push({ name, items }));
    ordered.forEach((c) => c.items.sort((a, b) => compareRefs(a.checklist_item.item_ref, b.checklist_item.item_ref)));
    return ordered;
  }, [workingItems]);

  const filtered = useMemo(() => {
    const q = searchTerm.toLowerCase().trim();
    if (!q) return categories;
    return categories
      .map((c) => ({
        ...c,
        items: c.items.filter(
          (wi) =>
            wi.checklist_item.item_ref.toLowerCase().includes(q) ||
            wi.checklist_item.procedure.toLowerCase().includes(q) ||
            (wi.checklist_item.accounting_reference || '').toLowerCase().includes(q) ||
            c.name.toLowerCase().includes(q)
        ),
      }))
      .filter((c) => c.items.length > 0);
  }, [categories, searchTerm]);

  // Open the first category by default; open everything while searching
  useEffect(() => {
    if (searchTerm.trim()) setExpanded(new Set(filtered.map((c) => c.name)));
  }, [searchTerm, filtered]);
  useEffect(() => {
    if (categories.length > 0 && expanded.size === 0 && !searchTerm) setExpanded(new Set([categories[0].name]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categories.length]);

  const toggle = (name: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      next.has(name) ? next.delete(name) : next.add(name);
      return next;
    });

  const totalQueries = (workingItems || []).reduce(
    (n, wi) => n + (wi.sub_items || []).filter((s: any) => s.query_comment && s.query_comment.trim()).length,
    0
  );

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

  return (
    <div className="space-y-6">
      {toast && (
        <div
          className={`fixed top-4 right-4 z-50 flex items-center space-x-2 px-4 py-2.5 rounded-xl shadow-lg border text-xs font-semibold ${
            toast.type === 'success' ? 'bg-emerald-50 text-emerald-800 border-emerald-300' : 'bg-red-50 text-red-800 border-red-300'
          }`}
        >
          {toast.type === 'success' ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
          <span>{toast.message}</span>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-2 border-b border-slate-200">
        <div className="space-y-1">
          <Link to="/engagements" className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-blue-700">
            <ArrowLeft className="w-3.5 h-3.5" /> Audit Engagements
          </Link>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
            <FileSpreadsheet className="w-6 h-6 text-blue-700" />
            Audit Checklist
          </h1>
          {engagement && (
            <p className="text-xs text-slate-600">
              <strong>{engagement.client?.client_name}</strong> — {engagement.audit_type?.audit_name} • Audit Period{' '}
              {new Date(engagement.start_date).toLocaleDateString('en-IN')} → {new Date(engagement.end_date).toLocaleDateString('en-IN')}
            </p>
          )}
        </div>

        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 text-xs font-semibold">
            <MessageSquareText className="w-3.5 h-3.5" /> {totalQueries} open queries
          </span>
          <a
            href="/Book1.xlsx"
            download="Limited_Review_Audit_Checklist_Book1.xlsx"
            className="inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200 transition"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Book1.xlsx</span>
          </a>
        </div>
      </div>

      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
        <div className="relative w-full sm:w-96">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search procedure, ref (e.g. 4.1), standard..."
            className="w-full pl-9 pr-4 py-1.5 text-xs rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span className="text-slate-500 hidden md:inline">Click any row to open its Sub Checklist</span>
          <button
            type="button"
            onClick={() => setExpanded(new Set(filtered.map((c) => c.name)))}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-700 font-medium hover:bg-slate-100 cursor-pointer"
          >
            Expand All
          </button>
          <button
            type="button"
            onClick={() => setExpanded(new Set())}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-700 font-medium hover:bg-slate-100 cursor-pointer"
          >
            Collapse All
          </button>
        </div>
      </div>

      {/* Multi-select actions: mark every point of the selected checklists */}
      <div className="sticky -top-6 lg:-top-8 z-30 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white px-4 py-3 rounded-xl border border-slate-200 shadow-sm">
        <div className="flex items-center gap-2 text-xs text-slate-600">
          {selected.size > 0 ? (
            <>
              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-blue-600 text-white font-bold">{selected.size}</span>
              <span className="font-semibold text-slate-800">{selected.size === 1 ? 'checklist' : 'checklists'} selected</span>
              <button
                type="button"
                onClick={() => setSelected(new Set())}
                className="inline-flex items-center gap-1 ml-1 text-[11px] font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                <X className="w-3 h-3" /> Clear
              </button>
            </>
          ) : (
            <span>Tick checklists to mark all their points Completed or Reviewed.</span>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {BULK_ACTIONS.map(({ status, label, icon: Icon, tone }) => {
            const locked = status === REVIEWED_STATUS && !isReviewer;
            const busy = bulkMutation.isPending && bulkMutation.variables?.status === status;
            return (
              <button
                key={status}
                type="button"
                disabled={selected.size === 0 || locked || bulkMutation.isPending}
                title={
                  locked
                    ? 'Only reviewers (Senior and above) can mark Reviewed'
                    : status === REVIEWED_STATUS
                    ? 'Mark completed or modified points of the selected checklists Reviewed'
                    : 'Mark every unfinished point of the selected checklists Completed'
                }
                onClick={() => bulkMutation.mutate({ ids: [...selected], status })}
                className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-white text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer ${tone}`}
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Icon className="w-4 h-4" />}
                {label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Categories */}
      <div className="space-y-4">
        {isLoading ? (
          <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-slate-500 text-xs">Loading checklist...</div>
        ) : filtered.length === 0 ? (
          <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-slate-500 text-xs">
            No checklist rows match your search.
          </div>
        ) : (
          filtered.map((cat) => {
            const isOpen = expanded.has(cat.name);
            return (
              <div key={cat.name} className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-clip">
                <div
                  onClick={() => toggle(cat.name)}
                  className="flex items-center justify-between p-4 cursor-pointer hover:bg-slate-50/80 select-none bg-slate-50/40"
                >
                  <div className="flex items-center space-x-3">
                    <span onClick={(e) => e.stopPropagation()} className="flex items-center">
                      <SelectAllBox
                        checked={cat.items.every((wi) => selected.has(wi.working_id))}
                        partial={cat.items.some((wi) => selected.has(wi.working_id)) && !cat.items.every((wi) => selected.has(wi.working_id))}
                        onChange={() => {
                          const ids = cat.items.map((wi) => wi.working_id);
                          setMany(ids, !ids.every((id) => selected.has(id)));
                        }}
                        label={`Select all checklists in ${cat.name}`}
                      />
                    </span>
                    <div
                      className={`flex items-center justify-center w-7 h-7 rounded-lg ${
                        isOpen ? 'bg-blue-600 text-white' : 'bg-slate-200/70 text-slate-600'
                      }`}
                    >
                      {isOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                    </div>
                    <div>
                      <h2 className="text-sm font-bold text-slate-900">{cat.name}</h2>
                      <p className="text-[11px] text-slate-500">
                        {cat.items.length} {cat.items.length === 1 ? 'checklist' : 'checklists'}
                      </p>
                    </div>
                  </div>
                </div>

                {isOpen && (
                  <ScrollTable className="border-t border-slate-200">
                    <table className="w-full text-xs text-left border-collapse min-w-[1180px]">
                      <thead>
                        <tr className="bg-slate-100 text-slate-700 border-b border-slate-200 font-semibold uppercase tracking-wider text-[10px] whitespace-nowrap">
                          <th className="py-2.5 pl-4 pr-1 w-10">
                            <SelectAllBox
                              checked={cat.items.every((wi) => selected.has(wi.working_id))}
                              partial={cat.items.some((wi) => selected.has(wi.working_id)) && !cat.items.every((wi) => selected.has(wi.working_id))}
                              onChange={() => {
                                const ids = cat.items.map((wi) => wi.working_id);
                                setMany(ids, !ids.every((id) => selected.has(id)));
                              }}
                              label={`Select all checklists in ${cat.name}`}
                            />
                          </th>
                          <th className="py-2.5 px-3 w-20 text-center">Item Ref</th>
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
                          const subCount = (wi.sub_items || []).length;
                          const path = checklistPath(engagementId, wi.working_id);
                          return (
                            <tr
                              key={wi.working_id}
                              id={`row-${wi.working_id}`}
                              onClick={() => navigate(path)}
                              className={`cursor-pointer hover:bg-blue-50/60 transition ${
                                selected.has(wi.working_id) ? 'bg-blue-50' : idx % 2 ? 'bg-slate-50/30' : 'bg-white'
                              }`}
                              title="Open Sub Checklist"
                            >
                              <td className="py-3 pl-4 pr-1 align-top" onClick={(e) => e.stopPropagation()}>
                                <input
                                  type="checkbox"
                                  checked={selected.has(wi.working_id)}
                                  onChange={() => toggleSelected(wi.working_id)}
                                  aria-label={`Select checklist ${wi.checklist_item.item_ref}`}
                                  className="w-4 h-4 mt-0.5 accent-blue-600 cursor-pointer"
                                />
                              </td>
                              <td className="py-3 px-3 text-center align-top">
                                <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-slate-100 border border-slate-300 text-slate-800">
                                  {wi.checklist_item.item_ref}
                                </span>
                              </td>
                              <td className="py-3 px-4 align-top">
                                <p className="text-slate-900 leading-relaxed font-medium">
                                  {procedureTitle(wi.checklist_item.procedure)}
                                </p>
                                <span className="inline-flex items-center gap-1 mt-1.5 text-[10px] font-semibold text-blue-700">
                                  <ChevronRightCircle className="w-3 h-3" />
                                  {subCount > 0 ? `${subCount} sub checklist${subCount === 1 ? '' : 's'}` : 'Open sub checklist'}
                                </span>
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
                                {(() => {
                                  const st = STATUS_STYLE[wi.status] || STATUS_STYLE['Not Started'];
                                  return (
                                    <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[10px] font-semibold whitespace-nowrap ${st.pill}`}>
                                      <span className={`w-2 h-2 rounded-full ${st.dot}`} />
                                      {statusLabel(wi.status || 'Not Started')}
                                    </span>
                                  );
                                })()}
                              </td>
                              <td className="py-3 px-3 align-top" onClick={(e) => e.stopPropagation()}>
                                {canAssign ? (
                                  <select
                                    value={wi.performed_by || ''}
                                    onChange={(e) =>
                                      e.target.value &&
                                      assignMutation.mutate({ id: wi.working_id, performed_by: Number(e.target.value) })
                                    }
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
                                    onChange={(e) =>
                                      assignMutation.mutate({
                                        id: wi.working_id,
                                        reviewed_by: e.target.value ? Number(e.target.value) : null,
                                      })
                                    }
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
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};

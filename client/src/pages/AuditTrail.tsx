import React, { useEffect, useState } from 'react';
import { ScrollTable } from '../components/ScrollTable';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import api from '../services/api';
import { Search, Download, ChevronLeft, ChevronRight, RotateCcw, MapPin, Globe } from 'lucide-react';

const ACTION_STYLE = (action: string) => {
  if (/DELETE|REMOVE|REJECT/.test(action)) return 'bg-red-50 text-red-700 border-red-200';
  if (/CREATE|ADD|UPLOAD/.test(action)) return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  if (/SIGN|APPROV|PARTNER/.test(action)) return 'bg-purple-50 text-purple-700 border-purple-200';
  if (/QUERY|REVIEW/.test(action)) return 'bg-amber-50 text-amber-800 border-amber-200';
  return 'bg-blue-50 text-blue-700 border-blue-200';
};

const prettyAction = (a: string) =>
  a
    .toLowerCase()
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');

const PAGE_SIZE = 50;

const MODULE_NAMES: Record<string, string> = {
  AuditEngagement: 'Engagements',
  WorkingItem: 'Checklists',
  SubChecklistItem: 'Sub checklists',
  Attachment: 'Attachments',
  AuditType: 'Audit types',
  Client: 'Clients',
  StaffProfile: 'Staff',
  Workspace: 'Settings',
};
const moduleName = (t: string) => MODULE_NAMES[t] || t;

/** Where an action was made from. "Approximate" places come from the IP address. */
const WhereCell: React.FC<{ log: any }> = ({ log }) => {
  if (!log.ip_address && !log.location) return <span className="text-slate-400">Not recorded</span>;
  const device = log.location_source === 'device';
  const Icon = device ? MapPin : Globe;
  const hasMap = log.latitude != null && log.longitude != null;
  return (
    <div className="space-y-0.5">
      {log.ip_address && <div className="font-mono text-[12px] text-slate-800 break-all">{log.ip_address}</div>}
      {log.location && (
        <div className="flex items-start gap-1 text-[12px] text-slate-600" title={device ? 'Location shared by the user' : 'Approximate place of the IP address'}>
          <Icon className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${device ? 'text-sheet-600' : 'text-slate-400'}`} />
          <span>
            {hasMap ? (
              <a href={`https://www.google.com/maps?q=${log.latitude},${log.longitude}`} target="_blank" rel="noopener noreferrer" className="hover:text-sheet-700 hover:underline">
                {log.location}
              </a>
            ) : (
              log.location
            )}
            {!device && <span className="text-slate-400"> (approx.)</span>}
          </span>
        </div>
      )}
    </div>
  );
};

export const AuditTrail: React.FC = () => {
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [entityType, setEntityType] = useState('ALL');
  const [actorId, setActorId] = useState('ALL');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(search), 350);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => setPage(1), [debounced, entityType, actorId, from, to]);

  const params = new URLSearchParams({
    page: String(page),
    page_size: String(PAGE_SIZE),
    ...(debounced ? { search: debounced } : {}),
    ...(entityType !== 'ALL' ? { entity_type: entityType } : {}),
    ...(actorId !== 'ALL' ? { actor_id: actorId } : {}),
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
  });

  const { data, isLoading, isFetching } = useQuery<any>({
    queryKey: ['auditTrail', params.toString()],
    queryFn: async () => (await api.get(`/audit-trail?${params.toString()}`)).data,
    placeholderData: keepPreviousData,
  });

  const logs: any[] = data?.data || [];
  const total: number = data?.total || 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const exportCsv = async () => {
    setExporting(true);
    try {
      const p = new URLSearchParams(params);
      p.set('page', '1');
      p.set('page_size', '200');
      const all: any[] = [];
      let pg = 1;
      // fetch up to 2,000 rows matching the current filters
      while (pg <= 10) {
        p.set('page', String(pg));
        const res = (await api.get(`/audit-trail?${p.toString()}`)).data;
        all.push(...res.data);
        if (all.length >= res.total || res.data.length === 0) break;
        pg++;
      }
      const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const rows = [
        ['Date & Time', 'User', 'Role', 'Action', 'Module', 'Record ID', 'IP Address', 'Location', 'Location from', 'Details'],
        ...all.map((l) => [
          new Date(l.timestamp).toLocaleString('en-IN'),
          l.actor?.name,
          l.actor?.role,
          prettyAction(l.action),
          moduleName(l.entity_type),
          l.entity_id,
          l.ip_address,
          l.location,
          l.location_source === 'device' ? 'Shared by the user' : l.location_source === 'ip' ? 'IP address (approximate)' : '',
          l.details,
        ]),
      ];
      const blob = new Blob([rows.map((r) => r.map(esc).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `audit-trail-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(a.href);
    } finally {
      setExporting(false);
    }
  };

  const resetFilters = () => {
    setSearch('');
    setEntityType('ALL');
    setActorId('ALL');
    setFrom('');
    setTo('');
  };

  const selectCls =
    'text-xs rounded-lg border border-slate-300 py-1.5 px-2.5 bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <h1 className="text-[22px] font-semibold tracking-tight text-slate-900">Audit Trail</h1>
        <button
          type="button"
          onClick={exportCsv}
          disabled={exporting || total === 0}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold disabled:opacity-50 cursor-pointer"
        >
          <Download className="w-4 h-4" /> {exporting ? 'Exporting...' : 'Export CSV'}
        </button>
      </div>

      {/* Filters */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm flex flex-wrap items-end gap-3">
        <div className="relative w-full md:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search user, action, details, IP or place"
            className="w-full pl-9 pr-3 py-1.5 text-xs rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-slate-500 mb-1">Module</label>
          <select value={entityType} onChange={(e) => setEntityType(e.target.value)} className={selectCls}>
            <option value="ALL">All modules</option>
            {(data?.entity_types || []).map((t: string) => (
              <option key={t} value={t}>
                {moduleName(t)}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-slate-500 mb-1">User</label>
          <select value={actorId} onChange={(e) => setActorId(e.target.value)} className={selectCls}>
            <option value="ALL">All users</option>
            {(data?.actors || []).map((a: any) => (
              <option key={a.user_id} value={a.user_id}>
                {a.name} ({a.role})
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-slate-500 mb-1">From</label>
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={selectCls} />
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-slate-500 mb-1">To</label>
          <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className={selectCls} />
        </div>
        <button
          type="button"
          onClick={resetFilters}
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 text-xs text-slate-600 hover:bg-slate-50 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" /> Reset
        </button>
        <span className="ml-auto text-xs text-slate-500">
          {isFetching && !isLoading ? 'Updating… ' : ''}
          <strong>{total}</strong> events
        </span>
      </div>

      {/* Log table */}
      <ScrollTable className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-clip">
        <table className="w-full text-xs text-left min-w-[1120px]">
          <thead className="bg-slate-100 text-slate-700 font-semibold text-[11px]">
            <tr>
              <th className="py-2.5 px-4 w-44">Date & Time</th>
              <th className="py-2.5 px-3 w-48">User</th>
              <th className="py-2.5 px-3 w-52">Action</th>
              <th className="py-2.5 px-3 w-36">Module</th>
              <th className="py-2.5 px-3 w-56">IP address and location</th>
              <th className="py-2.5 px-3">Details</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {isLoading ? (
              <tr>
                <td colSpan={6} className="py-10 text-center text-slate-500">
                  Loading audit trail...
                </td>
              </tr>
            ) : logs.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-10 text-center text-slate-500">
                  No activity matches these filters.
                </td>
              </tr>
            ) : (
              logs.map((l) => (
                <tr key={l.log_id} className="align-top hover:bg-slate-50/70">
                  <td className="py-2.5 px-4 text-slate-600 whitespace-nowrap">
                    {new Date(l.timestamp).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="font-semibold text-slate-900">{l.actor?.name || `User #${l.actor_id}`}</div>
                    <div className="text-[11px] text-slate-400">{l.actor?.role}</div>
                  </td>
                  <td className="py-2.5 px-3">
                    <span className={`inline-block px-2 py-0.5 rounded border text-[11px] font-bold ${ACTION_STYLE(l.action)}`}>
                      {prettyAction(l.action)}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-slate-600">
                    {moduleName(l.entity_type)}
                    {l.entity_id ? <span className="text-slate-400"> #{l.entity_id}</span> : null}
                  </td>
                  <td className="py-2.5 px-3">
                    <WhereCell log={l} />
                  </td>
                  <td className="py-2.5 px-3 text-slate-700 leading-relaxed">{l.details || '—'}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </ScrollTable>

      {/* Pagination */}
      {pages > 1 && (
        <div className="flex items-center justify-end gap-2 text-xs">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => p - 1)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white disabled:opacity-40 cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" /> Prev
          </button>
          <span className="text-slate-600">
            Page <strong>{page}</strong> of {pages}
          </span>
          <button
            type="button"
            disabled={page >= pages}
            onClick={() => setPage((p) => p + 1)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white disabled:opacity-40 cursor-pointer"
          >
            Next <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
};

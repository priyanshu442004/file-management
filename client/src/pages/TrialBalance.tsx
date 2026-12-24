import React, { useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ChevronDown, Loader2, RefreshCw, Scale, Search, Upload } from 'lucide-react';
import api from '../services/api';
import { formatAmount } from '../utils/trialBalance';
import { TrialBalanceImport } from '../components/TrialBalanceImport';

type Line = {
  line_id: number;
  gl_code: string | null;
  gl_description: string | null;
  sch: string | null;
  group: string | null;
  sub_group: string | null;
  cur: number | null;
  prev: number | null;
  working_id: number | null;
  checklist: { ref: string; title: string } | null;
};
type Data = {
  engagement: { engagement_id: number; client: { client_name: string }; audit_type: { audit_name: string } };
  import: { file_name: string; cur_label: string; prev_label: string; imported_at: string; imported_by_name: string | null } | null;
  lines: Line[];
};
const sum = (ls: Line[], k: 'cur' | 'prev') => ls.reduce((n, l) => n + (l[k] || 0), 0);
const NONE = 'No group';

/** The trial balance in use for an engagement, on a page of its own. */
export const TrialBalance: React.FC = () => {
  const { engagementId } = useParams();
  const id = Number(engagementId);
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [link, setLink] = useState<'all' | 'linked' | 'unlinked'>('all');
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const [importing, setImporting] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const { data, isLoading, isError, refetch } = useQuery<Data>({
    queryKey: ['trialBalanceLines', id],
    queryFn: async () => (await api.get(`/engagements/${id}/trial-balance/lines`)).data.data,
  });

  const lines = data?.lines || [];
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return lines.filter(
      (l) =>
        (link === 'all' || (link === 'linked') === !!l.checklist) &&
        (!q || [l.gl_code, l.gl_description, l.sch, l.group, l.sub_group, l.checklist?.ref, l.checklist?.title].some((v) => v?.toLowerCase().includes(q)))
    );
  }, [lines, search, link]);
  const groups = useMemo(() => {
    const out = new Map<string, Line[]>();
    shown.forEach((l) => {
      const g = l.group || NONE;
      if (!out.has(g)) out.set(g, []);
      out.get(g)!.push(l);
    });
    return [...out];
  }, [shown]);

  const imp = data?.import;
  const back = (location.state as any)?.from || `/engagements/${id}/checklist`;
  const btn = 'inline-flex h-10 items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-[13px] font-semibold text-slate-700 hover:border-sheet-300 hover:text-sheet-700 cursor-pointer';
  const primary = 'inline-flex h-10 items-center gap-2 rounded-xl bg-sheet-600 px-4 text-[13px] font-semibold text-white hover:bg-sheet-700 cursor-pointer';
  const allClosed = groups.length > 0 && groups.every(([g]) => closed[g]);

  return (
    <div className="space-y-5">
      <button type="button" onClick={() => navigate(back)} className="inline-flex items-center gap-1.5 text-[13px] font-medium text-slate-600 hover:text-sheet-700 cursor-pointer">
        <ArrowLeft className="h-4 w-4" /> Back
      </button>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-[22px] font-semibold tracking-tight text-slate-900">Trial balance</h1>
          {data && (
            <p className="mt-1 text-[14px] text-slate-600">
              {data.engagement.client.client_name} · {data.engagement.audit_type.audit_name}
            </p>
          )}
        </div>
        {data && (
          <button type="button" onClick={() => setImporting(true)} className={imp ? btn : primary}>
            {imp ? <RefreshCw className="h-4 w-4" /> : <Upload className="h-4 w-4" />} {imp ? 'Change trial balance' : 'Import trial balance'}
          </button>
        )}
      </div>

      {notice && (
        <div role="status" className={`rounded-xl border px-4 py-2.5 text-[13px] ${notice.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-rose-200 bg-rose-50 text-rose-700'}`}>
          {notice.text}
        </div>
      )}

      {isLoading ? (
        <div className="flex items-center justify-center gap-2 py-24 text-[14px] text-slate-500">
          <Loader2 className="h-5 w-5 animate-spin text-sheet-600" /> Loading the trial balance
        </div>
      ) : isError ? (
        <div className="py-20 text-center text-[14px] text-slate-600">
          <p>The trial balance could not be loaded.</p>
          <button type="button" onClick={() => refetch()} className={`mt-4 ${btn}`}>
            Try again
          </button>
        </div>
      ) : !imp ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white py-20 text-center">
          <Scale className="mx-auto h-9 w-9 text-sheet-400" />
          <p className="mt-3 text-[16px] font-semibold text-slate-900">No trial balance is in use</p>
          <p className="mx-auto mt-1 max-w-sm text-[14px] text-slate-600">Upload one, or choose one that was uploaded before. It will show here and on the lead schedules.</p>
        </div>
      ) : (
        <>
          <div className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-5 sm:grid-cols-2 lg:grid-cols-4">
            {[
              ['File in use', imp.file_name, `Added ${new Date(imp.imported_at).toLocaleDateString('en-IN', { dateStyle: 'medium' })}${imp.imported_by_name ? ` by ${imp.imported_by_name}` : ''}`],
              ['Ledgers', lines.length.toLocaleString('en-IN'), `${lines.filter((l) => l.checklist).length.toLocaleString('en-IN')} linked to a checklist`],
              [`Total, ${imp.cur_label}`, formatAmount(sum(lines, 'cur')) || '0', ''],
              [`Total, ${imp.prev_label}`, formatAmount(sum(lines, 'prev')) || '0', ''],
            ].map(([k, v, s]) => (
              <div key={k} className="min-w-0">
                <div className="text-[13px] text-slate-500">{k}</div>
                <div className="mt-0.5 truncate text-[17px] font-semibold tabular-nums text-slate-900" title={v}>
                  {v}
                </div>
                {s && <div className="text-[12px] text-slate-500">{s}</div>}
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative w-full sm:w-80">
              <Search className="absolute left-3 top-3 h-4 w-4 text-slate-400" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search ledger, code, group or checklist"
                aria-label="Search the trial balance"
                className="h-10 w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-[14px] focus:border-sheet-500 focus:outline-none focus:ring-2 focus:ring-sheet-100"
              />
            </div>
            <select value={link} onChange={(e) => setLink(e.target.value as any)} aria-label="Checklist link" className="h-10 rounded-xl border border-slate-300 bg-white px-3 text-[14px] text-slate-700 cursor-pointer">
              <option value="all">All ledgers</option>
              <option value="linked">Linked to a checklist</option>
              <option value="unlinked">Not linked</option>
            </select>
            <button type="button" onClick={() => setClosed(allClosed ? {} : Object.fromEntries(groups.map(([g]) => [g, true])))} className={btn}>
              {allClosed ? 'Open all groups' : 'Close all groups'}
            </button>
            <span className="ml-auto text-[13px] text-slate-500">
              {shown.length.toLocaleString('en-IN')} of {lines.length.toLocaleString('en-IN')} ledgers
            </span>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
            <table className="w-full min-w-[820px] text-[13px]">
              <thead>
                <tr className="bg-sheet-600 text-left text-white">
                  <th className="w-36 px-4 py-2.5 font-semibold">GL code</th>
                  <th className="px-3 py-2.5 font-semibold">Ledger</th>
                  <th className="px-3 py-2.5 font-semibold">Sub group</th>
                  <th className="px-3 py-2.5 font-semibold">Checklist</th>
                  <th className="whitespace-nowrap px-3 py-2.5 text-right font-semibold">{imp.cur_label}</th>
                  <th className="whitespace-nowrap px-4 py-2.5 text-right font-semibold">{imp.prev_label}</th>
                </tr>
              </thead>
              {groups.map(([g, ls]) => (
                <tbody key={g}>
                  <tr className="border-t border-slate-200 bg-sheet-50">
                    <td colSpan={4} className="px-3 py-1">
                      <button type="button" aria-expanded={!closed[g]} onClick={() => setClosed((c) => ({ ...c, [g]: !c[g] }))} className="flex w-full items-center gap-2 py-1 text-left font-semibold text-slate-900 cursor-pointer">
                        <ChevronDown className={`h-4 w-4 text-sheet-600 transition-transform ${closed[g] ? '-rotate-90' : ''}`} />
                        {g} <span className="font-normal text-slate-500">{ls.length}</span>
                      </button>
                    </td>
                    <td className="whitespace-nowrap px-3 py-1 text-right font-semibold tabular-nums text-slate-900">{formatAmount(sum(ls, 'cur')) || '0'}</td>
                    <td className="whitespace-nowrap px-4 py-1 text-right font-semibold tabular-nums text-slate-700">{formatAmount(sum(ls, 'prev')) || '0'}</td>
                  </tr>
                  {!closed[g] &&
                    ls.map((l) => (
                      <tr key={l.line_id} className="border-t border-slate-100 align-top hover:bg-slate-50">
                        <td className="break-words px-4 py-2 text-slate-500">{l.gl_code}</td>
                        <td className="px-3 py-2 text-slate-900">{l.gl_description}</td>
                        <td className="px-3 py-2 text-slate-600">{l.sub_group}</td>
                        <td className="px-3 py-2">
                          {l.checklist ? (
                            <Link to={`/engagements/${id}/checklist/${l.working_id}`} className="text-sheet-700 hover:underline">
                              {l.checklist.ref} {l.checklist.title}
                            </Link>
                          ) : (
                            <span className="text-slate-400">Not linked</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-slate-900">{formatAmount(l.cur)}</td>
                        <td className="whitespace-nowrap px-4 py-2 text-right tabular-nums text-slate-600">{formatAmount(l.prev)}</td>
                      </tr>
                    ))}
                </tbody>
              ))}
              {!shown.length && (
                <tbody>
                  <tr>
                    <td colSpan={6} className="py-14 text-center text-slate-500">
                      No ledger matches. Change the search or the filter.
                    </td>
                  </tr>
                </tbody>
              )}
              {shown.length > 0 && (
                <tfoot>
                  <tr className="border-t-2 border-sheet-600 font-semibold text-slate-900">
                    <td colSpan={4} className="px-4 py-2.5">
                      {shown.length === lines.length ? 'Total' : 'Total of the ledgers shown'}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">{formatAmount(sum(shown, 'cur')) || '0'}</td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums">{formatAmount(sum(shown, 'prev')) || '0'}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </>
      )}

      {importing && (
        <TrialBalanceImport
          engagementId={id}
          onClose={() => setImporting(false)}
          onImported={(text) => {
            setImporting(false);
            setNotice({ ok: true, text });
            queryClient.invalidateQueries();
          }}
          onError={(text) => setNotice({ ok: false, text })}
        />
      )}
    </div>
  );
};

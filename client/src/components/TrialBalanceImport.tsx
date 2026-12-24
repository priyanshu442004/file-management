import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Upload, Loader2, Scale, CheckCircle2, AlertTriangle, Link2, FileSpreadsheet, Plus, Search, Trash2, ArrowLeft, History } from 'lucide-react';
import api from '../services/api';
import { parseTrialBalance, formatAmount, ParsedTb, TbLine } from '../utils/trialBalance';
import { ConfirmDialog } from './ContextMenu';

/**
 * Import Trial Balance: choose one that was uploaded before or upload a new file, check which
 * checklist each TB group goes to, then use it for the engagement.
 * The group's lines then show on that checklist's lead schedule.
 */

type RowOpt = { working_id: number; ref: string; title: string; category: string; hidden: boolean; leads: { sub_id: number; description: string }[] };
type Suggestion = { group: string; working_id: number | null; score: number | null; remembered: boolean };

type StoredTb = {
  file_id: number;
  file_name: string;
  cur_label: string;
  prev_label: string;
  line_count: number;
  total_cur: number | null;
  total_prev: number | null;
  uploaded_at: string;
  uploaded_by_name: string | null;
  client_name: string | null;
  audit_name: string | null;
  same_client: boolean;
  in_use: boolean;
  used_by: { engagement_id: number; client_name: string }[];
  can_delete: boolean;
};

export const TrialBalanceImport: React.FC<{
  engagementId: number;
  onClose: () => void;
  onImported: (msg: string) => void;
  onError: (msg: string) => void;
}> = ({ engagementId, onClose, onImported, onError }) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; file_id?: number } | null>(null);
  const [stored, setStored] = useState<StoredTb[] | null>(null);
  const [listError, setListError] = useState(false);
  const [scope, setScope] = useState<'client' | 'all'>('client');
  const [find, setFind] = useState('');
  const [opening, setOpening] = useState<number | null>(null);
  const [toDelete, setToDelete] = useState<StoredTb | null>(null);
  const [tb, setTb] = useState<ParsedTb | null>(null);
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const [rows, setRows] = useState<RowOpt[]>([]);
  const [map, setMap] = useState<Record<string, number | null>>({});
  const [auto, setAuto] = useState<Record<string, 'suggested' | 'remembered' | null>>({});
  const [previous, setPrevious] = useState<{ file_name: string; imported_at: string } | null>(null);
  const [filter, setFilter] = useState('');
  const [saving, setSaving] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  const loadList = async () => {
    setListError(false);
    try {
      const list = (await api.get(`/trial-balances?engagement_id=${engagementId}`)).data.data as StoredTb[];
      setStored(list);
      if (!list.some((x) => x.same_client)) setScope('all');
    } catch {
      setListError(true);
    }
  };
  useEffect(() => {
    loadList();
  }, [engagementId]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Second step: where each group goes. */
  const review = async (parsed: ParsedTb, f: { name: string; file_id?: number }) => {
    const res = (await api.post(`/engagements/${engagementId}/trial-balance/preview`, { groups: parsed.groups.map((g) => g.group) })).data.data;
    const m: Record<string, number | null> = {};
    const a: Record<string, 'suggested' | 'remembered' | null> = {};
    (res.suggestions as Suggestion[]).forEach((s) => {
      m[s.group] = s.working_id;
      a[s.group] = s.working_id ? (s.remembered ? 'remembered' : 'suggested') : null;
    });
    setRows(res.rows);
    setPrevious(res.previous);
    setMap(m);
    setAuto(a);
    setFilter('');
    setTb(parsed);
    setFile(f);
  };
  const pick = async (f: File) => {
    setReading(true);
    setReadError(null);
    try {
      await review(await parseTrialBalance(f), { name: f.name });
    } catch (e: any) {
      setReadError(e?.response?.data?.error || e?.message || 'Could not read that file.');
    } finally {
      setReading(false);
    }
  };
  const useStored = async (x: StoredTb) => {
    setOpening(x.file_id);
    setReadError(null);
    try {
      const d = (await api.get(`/trial-balances/${x.file_id}`)).data.data;
      const lines: TbLine[] = (d.lines as any[]).map((l) => ({ ...l, group: l.group || '' }));
      const by = new Map<string, { group: string; lines: number; cur: number; prev: number }>();
      lines.forEach((l) => {
        const g = by.get(l.group) || { group: l.group, lines: 0, cur: 0, prev: 0 };
        g.lines += 1;
        g.cur += l.cur || 0;
        g.prev += l.prev || 0;
        by.set(l.group, g);
      });
      await review({ cur_label: d.cur_label, prev_label: d.prev_label, lines, groups: [...by.values()] }, { name: d.file_name, file_id: d.file_id });
    } catch (e: any) {
      setReadError(e?.response?.data?.error || 'Could not open that trial balance.');
    } finally {
      setOpening(null);
    }
  };
  const removeStored = async (x: StoredTb) => {
    setToDelete(null);
    try {
      await api.delete(`/trial-balances/${x.file_id}`);
      setStored((l) => l && l.filter((y) => y.file_id !== x.file_id));
    } catch (e: any) {
      setReadError(e?.response?.data?.error || 'Could not delete that trial balance.');
    }
  };
  const mineCount = (stored || []).filter((x) => x.same_client).length;
  const listed = (stored || []).filter(
    (x) => (scope === 'all' || x.same_client) && (!find.trim() || [x.file_name, x.client_name, x.audit_name, x.cur_label, x.prev_label, x.uploaded_by_name].some((v) => v?.toLowerCase().includes(find.trim().toLowerCase())))
  );

  const byId = useMemo(() => new Map(rows.map((r) => [r.working_id, r])), [rows]);
  const categories = useMemo(() => {
    const out: { name: string; rows: RowOpt[] }[] = [];
    rows.forEach((r) => {
      const same = out.find((c) => c.name === r.category);
      if (same) same.rows.push(r);
      else out.push({ name: r.category, rows: [r] });
    });
    return out;
  }, [rows]);
  const groups = tb?.groups || [];
  const shown = groups.filter((g) => !filter || g.group.toLowerCase().includes(filter.toLowerCase()) || (map[g.group] && byId.get(map[g.group]!)?.title.toLowerCase().includes(filter.toLowerCase())));
  const linked = groups.filter((g) => map[g.group]).length;
  const linkedLines = groups.filter((g) => map[g.group]).reduce((n, g) => n + g.lines, 0);

  const doImport = async () => {
    if (!tb || !file) return;
    setSaving(true);
    try {
      const res = (
        await api.post(`/engagements/${engagementId}/trial-balance`, {
          mapping: map,
          ...(file.file_id ? { file_id: file.file_id } : { file_name: file.name, cur_label: tb.cur_label, prev_label: tb.prev_label, lines: tb.lines }),
        })
      ).data.data;
      onImported(`Trial balance in use: ${res.lines} lines, ${res.linked} linked to checklists.${res.leads_created ? ` ${res.leads_created} lead ${res.leads_created === 1 ? 'schedule' : 'schedules'} created.` : ''}`);
    } catch (e: any) {
      onError(e?.response?.data?.error || 'Could not import the trial balance.');
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-6">
      <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-[1px]" onClick={() => !saving && onClose()} />
      <div role="dialog" aria-modal="true" aria-label="Import trial balance" className="relative w-full max-w-6xl h-[88vh] bg-white rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        <div className="shrink-0 flex items-center gap-3 px-5 py-4 border-b border-slate-200">
          <span className="w-9 h-9 rounded-xl bg-sheet-50 text-sheet-600 flex items-center justify-center">
            <Scale className="w-5 h-5" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-[17px] font-semibold text-slate-900">Import trial balance</h2>
            <p className="text-xs text-slate-500">
              {tb ? 'Check where each group goes, then use it for this engagement.' : 'Choose one uploaded before, or upload a new file.'}
            </p>
          </div>
          <button type="button" onClick={onClose} disabled={saving} aria-label="Close" className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        {!tb ? (
          <div className="flex min-h-0 flex-1 flex-col p-5">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                const f = e.dataTransfer.files?.[0];
                if (f) pick(f);
              }}
              className={`shrink-0 flex flex-wrap items-center gap-4 rounded-2xl border-2 border-dashed px-5 py-4 transition-colors ${dragOver ? 'border-sheet-500 bg-sheet-50' : 'border-slate-300 bg-slate-50'}`}
            >
              <FileSpreadsheet className="h-8 w-8 shrink-0 text-sheet-500" />
              <div className="min-w-[220px] flex-1">
                <p className="text-[14px] font-semibold text-slate-900">Upload a new trial balance</p>
                <p className="mt-0.5 text-[13px] text-slate-600">
                  Drop an Excel or CSV file here. It needs a header row with a Group column, and the last two columns are read as the figures (for example FY 26-27 and FY 25-26).
                </p>
              </div>
              <button
                type="button"
                disabled={reading}
                onClick={() => fileRef.current?.click()}
                className="inline-flex h-10 items-center gap-2 rounded-xl bg-sheet-600 px-4 text-[13px] font-semibold text-white hover:bg-sheet-700 disabled:opacity-70 cursor-pointer"
              >
                {reading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />} {reading ? 'Reading the file' : 'Choose file'}
              </button>
            </div>
            {readError && (
              <div className="mt-3 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-px" /> {readError}
              </div>
            )}
            <div className="mt-5 flex shrink-0 flex-wrap items-center gap-3">
              <h3 className="inline-flex items-center gap-2 text-[15px] font-semibold text-slate-900">
                <History className="h-4 w-4 text-sheet-600" /> Uploaded so far
              </h3>
              <div role="tablist" aria-label="Which trial balances" className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5">
                {(
                  [
                    ['client', `This client (${mineCount})`],
                    ['all', `All clients (${stored?.length || 0})`],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    role="tab"
                    aria-selected={scope === k}
                    onClick={() => setScope(k)}
                    className={`h-8 rounded-[10px] px-3 text-[13px] font-medium transition-colors cursor-pointer ${scope === k ? 'bg-white text-sheet-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="relative ml-auto w-full sm:w-64">
                <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Search file, client or year" aria-label="Search trial balances" className="h-9 w-full rounded-xl border border-slate-300 pl-9 pr-3 text-[13px] focus:border-sheet-500 focus:outline-none focus:ring-2 focus:ring-sheet-100" />
              </div>
            </div>
            <div className="mt-3 min-h-0 flex-1 overflow-y-auto pr-1">
              {listError ? (
                <div className="py-14 text-center text-[14px] text-slate-600">
                  The list could not be loaded.{' '}
                  <button type="button" onClick={loadList} className="font-semibold text-sheet-700 hover:underline cursor-pointer">
                    Try again
                  </button>
                </div>
              ) : !stored ? (
                <div className="flex items-center justify-center gap-2 py-14 text-[14px] text-slate-500">
                  <Loader2 className="h-4 w-4 animate-spin" /> Loading
                </div>
              ) : !listed.length ? (
                <div className="py-14 text-center text-[14px] text-slate-600">{stored.length && (find || scope === 'client') ? 'No trial balance matches here. Try All clients or another search.' : 'No trial balance has been uploaded yet.'}</div>
              ) : (
                <ul className="grid gap-3 md:grid-cols-2">
                  {listed.map((x) => (
                    <li key={x.file_id} className={`flex flex-col rounded-2xl border p-4 transition-colors ${x.in_use ? 'border-sheet-400 bg-sheet-50' : 'border-slate-200 hover:border-sheet-300'}`}>
                      <div className="flex items-start gap-3">
                        <FileSpreadsheet className="mt-0.5 h-5 w-5 shrink-0 text-sheet-600" />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[14px] font-semibold text-slate-900" title={x.file_name}>
                            {x.file_name}
                          </div>
                          <div className="truncate text-[13px] text-slate-600" title={[x.client_name, x.audit_name].filter(Boolean).join(' · ')}>
                            {[x.client_name, x.audit_name].filter(Boolean).join(' · ') || 'Client no longer exists'}
                          </div>
                        </div>
                        {x.in_use && (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-sheet-600 px-2.5 py-1 text-[12px] font-semibold text-white">
                            <CheckCircle2 className="h-3.5 w-3.5" /> In use
                          </span>
                        )}
                      </div>
                      <dl className="mt-3 grid grid-cols-3 gap-2 text-[13px]">
                        {[
                          ['Ledgers', x.line_count.toLocaleString('en-IN')],
                          [x.cur_label, formatAmount(x.total_cur) || '0'],
                          [x.prev_label, formatAmount(x.total_prev) || '0'],
                        ].map(([k, v], i) => (
                          <div key={i} className="min-w-0">
                            <dt className="truncate text-[12px] text-slate-500" title={k}>
                              {k}
                            </dt>
                            <dd className="truncate font-medium tabular-nums text-slate-800" title={v}>
                              {v}
                            </dd>
                          </div>
                        ))}
                      </dl>
                      <div className="mt-3 flex items-center gap-2 border-t border-slate-200 pt-3">
                        <div className="min-w-0 flex-1 text-[12px] text-slate-500">
                          {new Date(x.uploaded_at).toLocaleDateString('en-IN', { dateStyle: 'medium' })}
                          {x.uploaded_by_name && ` by ${x.uploaded_by_name}`}
                          {x.used_by.length > 0 && <div>{x.used_by.length === 1 ? 'Used in 1 engagement' : `Used in ${x.used_by.length} engagements`}</div>}
                        </div>
                        {x.can_delete && !x.used_by.length && (
                          <button type="button" onClick={() => setToDelete(x)} aria-label={`Delete ${x.file_name}`} title="Delete from the list" className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer">
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={opening !== null || reading}
                          onClick={() => useStored(x)}
                          className={`inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-[13px] font-semibold disabled:opacity-60 cursor-pointer ${x.in_use ? 'border border-sheet-300 bg-white text-sheet-700 hover:bg-sheet-50' : 'bg-sheet-600 text-white hover:bg-sheet-700'}`}
                        >
                          {opening === x.file_id && <Loader2 className="h-3.5 w-3.5 animate-spin" />} {x.in_use ? 'Review links' : 'Use this'}
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <ConfirmDialog
              open={!!toDelete}
              title="Delete this trial balance?"
              message={toDelete ? `“${toDelete.file_name}” will be removed from the list for everyone. This cannot be undone.` : ''}
              confirmLabel="Delete"
              danger
              onCancel={() => setToDelete(null)}
              onConfirm={() => toDelete && removeStored(toDelete)}
            />
            <input
              ref={fileRef}
              type="file"
              accept=".xlsx,.xlsm,.csv,.tsv,.txt"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) pick(f);
              }}
            />
          </div>
        ) : (
          <>
            <div className="shrink-0 px-5 py-3 flex flex-wrap items-center gap-x-4 gap-y-2 bg-slate-50 border-b border-slate-200 text-xs">
              <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
                <FileSpreadsheet className="w-4 h-4 text-sheet-600" /> {file?.name}
              </span>
              <span className="text-slate-500">
                {tb.lines.length} lines · {groups.length} groups · figures: <strong>{tb.cur_label}</strong> and <strong>{tb.prev_label}</strong>
              </span>
              <span className={`inline-flex items-center gap-1 font-semibold ${linked === groups.length ? 'text-emerald-700' : 'text-amber-700'}`}>
                <Link2 className="w-3.5 h-3.5" /> {linked} of {groups.length} groups linked ({linkedLines} lines)
              </span>
              <button type="button" onClick={() => { setTb(null); setFile(null); }} className="ml-auto inline-flex items-center gap-1 text-sheet-700 font-semibold hover:underline cursor-pointer">
                <ArrowLeft className="h-3.5 w-3.5" /> Choose another
              </button>
            </div>
            {previous && (
              <div className="shrink-0 mx-5 mt-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-800">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-px" />
                This replaces the trial balance imported earlier ({previous.file_name}, {new Date(previous.imported_at).toLocaleDateString('en-IN', { dateStyle: 'medium' })}). Links you chose then are kept.
              </div>
            )}
            <div className="shrink-0 px-5 pt-3">
              <div className="relative max-w-xs">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
                <input
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  placeholder="Find a group or checklist..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-blue-100 focus:border-blue-300"
                />
              </div>
            </div>
            <div className="flex-1 min-h-0 overflow-auto px-5 py-3">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-white z-10">
                  <tr className="text-left text-[12px] text-slate-500 border-b border-slate-200">
                    <th className="py-2 pr-3 font-semibold">Group in the trial balance</th>
                    <th className="py-2 px-3 font-semibold text-right whitespace-nowrap">{tb.cur_label}</th>
                    <th className="py-2 px-3 font-semibold text-right whitespace-nowrap">{tb.prev_label}</th>
                    <th className="py-2 px-3 font-semibold min-w-[260px]">Goes to checklist</th>
                    <th className="py-2 pl-3 font-semibold min-w-[180px]">Shows on</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((g) => {
                    const wid = map[g.group] ?? null;
                    const row = wid ? byId.get(wid) : undefined;
                    return (
                      <tr key={g.group || '(none)'} className="border-b border-slate-100 align-top">
                        <td className="py-2 pr-3">
                          <div className="font-semibold text-slate-800">{g.group || <span className="italic text-slate-400">(no group)</span>}</div>
                          <div className="text-[12px] text-slate-400">
                            {g.lines} {g.lines === 1 ? 'line' : 'lines'}
                          </div>
                        </td>
                        <td className="py-2 px-3 text-right tabular-nums text-slate-700 whitespace-nowrap">{formatAmount(g.cur)}</td>
                        <td className="py-2 px-3 text-right tabular-nums text-slate-500 whitespace-nowrap">{formatAmount(g.prev)}</td>
                        <td className="py-2 px-3">
                          <select
                            value={wid ?? ''}
                            aria-label={`Checklist for ${g.group || 'lines without a group'}`}
                            onChange={(e) => {
                              const v = e.target.value ? Number(e.target.value) : null;
                              setMap((m) => ({ ...m, [g.group]: v }));
                              setAuto((a) => ({ ...a, [g.group]: null }));
                            }}
                            className={`w-full rounded-lg border px-2 py-1.5 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-blue-100 ${
                              wid ? 'border-slate-200 text-slate-800' : 'border-amber-300 text-amber-800 bg-amber-50/50'
                            }`}
                          >
                            <option value="">Not linked</option>
                            {categories.map((c) => (
                              <optgroup key={c.name} label={c.name}>
                                {c.rows.map((r) => (
                                  <option key={r.working_id} value={r.working_id}>
                                    {r.ref} · {r.title}
                                    {r.hidden ? ' (hidden)' : ''}
                                  </option>
                                ))}
                              </optgroup>
                            ))}
                          </select>
                          {auto[g.group] && (
                            <div className="mt-0.5 text-[11px] text-slate-400">{auto[g.group] === 'remembered' ? 'As linked last time' : 'Suggested from the names'}</div>
                          )}
                        </td>
                        <td className="py-2 pl-3">
                          {!row ? (
                            <span className="text-[12px] text-slate-400">—</span>
                          ) : row.leads.length ? (
                            <span className="inline-flex items-start gap-1 text-[12px] text-emerald-700">
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-px" />
                              <span>{row.leads.map((l) => l.description).join(', ')}</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-start gap-1 text-[12px] text-blue-700" title="This checklist has no lead schedule yet">
                              <Plus className="w-3.5 h-3.5 shrink-0 mt-px" />
                              New lead schedule
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="shrink-0 flex items-center justify-between gap-3 px-5 py-3 border-t border-slate-200 bg-slate-50">
              <span className="text-[12px] text-slate-500">Groups left as “Not linked” are kept with the trial balance but don’t show on any checklist.</span>
              <div className="flex items-center gap-2">
                <button type="button" onClick={onClose} disabled={saving} className="px-4 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer">
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={doImport}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-sheet-600 text-white text-xs font-bold hover:bg-sheet-700 disabled:opacity-60 cursor-pointer"
                >
                  {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />} Use this trial balance
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body
  );
};

export default TrialBalanceImport;

import React, { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Upload, Loader2, Scale, CheckCircle2, AlertTriangle, Link2, FileSpreadsheet, Plus, Search } from 'lucide-react';
import api from '../services/api';
import { parseTrialBalance, formatAmount, ParsedTb } from '../utils/trialBalance';

/**
 * Import Trial Balance: pick the file, check which checklist each TB group goes to, import.
 * The group's lines then show on that checklist's lead schedule.
 */

type RowOpt = { working_id: number; ref: string; title: string; category: string; hidden: boolean; leads: { sub_id: number; description: string }[] };
type Suggestion = { group: string; working_id: number | null; score: number | null; remembered: boolean };

export const TrialBalanceImport: React.FC<{
  engagementId: number;
  onClose: () => void;
  onImported: (msg: string) => void;
  onError: (msg: string) => void;
}> = ({ engagementId, onClose, onImported, onError }) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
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

  const pick = async (f: File) => {
    setReading(true);
    setReadError(null);
    try {
      const parsed = await parseTrialBalance(f);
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
      setTb(parsed);
      setFile(f);
    } catch (e: any) {
      setReadError(e?.response?.data?.error || e?.message || 'Could not read that file.');
    } finally {
      setReading(false);
    }
  };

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
          file_name: file.name,
          cur_label: tb.cur_label,
          prev_label: tb.prev_label,
          mapping: map,
          lines: tb.lines,
        })
      ).data.data;
      onImported(`Trial balance imported: ${res.lines} lines, ${res.linked} linked to checklists.${res.leads_created ? ` ${res.leads_created} lead ${res.leads_created === 1 ? 'schedule' : 'schedules'} created.` : ''}`);
    } catch (e: any) {
      onError(e?.response?.data?.error || 'Could not import the trial balance.');
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-6">
      <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-[1px]" onClick={() => !saving && onClose()} />
      <div role="dialog" aria-modal="true" aria-label="Import trial balance" className="relative w-full max-w-5xl max-h-[92vh] bg-white rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        <div className="shrink-0 flex items-center gap-3 px-5 py-4 border-b border-slate-200">
          <span className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
            <Scale className="w-5 h-5" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-bold text-slate-900">Import trial balance</h2>
            <p className="text-xs text-slate-500">
              {tb ? 'Check where each group goes, then import.' : 'Excel or CSV. Figures go to the lead schedule of the matching checklist.'}
            </p>
          </div>
          <button type="button" onClick={onClose} disabled={saving} aria-label="Close" className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        {!tb ? (
          <div className="p-5">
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
              className={`rounded-2xl border-2 border-dashed px-6 py-10 text-center transition ${dragOver ? 'border-blue-400 bg-blue-50' : 'border-slate-200 bg-slate-50/60'}`}
            >
              {reading ? (
                <div className="inline-flex items-center gap-2 text-sm text-slate-600">
                  <Loader2 className="w-5 h-5 animate-spin text-blue-600" /> Reading the trial balance...
                </div>
              ) : (
                <>
                  <FileSpreadsheet className="mx-auto w-10 h-10 text-blue-400" />
                  <p className="mt-3 text-sm font-semibold text-slate-700">Drop the trial balance here, or</p>
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    className="mt-3 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-bold hover:bg-blue-700 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" /> Choose file
                  </button>
                  <p className="mt-4 text-[12px] text-slate-500 max-w-md mx-auto">
                    The file needs a header row with a <strong>Group</strong> column. The <strong>last two columns</strong> are taken as the figures (for example FY 26-27 and FY 25-26).
                  </p>
                </>
              )}
            </div>
            {readError && (
              <div className="mt-3 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-px" /> {readError}
              </div>
            )}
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
                <FileSpreadsheet className="w-4 h-4 text-emerald-600" /> {file?.name}
              </span>
              <span className="text-slate-500">
                {tb.lines.length} lines · {groups.length} groups · figures: <strong>{tb.cur_label}</strong> and <strong>{tb.prev_label}</strong>
              </span>
              <span className={`inline-flex items-center gap-1 font-semibold ${linked === groups.length ? 'text-emerald-700' : 'text-amber-700'}`}>
                <Link2 className="w-3.5 h-3.5" /> {linked} of {groups.length} groups linked ({linkedLines} lines)
              </span>
              <button type="button" onClick={() => { setTb(null); setFile(null); }} className="ml-auto text-blue-700 font-semibold hover:underline cursor-pointer">
                Choose another file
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
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-bold hover:bg-blue-700 disabled:opacity-60 cursor-pointer"
                >
                  {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />} Import {tb.lines.length} lines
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

import React, { useMemo, useState } from 'react';
import { Scale, ChevronDown, FileSpreadsheet } from 'lucide-react';
import { formatAmount } from '../utils/trialBalance';

/** Trial balance lines of one checklist row, by the lead schedule they show on. */

export type TbLineView = {
  line_id: number;
  gl_code: string | null;
  gl_description: string | null;
  sch: string | null;
  group: string | null;
  sub_group: string | null;
  cur: number | null;
  prev: number | null;
  lead_sub_id: number | null;
};
export type WorkingItemTb = {
  file_name: string;
  cur_label: string;
  prev_label: string;
  imported_at: string;
  leads: { sub_id: number; description: string }[];
  lines: TbLineView[];
};

const sum = (ls: TbLineView[], k: 'cur' | 'prev') => ls.reduce((n, l) => n + (l[k] || 0), 0);

/** Sheet rows for a lead schedule workbook: one row per TB line, then the total. */
export const tbSheetRows = (tb: WorkingItemTb, subId: number): (string | number | null)[][] | null => {
  const lines = tb.lines.filter((l) => l.lead_sub_id === subId);
  if (!lines.length) return null;
  return [
    ['GL Code', 'GL Description', 'Group', 'Sub-Group', tb.cur_label, tb.prev_label],
    ...lines.map((l) => [l.gl_code, l.gl_description, l.group, l.sub_group, l.cur, l.prev]),
    ['', 'Total', '', '', sum(lines, 'cur'), sum(lines, 'prev')],
  ];
};

export const TrialBalancePanel: React.FC<{ tb: WorkingItemTb; onOpenLead?: (subId: number) => void }> = ({ tb, onOpenLead }) => {
  const [open, setOpen] = useState(false);
  const sections = useMemo(() => {
    const out: { lead: { sub_id: number; description: string } | null; lines: TbLineView[] }[] = [];
    for (const l of tb.leads) out.push({ lead: l, lines: tb.lines.filter((x) => x.lead_sub_id === l.sub_id) });
    const rest = tb.lines.filter((x) => !x.lead_sub_id || !tb.leads.some((l) => l.sub_id === x.lead_sub_id));
    if (rest.length) out.push({ lead: null, lines: rest });
    return out.filter((s) => s.lines.length);
  }, [tb]);
  if (!tb.lines.length) return null;

  return (
    <div className="mx-3 sm:mx-4 my-3 rounded-xl border border-indigo-100 bg-indigo-50/40">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="w-full flex flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2.5 text-left cursor-pointer">
        <span className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-800">
          <Scale className="w-4 h-4" /> Trial balance
        </span>
        <span className="text-[11px] text-slate-500">
          {tb.lines.length} {tb.lines.length === 1 ? 'line' : 'lines'} from {tb.file_name}
        </span>
        <span className="text-[11px] font-semibold text-slate-700 tabular-nums">
          {tb.cur_label}: {formatAmount(sum(tb.lines, 'cur'))}
        </span>
        <span className="text-[11px] text-slate-500 tabular-nums">
          {tb.prev_label}: {formatAmount(sum(tb.lines, 'prev'))}
        </span>
        <ChevronDown className={`ml-auto w-4 h-4 text-indigo-700 transition ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="px-3.5 pb-3 space-y-3">
          {sections.map((s, i) => (
            <div key={i} className="rounded-lg border border-slate-200 bg-white overflow-hidden">
              <div className="flex items-center gap-2 px-3 py-1.5 bg-slate-50 border-b border-slate-200 text-[11px]">
                {s.lead ? (
                  <>
                    <span className="text-slate-500">Shows on</span>
                    <button
                      type="button"
                      onClick={() => onOpenLead?.(s.lead!.sub_id)}
                      className="inline-flex items-center gap-1 font-semibold text-emerald-700 hover:underline cursor-pointer"
                      title="Open the lead schedule (the figures are on its Trial Balance sheet)"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" /> {s.lead.description}
                    </button>
                  </>
                ) : (
                  <span className="text-amber-700 font-semibold">This checklist has no lead schedule, so these lines show here only</span>
                )}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-[12px]">
                  <thead>
                    <tr className="text-left text-[10px] uppercase tracking-wide text-slate-400 border-b border-slate-100">
                      <th className="py-1.5 px-3 font-semibold">GL Code</th>
                      <th className="py-1.5 px-3 font-semibold">GL Description</th>
                      <th className="py-1.5 px-3 font-semibold">Group / Sub-group</th>
                      <th className="py-1.5 px-3 font-semibold text-right whitespace-nowrap">{tb.cur_label}</th>
                      <th className="py-1.5 px-3 font-semibold text-right whitespace-nowrap">{tb.prev_label}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.lines.map((l) => (
                      <tr key={l.line_id} className="border-b border-slate-50">
                        <td className="py-1.5 px-3 font-mono text-[11px] text-slate-500 whitespace-nowrap">{l.gl_code}</td>
                        <td className="py-1.5 px-3 text-slate-800">{l.gl_description}</td>
                        <td className="py-1.5 px-3 text-slate-500">
                          {l.group}
                          {l.sub_group ? <span className="text-slate-400"> · {l.sub_group}</span> : null}
                        </td>
                        <td className="py-1.5 px-3 text-right tabular-nums text-slate-800 whitespace-nowrap">{formatAmount(l.cur)}</td>
                        <td className="py-1.5 px-3 text-right tabular-nums text-slate-500 whitespace-nowrap">{formatAmount(l.prev)}</td>
                      </tr>
                    ))}
                    <tr className="bg-slate-50 font-bold">
                      <td className="py-1.5 px-3" />
                      <td className="py-1.5 px-3 text-slate-700">Total</td>
                      <td className="py-1.5 px-3" />
                      <td className="py-1.5 px-3 text-right tabular-nums text-slate-900 whitespace-nowrap">{formatAmount(sum(s.lines, 'cur'))}</td>
                      <td className="py-1.5 px-3 text-right tabular-nums text-slate-600 whitespace-nowrap">{formatAmount(sum(s.lines, 'prev'))}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

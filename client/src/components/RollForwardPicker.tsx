import React, { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, History, Loader2, Search } from 'lucide-react';
import api from '../services/api';

/**
 * Roll forward: a new engagement starts from the checklists of an earlier one. Only whole
 * checklists are ticked; everything under them comes along, without the values filled in.
 */
export type RollForward = { engagement_id: number; working_ids: number[] };
type Item = { working_id: number; ref: string; title: string; hidden: boolean; sub_count: number };
type Source = { engagement_id: number; client_name: string; audit_name: string; audit_type_id: number; headings: { name: string; hidden: boolean; checklists: Item[] }[] };

const period = (e: any) => {
  const y = (d?: string | null) => (d ? new Date(d).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' }) : '');
  return e.period_from || e.period_to ? `${y(e.period_from)} to ${y(e.period_to)}` : `started ${y(e.start_date)}`;
};

/** Tick box that can also show "some of them". */
const Tick: React.FC<{ checked: boolean; some?: boolean; onChange: () => void; label: string }> = ({ checked, some, onChange, label }) => (
  <input
    type="checkbox"
    aria-label={label}
    checked={checked}
    ref={(el) => {
      if (el) el.indeterminate = !checked && !!some;
    }}
    onChange={onChange}
    className="h-4 w-4 shrink-0 accent-[#0070C0] cursor-pointer"
  />
);

export const RollForwardPicker: React.FC<{
  engagements: any[];
  clientId: string;
  auditTypeId: string;
  value: RollForward | null;
  onChange: (v: RollForward | null) => void;
}> = ({ engagements, clientId, auditTypeId, value, onChange }) => {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [filter, setFilter] = useState('');
  const srcId = value?.engagement_id || 0;
  const { data: src, isLoading, isError, refetch } = useQuery<Source>({
    queryKey: ['rollForwardSource', srcId],
    queryFn: async () => (await api.get(`/engagements/${srcId}/roll-forward`)).data.data,
    enabled: !!srcId,
  });

  const mine = engagements.filter((e) => String(e.client_id) === clientId);
  const others = engagements.filter((e) => String(e.client_id) !== clientId);
  const option = (e: any) => (
    <option key={e.engagement_id} value={e.engagement_id}>
      {e.client?.client_name} · {e.audit_type?.audit_name} · {period(e)}
    </option>
  );

  const all = useMemo(() => (src?.headings || []).flatMap((h) => h.checklists), [src]);
  const chosen = useMemo(() => new Set(value?.working_ids || []), [value]);
  const set = (ids: Set<number>) => srcId && onChange({ engagement_id: srcId, working_ids: all.map((c) => c.working_id).filter((id) => ids.has(id)) });
  const toggle = (items: Item[]) => {
    const next = new Set(chosen);
    const on = items.every((c) => next.has(c.working_id));
    items.forEach((c) => (on ? next.delete(c.working_id) : next.add(c.working_id)));
    set(next);
  };
  // Everything is ticked to begin with: rolling the whole file forward is the usual case
  useEffect(() => {
    if (src && value?.engagement_id === src.engagement_id && value.working_ids.length === 0 && !open._seen) {
      setOpen({ _seen: true });
      onChange({ engagement_id: src.engagement_id, working_ids: src.headings.flatMap((h) => h.checklists).map((c) => c.working_id) });
    }
  }, [src]); // eslint-disable-line react-hooks/exhaustive-deps

  const q = filter.trim().toLowerCase();
  const otherType = src && auditTypeId && String(src.audit_type_id) !== auditTypeId;

  return (
    <section aria-label="Roll forward" className="rounded-xl border border-sheet-200 bg-sheet-50/50 p-3.5">
      <div className="flex items-start gap-2.5">
        <History className="mt-0.5 h-4 w-4 shrink-0 text-sheet-600" />
        <div className="min-w-0 flex-1">
          <h4 className="font-semibold text-slate-900">Roll forward</h4>
          <p className="text-[12px] text-slate-600">Start with the checklists of an earlier engagement. The structure, column names and points are copied. Answers, files and statuses are not.</p>
        </div>
      </div>
      <select
        aria-label="Engagement to roll forward from"
        value={srcId || ''}
        onChange={(e) => {
          setOpen({});
          setFilter('');
          onChange(e.target.value ? { engagement_id: Number(e.target.value), working_ids: [] } : null);
        }}
        className="mt-2.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 focus:outline-none focus:ring-2 focus:ring-sheet-300"
      >
        <option value="">Do not roll forward</option>
        {mine.length > 0 && <optgroup label="This client">{mine.map(option)}</optgroup>}
        {others.length > 0 && <optgroup label={mine.length ? 'Other clients' : 'Engagements'}>{others.map(option)}</optgroup>}
      </select>

      {!!srcId && isLoading && (
        <p className="mt-3 flex items-center gap-2 text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading its checklists
        </p>
      )}
      {!!srcId && isError && (
        <p className="mt-3 text-rose-700">
          The checklists could not be loaded.{' '}
          <button type="button" onClick={() => refetch()} className="font-semibold underline cursor-pointer">
            Try again
          </button>
        </p>
      )}
      {src && (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-2.5">
            <label className="inline-flex items-center gap-2 font-semibold text-slate-800 cursor-pointer">
              <Tick label="All checklists" checked={all.length > 0 && chosen.size === all.length} some={chosen.size > 0} onChange={() => set(chosen.size === all.length ? new Set() : new Set(all.map((c) => c.working_id)))} />
              {chosen.size} of {all.length} checklists
            </label>
            <div className="relative ml-auto w-full sm:w-56">
              <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
              <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Find a checklist" aria-label="Find a checklist" className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pl-8 pr-2 focus:outline-none focus:ring-2 focus:ring-sheet-300" />
            </div>
          </div>
          <div className="mt-2 max-h-72 space-y-1.5 overflow-y-auto rounded-lg border border-slate-200 bg-white p-1.5">
            {src.headings.map((h) => {
              const items = h.checklists.filter((c) => !q || `${c.ref} ${c.title} ${h.name}`.toLowerCase().includes(q));
              if (!items.length) return null;
              const n = h.checklists.filter((c) => chosen.has(c.working_id)).length;
              const isOpen = !!q || !!open[h.name];
              return (
                <div key={h.name}>
                  <div className="flex items-center gap-2 rounded-md bg-slate-50 px-2 py-1.5">
                    <Tick label={`All of ${h.name}`} checked={n === h.checklists.length} some={n > 0} onChange={() => toggle(h.checklists)} />
                    <button type="button" aria-expanded={isOpen} onClick={() => setOpen((o) => ({ ...o, [h.name]: !o[h.name] }))} className="flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer">
                      <span className="min-w-0 flex-1 truncate font-semibold text-slate-800">{h.name}</span>
                      <span className="shrink-0 text-[12px] text-slate-500">
                        {n} of {h.checklists.length}
                      </span>
                      <ChevronDown className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                    </button>
                  </div>
                  {isOpen &&
                    items.map((c) => (
                      <label key={c.working_id} className="flex items-center gap-2 rounded-md px-2 py-1.5 pl-6 hover:bg-sheet-50 cursor-pointer">
                        <Tick label={`${c.ref} ${c.title}`} checked={chosen.has(c.working_id)} onChange={() => toggle([c])} />
                        <span className="w-14 shrink-0 truncate text-[12px] font-semibold text-sheet-700" title={c.ref}>
                          {c.ref}
                        </span>
                        <span className="min-w-0 flex-1 text-slate-700">
                          {c.title}
                          {c.hidden && <span className="ml-1.5 text-[11px] text-slate-400">hidden</span>}
                        </span>
                        <span className="shrink-0 text-[12px] text-slate-400">
                          {c.sub_count} {c.sub_count === 1 ? 'sub checklist' : 'sub checklists'}
                        </span>
                      </label>
                    ))}
                </div>
              );
            })}
          </div>
          {otherType && <p className="mt-2 text-[12px] font-medium text-amber-700">That engagement uses another framework ({src.audit_name}). Its checklists are added to the ones of the framework chosen above.</p>}
          {!chosen.size && <p className="mt-2 text-[12px] font-medium text-amber-700">No checklist is ticked, so nothing will be rolled forward.</p>}
        </>
      )}
    </section>
  );
};

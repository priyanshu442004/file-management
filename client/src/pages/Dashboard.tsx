import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Briefcase, Building2, ChevronLeft, ChevronRight, Download, FileCheck, TrendingUp, Users, X } from 'lucide-react';
import api from '../services/api';
import { useAuth } from '../context/AuthContext';
import { AUDIT_TRAIL_ROLES } from '@shared/types';
import { ClientLogo } from '../components/ClientLogo';
import { ScrollTable } from '../components/ScrollTable';

/**
 * 360° Audit Dashboard. Two pages, as the client designed them:
 * 1. overview: figures, schedule, progress by phase, status mix, clients, onboarding, pipeline, insights;
 * 2. timeline, team workload, recent activity, review and evidence, open decisions.
 * Every figure comes from the database.
 */

type Mix = { total: number; notStarted: number; inProgress: number; completed: number; reviewed: number; percent: number };
type Client = { client_id: number; client_name: string; profile_pic_key?: string | null; engagement_id: number | null };
type Engagement = {
  engagement_id: number;
  client: { client_id: number; client_name: string; profile_pic_key?: string | null };
  audit_name: string;
  start_date: string;
  end_date: string;
  status: string;
  stage: string;
  total_days: number;
  elapsed_days: number;
  days_left: number;
  mix: Mix;
  stages: ({ name: string } & Mix)[];
};
type Data = {
  summary: { clientsCount: number; usersCount: number; engagementsCount: number; activeEngagements: number; checklists: Mix };
  phaseBreakdown: ({ phase: string } & Mix)[];
  otherPhase: ({ phase: string } & Mix) | null;
  visible_roles: string[];
  engagements: Engagement[];
  clientsList: Client[];
  onboarding: { month: string; label: string; count: number }[];
  pipeline: { stage: string; count: number }[];
  max_days: number;
  evidence_files: number;
  past_due: number;
  decisions: { sign_off: number; to_review: number; no_reviewer: number; open_queries: number };
  my_work: { review_count: number; todo_count: number };
  workload: (Mix & {
    user_id: number;
    name: string;
    role: string;
    task: { title: string; client_name: string; working_id: number; engagement_id: number; started: boolean } | null;
  })[];
  recentLogs: any[];
};

const DAY = 86_400_000;
const fmt = (d: string | number | Date) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const shortDay = (d: string | number | Date) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
const when = (d: string) => new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const share = (n: number, of: number) => (of > 0 ? Math.round((n / of) * 100) : 0);
const phaseName = (s: string) => s.replace(/^Phase (\d): /, '$1 ');

/** The four statuses, in the order and colours used on every chart of the page. */
const STATUSES: { key: 'notStarted' | 'inProgress' | 'completed' | 'reviewed'; label: string; color: string; box: string }[] = [
  { key: 'notStarted', label: 'Not started', color: '#cbd5e1', box: 'bg-slate-50 border-slate-200' },
  { key: 'inProgress', label: 'In progress', color: '#f59e0b', box: 'bg-amber-50/60 border-amber-200' },
  { key: 'completed', label: 'Completed', color: '#2563eb', box: 'bg-blue-50/60 border-blue-200' },
  { key: 'reviewed', label: 'Reviewed', color: '#9333ea', box: 'bg-purple-50/60 border-purple-200' },
];

const leftText = (e: Engagement) =>
  e.status === 'Completed' ? 'Signed off' : e.days_left < 0 ? `${days(-e.days_left)} overdue` : e.days_left === 0 ? 'Due today' : `${days(e.days_left)} left`;
const leftTone = (e: Engagement) => (e.status === 'Completed' ? 'text-emerald-700' : e.days_left <= 0 ? 'text-red-700' : e.days_left <= 7 ? 'text-amber-700' : 'text-slate-700');
const elapsedPct = (e: Engagement) => Math.min(100, share(e.elapsed_days, e.total_days));

const Card: React.FC<{ title: string; note?: string; action?: React.ReactNode; className?: string; children: React.ReactNode }> = ({ title, note, action, className = '', children }) => (
  <section className={`min-w-0 bg-white rounded-xl border border-slate-200 shadow-sm p-5 break-inside-avoid ${className}`}>
    <div className="flex items-start justify-between gap-3 mb-4">
      <div className="min-w-0">
        <h2 className="text-[15px] font-semibold text-slate-900">{title}</h2>
        {note && <p className="text-xs text-slate-500 mt-0.5">{note}</p>}
      </div>
      {action}
    </div>
    {children}
  </section>
);

const Stat: React.FC<{ label: string; value: React.ReactNode; note: string; icon: React.ElementType; tint: string; to?: string; valueCls?: string }> = ({
  label,
  value,
  note,
  icon: Icon,
  tint,
  to,
  valueCls = 'text-slate-900',
}) => {
  const body = (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[13px] font-medium text-slate-600">{label}</span>
        <span className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${tint}`}>
          <Icon className="w-4 h-4" />
        </span>
      </div>
      <div className="mt-2 flex items-baseline justify-between gap-2">
        <span className={`text-[30px] leading-none font-bold ${valueCls}`}>{value}</span>
        <span className="text-xs text-slate-500 text-right">{note}</span>
      </div>
    </>
  );
  const cls = 'block bg-white p-4 rounded-xl border border-slate-200 shadow-sm break-inside-avoid';
  return to ? (
    <Link to={to} className={`${cls} hover:border-blue-300 transition`}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
};

/** One bar split by status; each part shows its count on hover. */
const MixBar: React.FC<{ mix: Mix; className?: string }> = ({ mix, className = 'h-2.5' }) => (
  <div
    className={`w-full rounded-full bg-slate-100 flex gap-[2px] overflow-hidden ${className}`}
    role="img"
    aria-label={STATUSES.map((s) => `${s.label} ${mix[s.key]}`).join(', ')}
  >
    {[...STATUSES].reverse().map((s) => mix[s.key] > 0 && <div key={s.key} title={`${s.label}: ${mix[s.key]}`} style={{ width: `${(mix[s.key] / mix.total) * 100}%`, background: s.color }} />)}
  </div>
);

const Legend: React.FC = () => (
  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
    {STATUSES.map((s) => (
      <span key={s.key} className="inline-flex items-center gap-1.5">
        <span className="w-2.5 h-2.5 rounded-sm" style={{ background: s.color }} /> {s.label}
      </span>
    ))}
  </div>
);

const Donut: React.FC<{ mix: Mix }> = ({ mix }) => {
  const R = 38;
  const C = 2 * Math.PI * R;
  const [over, setOver] = useState<string | null>(null);
  let start = 0;
  const shown = STATUSES.find((s) => s.key === over);
  return (
    <div className="relative flex items-center justify-center h-44">
      <svg className="w-40 h-40 -rotate-90" viewBox="0 0 100 100" role="img" aria-label={STATUSES.map((s) => `${s.label} ${mix[s.key]}`).join(', ')}>
        <circle cx="50" cy="50" r={R} fill="none" stroke="#f1f5f9" strokeWidth="13" />
        {mix.total > 0 &&
          STATUSES.map((s) => {
            const len = (mix[s.key] / mix.total) * C;
            if (!len) return null;
            const gap = len < C ? 1 : 0;
            const el = (
              <circle
                key={s.key}
                cx="50"
                cy="50"
                r={R}
                fill="none"
                stroke={s.color}
                strokeWidth={over === s.key ? 16 : 13}
                strokeDasharray={`${Math.max(0.5, len - gap)} ${C}`}
                strokeDashoffset={-start}
                onMouseEnter={() => setOver(s.key)}
                onMouseLeave={() => setOver(null)}
              />
            );
            start += len;
            return el;
          })}
      </svg>
      <div className="absolute text-center pointer-events-none">
        <div className="text-2xl font-bold text-slate-900 leading-none">{shown ? mix[shown.key] : mix.total}</div>
        <div className="text-xs text-slate-500 mt-1">{shown ? shown.label : 'checklists'}</div>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------------------------
// Page 1
// ---------------------------------------------------------------------------------------------
/** What the figures say right now, most urgent first. */
const insightsOf = (d: Data) => {
  const out: { color: string; head: string; text: string }[] = [];
  const active = d.engagements.filter((e) => e.status !== 'Completed');
  const overdue = active.filter((e) => e.days_left < 0);
  const behind = active.filter((e) => e.days_left >= 0 && elapsedPct(e) - e.mix.percent >= 10).sort((a, b) => elapsedPct(b) - b.mix.percent - (elapsedPct(a) - a.mix.percent));
  const long = active.filter((e) => e.total_days > d.max_days);
  if (overdue.length)
    out.push({ color: '#dc2626', head: `${plural(overdue.length, 'engagement')} overdue:`, text: `${overdue.map((e) => e.client.client_name).slice(0, 2).join(', ')}${overdue.length > 2 ? ` and ${overdue.length - 2} more` : ''}.`.replace(/\.\.$/, '.') });
  if (behind.length)
    out.push({ color: '#f59e0b', head: 'Work is behind time:', text: `${behind[0].client.client_name} is ${behind[0].mix.percent}% done with ${elapsedPct(behind[0])}% of the time used.` });
  else if (active.length && !overdue.length) out.push({ color: '#059669', head: 'Work is on time', text: 'in every active engagement.' });
  out.push(
    d.decisions.to_review
      ? { color: '#9333ea', head: `${plural(d.decisions.to_review, 'checklist')} awaiting review.`, text: '' }
      : { color: '#9333ea', head: 'Nothing is awaiting review.', text: '' }
  );
  if (active.length)
    out.push(
      long.length
        ? { color: '#dc2626', head: 'Over the duration limit:', text: `${plural(long.length, 'engagement is', 'engagements are')} planned for more than ${d.max_days} days.` }
        : { color: '#059669', head: 'Duration is compliant:', text: `every plan is within ${d.max_days} days.` }
    );
  const quiet = [...d.phaseBreakdown].filter((p) => p.notStarted).sort((a, b) => b.notStarted - a.notStarted)[0];
  if (quiet) out.push({ color: '#2563eb', head: `${quiet.notStarted} of ${quiet.total} checklists`, text: `in ${phaseName(quiet.phase).replace(/^\d /, '')} have not started.` });
  return out.slice(0, 5);
};

const Overview: React.FC<{ d: Data; print?: boolean; onClient: (c: Client) => void }> = ({ d, print, onClient }) => {
  const all = d.summary.checklists;
  const active = d.engagements.filter((e) => e.status !== 'Completed');
  const byId = new Map(d.engagements.map((e) => [e.engagement_id, e]));
  const inReview = d.pipeline.find((p) => p.stage === 'In review')?.count || 0;
  const planned = active.length ? Math.round(active.reduce((n, e) => n + e.total_days, 0) / active.length) : 0;
  const most = Math.max(1, ...d.onboarding.map((m) => m.count));
  const phases = [...d.phaseBreakdown, ...(d.otherPhase ? [d.otherPhase] : [])];
  const schedule = print ? active : active.slice(0, 4);
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4 max-lg:[&>*:last-child]:col-span-2">
        <Stat label="Clients" value={d.summary.clientsCount} note={`${d.clientsList.filter((c) => c.engagement_id).length} with engagements`} icon={Building2} tint="bg-blue-50 text-blue-600" />
        <Stat label="Staff" value={d.summary.usersCount} note={plural(d.visible_roles.length, 'role')} icon={Users} tint="bg-purple-50 text-purple-600" />
        <Stat label="Engagements" value={d.summary.engagementsCount} note={`${d.summary.activeEngagements} active${inReview ? `, ${inReview} in review` : ''}`} icon={Briefcase} tint="bg-indigo-50 text-indigo-600" to="/engagements" />
        <Stat label="Checklists" value={all.total} note={`${all.completed + all.reviewed} done`} icon={FileCheck} tint="bg-teal-50 text-teal-600" to="/engagements" />
        <Stat label="Audit progress" value={`${all.percent}%`} note="all active work" icon={TrendingUp} tint="bg-emerald-50 text-emerald-600" valueCls="text-emerald-600" />
      </div>

      <Card
        title="Engagement schedule and duration"
        action={
          <div className="flex flex-wrap justify-end gap-x-4 gap-y-1 text-xs text-slate-600">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-blue-200" /> Time elapsed
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-blue-600" /> Work completed
            </span>
          </div>
        }
      >
        {schedule.length === 0 ? (
          <p className="text-sm text-slate-500">No active engagements.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {schedule.map((e) => {
              const ok = e.total_days <= d.max_days;
              return (
                <div key={e.engagement_id} className="py-3.5 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                    <Link to={`/engagements/${e.engagement_id}/checklist`} className="min-w-0 text-sm hover:text-blue-700">
                      <span className="font-semibold text-slate-900">{e.client.client_name}</span> <span className="text-xs text-slate-500">{e.audit_name}</span>
                    </Link>
                    <div className="flex items-center gap-3 text-xs text-slate-600">
                      <span>
                        {days(e.total_days)} of {d.max_days} allowed
                      </span>
                      <span className={`px-2 py-0.5 rounded-full font-semibold border ${ok ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-red-50 text-red-800 border-red-200'}`}>{ok ? 'Compliant' : 'Over the limit'}</span>
                    </div>
                  </div>
                  <div className="relative my-2 h-3 rounded-full bg-slate-100 overflow-hidden" title={`${elapsedPct(e)}% of the time used, ${e.mix.percent}% of the work done`} role="img" aria-label={`${elapsedPct(e)}% of the time used, ${e.mix.percent}% of the work done`}>
                    <div className="absolute inset-y-0 left-0 rounded-full bg-blue-200" style={{ width: `${elapsedPct(e)}%` }} />
                    <div className="absolute inset-y-0 left-0 rounded-full bg-blue-600" style={{ width: `${e.mix.percent}%` }} />
                  </div>
                  <div className="flex flex-wrap justify-between gap-x-4 text-xs text-slate-500">
                    <span>Start {fmt(e.start_date)}</span>
                    <span>
                      <span className={`font-semibold ${leftTone(e)}`}>{leftText(e)}</span> · time {elapsedPct(e)}%, work {e.mix.percent}%
                    </span>
                    <span>End {fmt(e.end_date)}</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {active.length > schedule.length && (
          <Link to="/engagements" className="mt-3 inline-block text-xs font-semibold text-blue-700 hover:underline">
            {active.length - schedule.length} more
          </Link>
        )}
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <Card title="Audit progress by phase" note={`${plural(all.total, 'checklist')} in active engagements`}>
          <div className="space-y-4">
            {phases.map((p) => (
              <div key={p.phase}>
                <div className="flex items-baseline justify-between gap-2 mb-1.5 text-[13px]">
                  <span className="font-medium text-slate-800">{phaseName(p.phase)}</span>
                  <span className="shrink-0 text-xs text-slate-500">
                    {p.total} <span className="ml-2 inline-block w-9 text-right font-semibold text-slate-900">{p.percent}%</span>
                  </span>
                </div>
                <MixBar mix={p} />
              </div>
            ))}
          </div>
          <div className="mt-5 pt-3 border-t border-slate-100">
            <Legend />
          </div>
        </Card>

        <Card title="Checklist status mix" note="All active engagements">
          <Donut mix={all} />
          <div className="mt-3 grid grid-cols-2 gap-2 text-[13px]">
            {STATUSES.map((s) => (
              <div key={s.key} className={`px-2.5 py-2 rounded-lg border flex flex-col gap-0.5 ${s.box}`}>
                <span className="inline-flex items-center gap-1.5 text-slate-700">
                  <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: s.color }} /> {s.label}
                </span>
                <span className="font-semibold text-slate-900 whitespace-nowrap">
                  {all[s.key]} <span className="font-normal text-slate-500">({share(all[s.key], all.total)}%)</span>
                </span>
              </div>
            ))}
          </div>
        </Card>

        <Card title="Client portfolio" note={plural(d.summary.clientsCount, 'client')}>
          <div className={`space-y-2.5 -mr-2 pr-2 ${print ? '' : 'max-h-[340px] overflow-y-auto'}`}>
            {d.clientsList.length === 0 && <p className="text-sm text-slate-500">No clients yet.</p>}
            {(print ? d.clientsList.slice(0, 4) : d.clientsList).map((c) => {
              const e = c.engagement_id ? byId.get(c.engagement_id) : undefined;
              return (
                <button
                  key={c.client_id}
                  type="button"
                  onClick={() => onClient(c)}
                  className={`w-full text-left p-3 rounded-xl border transition cursor-pointer hover:border-blue-400 hover:shadow-sm ${e ? 'border-blue-200 bg-blue-50/30' : 'border-slate-200 bg-slate-50'}`}
                >
                  <span className="flex items-center gap-2.5">
                    <ClientLogo client={c} size="sm" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] font-semibold text-slate-900 truncate">{c.client_name}</span>
                      <span className="block text-xs text-slate-500 truncate">{e ? e.audit_name : 'No engagement yet'}</span>
                    </span>
                    <span className={`shrink-0 px-2 py-0.5 rounded-full text-[11px] font-semibold ${e ? 'bg-blue-100 text-blue-800' : 'bg-slate-200 text-slate-700'}`}>{e ? e.stage : 'Ready'}</span>
                  </span>
                  {e && (
                    <span className="mt-2.5 flex items-center gap-2.5">
                      <span className="flex-1 h-1.5 rounded-full bg-slate-200 overflow-hidden">
                        <span className="block h-full rounded-full bg-blue-600" style={{ width: `${e.mix.percent}%` }} />
                      </span>
                      <span className="text-xs font-semibold text-slate-900">{e.mix.percent}%</span>
                    </span>
                  )}
                </button>
              );
            })}
            {print && d.clientsList.length > 4 && <p className="text-xs text-slate-500">and {plural(d.clientsList.length - 4, 'more client')}</p>}
          </div>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <Card title="Client onboarding" note={`Total clients, ${d.onboarding[0]?.label} to ${d.onboarding[d.onboarding.length - 1]?.label}`}>
          <div className="flex items-end justify-between gap-2 h-44 border-b border-slate-200">
            {d.onboarding.map((m, i) => (
              <div key={m.month} className="flex-1 h-full flex flex-col items-center justify-end gap-1.5" title={`${m.label}: ${plural(m.count, 'client')}`}>
                <span className="text-xs font-semibold text-slate-700">{m.count}</span>
                <div className={`w-8 rounded-t ${i === d.onboarding.length - 1 ? 'bg-emerald-600' : m.count ? 'bg-blue-500' : 'bg-slate-200'}`} style={{ height: `${Math.max(2, (m.count / most) * 78)}%` }} />
              </div>
            ))}
          </div>
          <div className="flex justify-between gap-2 pt-1.5">
            {d.onboarding.map((m) => (
              <span key={m.month} className="flex-1 text-center text-xs text-slate-500">
                {m.label}
              </span>
            ))}
          </div>
        </Card>

        <Card title="Engagement pipeline" note="Where each engagement stands">
          <div className="grid grid-cols-4 gap-2 text-center">
            {d.pipeline.map((p) => (
              <div key={p.stage} className={`px-1 py-3 rounded-lg border ${p.count ? 'border-blue-300 bg-blue-50/70' : 'border-slate-200 bg-slate-50'}`}>
                <div className={`text-xl font-bold ${p.count ? 'text-blue-700' : 'text-slate-500'}`}>{p.count}</div>
                <div className={`text-[11px] leading-tight mt-0.5 font-medium ${p.count ? 'text-blue-800' : 'text-slate-500'}`}>{p.stage}</div>
              </div>
            ))}
          </div>
          <div className="grid grid-cols-3 gap-2 mt-3 text-center">
            {[
              ['Planned', planned ? days(planned) : '–', 'text-slate-900'],
              ['Maximum', days(d.max_days), 'text-slate-900'],
              ['Buffer', planned ? days(d.max_days - planned) : '–', planned > d.max_days ? 'text-red-700' : 'text-emerald-700'],
            ].map(([l, v, c]) => (
              <div key={l} className="p-2.5 rounded-lg bg-slate-50 border border-slate-100">
                <div className="text-xs text-slate-500">{l}</div>
                <div className={`text-[13px] font-semibold ${c}`}>{v}</div>
              </div>
            ))}
          </div>
          <p className="text-xs text-slate-500 mt-3">Planned is the average of the active engagements. An engagement closes with partner sign-off and UDIN.</p>
        </Card>

        <Card title="Key insights">
          <ul className="space-y-3 text-[13px] leading-relaxed text-slate-700">
            {insightsOf(d).map((x) => (
              <li key={x.head} className="flex items-start gap-2.5">
                <span className="w-2 h-2 rounded-full mt-[7px] shrink-0" style={{ background: x.color }} />
                <span>
                  <strong className="font-semibold text-slate-900">{x.head}</strong> {x.text}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------------------------
// Page 2
// ---------------------------------------------------------------------------------------------
/** Indicative window of each of five phases, as a share of the planned days (they overlap a little). */
const WINDOWS = [
  [0, 0.2],
  [0.17, 0.47],
  [0.33, 0.73],
  [0.67, 0.92],
  [0.83, 1],
];
const windowOf = (i: number, n: number) => (n === 5 ? WINDOWS[i] : [i / n, Math.min(1, (i + 1.15) / n)]);
const STAGE_COLOR = [
  ['bg-blue-600', 'bg-blue-200'],
  ['bg-indigo-600', 'bg-indigo-200'],
  ['bg-teal-600', 'bg-teal-200'],
  ['bg-amber-500', 'bg-amber-200'],
  ['bg-purple-600', 'bg-purple-200'],
];

type Pick = { id: number | null; setId: (id: number) => void };

const Timeline: React.FC<{ d: Data; print?: boolean } & Pick> = ({ d, print, id, setId }) => {
  const list = [...d.engagements].sort((a, b) => Number(a.status === 'Completed') - Number(b.status === 'Completed'));
  const e = list.find((x) => x.engagement_id === id) || list.find((x) => x.days_left >= 0) || list[0];
  if (!e)
    return (
      <Card title="Engagement timeline">
        <p className="text-sm text-slate-500">No engagements yet.</p>
      </Card>
    );
  const start = new Date(e.start_date).getTime();
  const span = Math.max(d.max_days, e.total_days);
  const at = (day: number) => (day / span) * 100;
  const today = (Date.now() - start) / DAY;
  const step = Math.ceil(span / 9);
  const ticks = Array.from({ length: Math.floor(span / step) + 1 }, (_, i) => i * step);
  const mark = 'absolute top-0 bottom-0 z-20 pointer-events-none';
  const tag = 'absolute whitespace-nowrap text-xs font-semibold bg-white px-1';
  return (
    <Card
      title={`Engagement timeline (${d.max_days}-day window)`}
      note="Indicative phase windows inside the plan. The shaded part is the buffer."
      action={
        print ? (
          <span className="text-sm font-semibold text-slate-800">
            {e.client.client_name} · {e.audit_name}
          </span>
        ) : (
        <select
          aria-label="Engagement shown on the timeline"
          value={e.engagement_id}
          onChange={(x) => setId(Number(x.target.value))}
          className="max-w-[45%] sm:max-w-[320px] h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-[13px] font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500 cursor-pointer"
        >
          {list.map((x) => (
            <option key={x.engagement_id} value={x.engagement_id}>
              {x.client.client_name} · {x.audit_name}
            </option>
          ))}
        </select>
        )
      }
    >
      <ScrollTable>
        <div className="min-w-[640px] sm:min-w-[820px] pb-14 pr-10">
          <div className="relative ml-36 sm:ml-60 h-6 text-xs text-slate-500">
            {ticks.map((t) => (
              <span key={t} className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: `${at(t)}%` }}>
                {shortDay(start + t * DAY)}
              </span>
            ))}
          </div>
          <div className="relative ml-36 sm:ml-60">
            {e.total_days < span && <div className="absolute inset-y-0 right-0 bg-amber-100/60 rounded-r-md" style={{ left: `${at(e.total_days)}%` }} />}
            {today >= 0 && today <= span && (
              <div className={`${mark} border-l-2 border-red-500`} style={{ left: `${at(today)}%` }}>
                <span className={`${tag} -bottom-6 -translate-x-1/2 text-red-600`}>Today: {shortDay(Date.now())}</span>
              </div>
            )}
            <div className={`${mark} border-l border-dashed border-slate-600`} style={{ left: `${at(e.total_days)}%` }}>
              <span className={`${tag} -bottom-11 -translate-x-1/2 text-slate-700`}>Planned end: {shortDay(e.end_date)}</span>
            </div>
            {e.total_days < d.max_days && (
              <div className={`${mark} border-l border-dashed border-slate-600`} style={{ left: '100%' }}>
                <span className={`${tag} -bottom-6 right-[-40px] text-slate-700`}>
                  {d.max_days}-day maximum: {shortDay(start + d.max_days * DAY)}
                </span>
              </div>
            )}
            <div className="relative z-30 py-1.5 space-y-3">
              {e.stages.map((s, i) => {
                const [a, b] = windowOf(i, e.stages.length);
                const left = at(a * e.total_days);
                const width = at((b - a) * e.total_days);
                const [solid, soft] = STAGE_COLOR[i % STAGE_COLOR.length];
                return (
                  <div key={s.name} className="relative h-7">
                    <span className="absolute right-full mr-4 w-32 sm:w-56 h-full flex items-center text-[13px] font-medium text-slate-800">
                      <span className="line-clamp-2 leading-tight" title={s.name}>
                        {phaseName(s.name)}
                      </span>
                    </span>
                    <div
                      className={`absolute top-1 h-5 rounded-full overflow-hidden ${soft}`}
                      style={{ left: `${left}%`, width: `${width}%` }}
                      title={`${s.name}: ${s.completed + s.reviewed} of ${s.total} done, ${s.percent}%`}
                    >
                      <div className={`h-full ${solid}`} style={{ width: `${s.percent}%` }} />
                    </div>
                    <span className="absolute top-1 h-5 flex items-center pl-1.5 text-xs font-semibold text-slate-800" style={{ left: `${left + width}%` }}>
                      <span className="rounded bg-white/90 px-0.5">{s.percent}%</span>
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </ScrollTable>
    </Card>
  );
};

const AVATAR = ['bg-blue-600', 'bg-purple-600', 'bg-teal-600', 'bg-amber-600', 'bg-slate-600', 'bg-indigo-600'];
const initials = (n: string) =>
  n
    .split(/\s+/)
    .slice(0, 2)
    .map((x) => x.charAt(0).toUpperCase())
    .join('');

const Workload: React.FC<{ d: Data; print?: boolean }> = ({ d, print }) => {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const rows = open || print ? d.workload : d.workload.slice(0, 8);
  const sum = (k: 'total' | 'notStarted' | 'inProgress' | 'completed' | 'reviewed') => d.workload.reduce((n, u) => n + u[k], 0);
  const total = sum('total');
  const progress = total === d.summary.checklists.total ? d.summary.checklists.percent : total ? Math.round(d.workload.reduce((n, u) => n + u.percent * u.total, 0) / total) : 0;
  const num = (n: number, strong = false) => <td className={`py-2.5 px-3 text-right tabular-nums ${n === 0 ? 'text-slate-300' : strong ? 'font-semibold text-slate-900' : 'text-slate-700'}`}>{n}</td>;
  const bar = (p: number) => (
    <div className="flex items-center gap-2.5">
      <div className="flex-1 h-2 rounded-full bg-slate-200 overflow-hidden">
        <div className="h-full rounded-full bg-emerald-600" style={{ width: `${p}%` }} />
      </div>
      <span className="w-9 text-right text-xs font-semibold text-slate-800">{p}%</span>
    </div>
  );
  return (
    <Card title="Team workload" note="Who is working on what, in active engagements">
      {d.workload.length === 0 ? (
        <p className="text-sm text-slate-500">No checklists are assigned yet.</p>
      ) : (
        <ScrollTable>
          <table className="w-full min-w-[920px] text-[13px] text-left">
            <thead>
              <tr className="bg-slate-50 border-y border-slate-200 text-xs text-slate-600">
                <th className="py-2.5 px-3 font-medium">Team member</th>
                <th className="py-2.5 px-3 font-medium">Working on</th>
                <th className="py-2.5 px-3 font-medium text-right">Assigned</th>
                <th className="py-2.5 px-3 font-medium text-right">Not started</th>
                <th className="py-2.5 px-3 font-medium text-right">In progress</th>
                <th className="py-2.5 px-3 font-medium text-right">Completed</th>
                <th className="py-2.5 px-3 font-medium text-right">Reviewed</th>
                <th className="py-2.5 px-3 font-medium w-[170px]">Progress</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((u, i) => (
                <tr key={u.user_id}>
                  <td className="py-2.5 px-3">
                    <span className="flex items-center gap-2.5">
                      <span className={`w-8 h-8 rounded-full text-white text-[11px] font-semibold flex items-center justify-center shrink-0 ${AVATAR[i % AVATAR.length]}`}>{initials(u.name)}</span>
                      <span>
                        <span className="block font-semibold text-slate-900 whitespace-nowrap">
                          {u.name}
                          {u.user_id === user?.user_id && ' (you)'}
                        </span>
                        <span className="block text-xs text-slate-500">{u.role}</span>
                      </span>
                    </span>
                  </td>
                  <td className="py-2.5 px-3 max-w-[340px]">
                    {u.task ? (
                      <Link to={`/engagements/${u.task.engagement_id}/checklist/${u.task.working_id}`} className="block text-slate-700 hover:text-blue-700">
                        <span className="line-clamp-1" title={u.task.title}>
                          {u.task.title}
                        </span>
                        <span className="block text-xs text-slate-500">
                          {u.task.started ? '' : 'Up next · '}
                          {u.task.client_name}
                        </span>
                      </Link>
                    ) : (
                      <span className="text-emerald-700 font-medium">All done</span>
                    )}
                  </td>
                  {num(u.total, true)}
                  {num(u.notStarted)}
                  {num(u.inProgress)}
                  {num(u.completed)}
                  {num(u.reviewed)}
                  <td className="py-2.5 px-3">{bar(u.percent)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="bg-slate-100 border-t border-slate-300 font-semibold text-slate-900">
                <td className="py-2.5 px-3" colSpan={2}>
                  Total
                </td>
                {(['total', 'notStarted', 'inProgress', 'completed', 'reviewed'] as const).map((k) => (
                  <td key={k} className="py-2.5 px-3 text-right tabular-nums">
                    {sum(k)}
                  </td>
                ))}
                <td className="py-2.5 px-3">{bar(progress)}</td>
              </tr>
            </tfoot>
          </table>
        </ScrollTable>
      )}
      {!print && d.workload.length > 8 && (
        <button type="button" onClick={() => setOpen((o) => !o)} className="mt-3 text-xs font-semibold text-blue-700 hover:underline cursor-pointer">
          {open ? 'Show fewer' : `Show all ${d.workload.length}`}
        </button>
      )}
    </Card>
  );
};

const RING = ['border-blue-600', 'border-purple-600', 'border-emerald-600', 'border-amber-500'];

const Activity: React.FC<{ d: Data; print?: boolean }> = ({ d, print }) => {
  const { user } = useAuth();
  const next = d.engagements.filter((e) => e.status !== 'Completed' && e.days_left >= 0)[0];
  const done = d.summary.checklists.completed + d.summary.checklists.reviewed;
  const tiles: { value: React.ReactNode; label: string; box: string; text: string }[] = [
    { value: d.evidence_files, label: 'Evidence files', box: 'bg-blue-50/70 border-blue-100', text: 'text-blue-600' },
    { value: done, label: 'Completed or reviewed', box: 'bg-purple-50/70 border-purple-100', text: 'text-purple-600' },
    { value: d.past_due, label: 'Past-due checklists', box: 'bg-rose-50/70 border-rose-100', text: 'text-rose-600' },
    { value: next ? next.days_left : '–', label: next ? `Days to next deadline (${next.client.client_name})` : 'No upcoming deadline', box: 'bg-emerald-50/70 border-emerald-100', text: 'text-emerald-600' },
  ];
  const decisions: { title: string; count: number; open: string; clear: string }[] = [
    { title: 'Partner sign-off and UDIN', count: d.decisions.sign_off, open: `${plural(d.decisions.sign_off, 'active engagement')} without a UDIN.`, clear: 'No engagement is waiting.' },
    { title: 'Checklists to review', count: d.decisions.to_review, open: `${plural(d.decisions.to_review, 'completed checklist')} not reviewed yet.`, clear: 'Nothing is waiting for review.' },
    { title: 'Reviewer to assign', count: d.decisions.no_reviewer, open: `${plural(d.decisions.no_reviewer, 'checklist')} without a reviewer.`, clear: 'Every checklist has a reviewer.' },
    { title: 'Queries to answer', count: d.decisions.open_queries, open: `${plural(d.decisions.open_queries, 'query', 'queries')} raised on checklist points.`, clear: 'No queries are open.' },
  ];
  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
      <Card
        title="Recent activity and review trail"
        action={
          !print && user && AUDIT_TRAIL_ROLES.includes(user.role as any) ? (
            <Link to="/audit-trail" className="shrink-0 text-xs font-semibold text-blue-700 hover:underline">
              View all
            </Link>
          ) : undefined
        }
      >
        {d.recentLogs.length === 0 ? (
          <p className="text-sm text-slate-500">No activity yet.</p>
        ) : (
          <ul className="space-y-3">
            {d.recentLogs.slice(0, 6).map((l, i) => (
              <li key={l.log_id} className="flex items-start gap-2.5">
                <span className={`mt-1 w-3 h-3 rounded-full border-2 bg-white shrink-0 ${RING[i % RING.length]}`} />
                <span className="min-w-0">
                  <span className="text-[13px] leading-snug text-slate-800 line-clamp-2" title={l.details || ''}>
                    {l.details || l.action.toLowerCase().replace(/_/g, ' ')}
                  </span>
                  <span className="block text-xs text-slate-500">
                    {l.actor?.name} · {when(l.timestamp)}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="Review and evidence snapshot">
        <div className="grid grid-cols-2 gap-3">
          {tiles.map((t) => (
            <div key={t.label} className={`p-4 rounded-xl border ${t.box}`}>
              <div className={`text-[30px] leading-none font-bold ${t.text}`}>{t.value}</div>
              <div className="text-xs text-slate-600 mt-2">{t.label}</div>
            </div>
          ))}
        </div>
      </Card>

      <Card title="Open decisions to finalise">
        <ol className="space-y-3.5">
          {decisions.map((x, i) => (
            <li key={x.title} className="flex items-start gap-3">
              <span className={`w-6 h-6 rounded-full text-xs font-semibold flex items-center justify-center shrink-0 ${x.count ? 'bg-blue-100 text-blue-700' : 'bg-emerald-100 text-emerald-700'}`}>{x.count ? i + 1 : '✓'}</span>
              <div>
                <h3 className="text-[13px] font-semibold text-slate-900">{x.title}</h3>
                <p className="text-xs text-slate-500 mt-0.5">{x.count ? x.open : x.clear}</p>
              </div>
            </li>
          ))}
        </ol>
      </Card>
    </div>
  );
};

const Team: React.FC<{ d: Data; print?: boolean } & Pick> = ({ d, print, id, setId }) => (
  <div className="space-y-5">
    <Timeline d={d} print={print} id={id} setId={setId} />
    <Workload d={d} print={print} />
    <Activity d={d} print={print} />
  </div>
);

// ---------------------------------------------------------------------------------------------
// Progress of one client (opens from the client portfolio)
// ---------------------------------------------------------------------------------------------
const ClientDialog: React.FC<{ client: Client; engagement?: Engagement; maxDays: number; canCreate: boolean; onClose: () => void }> = ({ client, engagement: e, maxDays, canCreate, onClose }) => {
  useEffect(() => {
    const onKey = (k: KeyboardEvent) => k.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={client.client_name} className="w-full max-w-2xl max-h-[92vh] flex flex-col bg-white rounded-2xl shadow-2xl overflow-hidden" onClick={(x) => x.stopPropagation()}>
        <div className="shrink-0 bg-slate-900 text-white px-5 py-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-base font-semibold truncate">{client.client_name}</h3>
            <p className="text-xs text-blue-200 mt-0.5">{e ? e.audit_name : 'No engagement yet'}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg text-blue-200 hover:text-white hover:bg-white/10 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>
        {e ? (
          <div className="p-5 space-y-5 overflow-y-auto">
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <div className="w-16 h-16 rounded-full border-4 border-blue-600 bg-white flex items-center justify-center text-lg font-bold text-blue-700">{e.mix.percent}%</div>
                <div>
                  <div className="text-sm font-semibold text-slate-900">Overall audit progress</div>
                  <div className="text-xs text-slate-500">
                    {e.mix.completed + e.mix.reviewed} of {plural(e.mix.total, 'checklist')} done
                  </div>
                </div>
              </div>
              <div className="text-xs text-slate-600 space-y-1 sm:text-right">
                <span className="inline-block px-2.5 py-0.5 rounded-full font-semibold bg-blue-100 text-blue-800">{e.stage}</span>
                <div>
                  {days(e.total_days)} planned, {maxDays} allowed
                </div>
                <div className={`font-semibold ${leftTone(e)}`}>{leftText(e)}</div>
              </div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center">
              {STATUSES.map((s) => (
                <div key={s.key} className={`p-3 rounded-lg border ${s.box}`}>
                  <div className="text-xl font-bold text-slate-900">{e.mix[s.key]}</div>
                  <div className="text-xs text-slate-600 mt-0.5">{s.label}</div>
                </div>
              ))}
            </div>
            <div>
              <h4 className="text-[13px] font-semibold text-slate-900 mb-2">Progress by phase</h4>
              <div className="space-y-3 bg-slate-50 p-4 rounded-xl border border-slate-200">
                {e.stages.map((s) => (
                  <div key={s.name}>
                    <div className="flex justify-between gap-3 text-[13px] mb-1">
                      <span className="text-slate-800">{phaseName(s.name)}</span>
                      <span className="font-semibold text-slate-900">{s.percent}%</span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-200 overflow-hidden">
                      <div className="h-full rounded-full bg-blue-600" style={{ width: `${s.percent}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Link to={`/engagements/${e.engagement_id}/checklist`} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-white text-[13px] font-semibold hover:bg-blue-700">
                Open checklist <ChevronRight className="w-4 h-4" />
              </Link>
              <Link to="/engagements" className="text-[13px] font-medium text-slate-600 hover:text-blue-700">
                All engagements
              </Link>
            </div>
          </div>
        ) : (
          <div className="px-5 py-10 text-center">
            <Briefcase className="w-8 h-8 mx-auto text-slate-400" />
            <p className="mt-3 text-sm text-slate-600">This client has no audit engagement yet.</p>
            {canCreate && (
              <Link to="/engagements" className="mt-4 inline-flex px-4 py-2 rounded-lg bg-blue-600 text-white text-[13px] font-semibold hover:bg-blue-700">
                Go to engagements
              </Link>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
};

/** Both pages laid out for paper; the browser's print window saves them as a PDF. */
const PrintCopy: React.FC<{ d: Data; onDone: () => void } & Pick> = ({ d, onDone, id, setId }) => {
  useEffect(() => {
    const title = document.title;
    document.title = `Audit Dashboard ${new Date().toLocaleDateString('en-CA')}`;
    window.addEventListener('afterprint', onDone);
    const t = setTimeout(() => window.print(), 250);
    return () => {
      clearTimeout(t);
      window.removeEventListener('afterprint', onDone);
      document.title = title;
    };
  }, [onDone]);
  const head = (page: number) => (
    <div className="flex items-end justify-between border-b border-slate-300 pb-3 mb-5">
      <div>
        <h1 className="text-[22px] font-semibold text-slate-900">360° Audit Dashboard</h1>
        <p className="text-xs text-slate-500">As of {fmt(Date.now())}</p>
      </div>
      <span className="text-xs text-slate-500">Page {page} of 2</span>
    </div>
  );
  return createPortal(
    <div id="dashboard-print">
      <div>
        {head(1)}
        <Overview d={d} print onClient={() => undefined} />
      </div>
      <div className="break-before-page">
        {head(2)}
        <Team d={d} print id={id} setId={setId} />
      </div>
    </div>,
    document.body
  );
};

export const Dashboard: React.FC = () => {
  const { user } = useAuth();
  const [page, setPage] = useState<1 | 2>(1);
  const [client, setClient] = useState<Client | null>(null);
  const [printing, setPrinting] = useState(false);
  const [shown, setShown] = useState<number | null>(null); // engagement on the timeline
  const stopPrint = React.useCallback(() => setPrinting(false), []);
  const closeClient = React.useCallback(() => setClient(null), []);
  const { data, isLoading, error, refetch } = useQuery<Data>({
    queryKey: ['dashboardMetrics'],
    queryFn: async () => (await api.get('/dashboard/metrics')).data.data,
  });
  const goTo = (p: 1 | 2) => {
    setPage(p);
    document.querySelector('main')?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64" role="status" aria-label="Loading">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600" />
      </div>
    );
  }
  if (error || !data) {
    return (
      <div className="p-4 bg-red-50 text-red-700 rounded-lg text-sm">
        The dashboard could not be loaded.{' '}
        <button type="button" onClick={() => refetch()} className="font-semibold underline cursor-pointer">
          Try again
        </button>
      </div>
    );
  }

  const step = 'inline-flex items-center gap-1 h-9 px-3 rounded-lg text-[13px] font-medium border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-default cursor-pointer';
  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-slate-900">360° Audit Dashboard</h1>
          <p className="text-[13px] text-slate-500 mt-0.5">
            {page === 1 ? 'Clients, engagements and progress' : 'Timeline, team workload and open decisions'} as of {fmt(Date.now())}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setPrinting(true)}
          title="Print or save both pages as a PDF"
          className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-[13px] font-medium bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200 cursor-pointer"
        >
          <Download className="w-4 h-4" /> PDF
        </button>
      </div>

      {page === 1 ? <Overview d={data} onClient={setClient} /> : <Team d={data} id={shown} setId={setShown} />}

      <nav aria-label="Dashboard pages" className="flex items-center justify-center gap-1.5">
        <button type="button" onClick={() => goTo(1)} disabled={page === 1} className={step}>
          <ChevronLeft className="w-4 h-4" /> Prev
        </button>
        {([1, 2] as const).map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => goTo(p)}
            aria-label={`Page ${p}`}
            aria-current={page === p ? 'page' : undefined}
            className={`w-9 h-9 rounded-lg text-[13px] font-semibold border cursor-pointer ${page === p ? 'bg-blue-600 border-blue-600 text-white' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'}`}
          >
            {p}
          </button>
        ))}
        <button type="button" onClick={() => goTo(2)} disabled={page === 2} className={step}>
          Next <ChevronRight className="w-4 h-4" />
        </button>
      </nav>

      {client && (
        <ClientDialog
          client={client}
          engagement={data.engagements.find((e) => e.engagement_id === client.engagement_id)}
          maxDays={data.max_days}
          canCreate={!!user && user.role !== 'Article Trainee'}
          onClose={closeClient}
        />
      )}
      {printing && <PrintCopy d={data} onDone={stopPrint} id={shown} setId={setShown} />}
    </div>
  );
};

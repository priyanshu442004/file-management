import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import api from '../services/api';
import { useAuth } from '../context/AuthContext';
import { ClientLogo } from '../components/ClientLogo';
import { ScrollTable } from '../components/ScrollTable';

const fmt = (d: string) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const when = (d: string) =>
  new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

const dueLabel = (e: { status: string; days_left: number }) => {
  if (e.status === 'Completed') return { text: 'Signed off', cls: 'text-emerald-700' };
  if (e.days_left < 0) return { text: `${-e.days_left} day${e.days_left === -1 ? '' : 's'} overdue`, cls: 'text-red-700 font-medium' };
  if (e.days_left === 0) return { text: 'Due today', cls: 'text-red-700 font-medium' };
  return { text: `${e.days_left} day${e.days_left === 1 ? '' : 's'} left`, cls: e.days_left <= 7 ? 'text-amber-700 font-medium' : 'text-slate-600' };
};

const Card: React.FC<{ title: string; action?: React.ReactNode; className?: string; children: React.ReactNode }> = ({ title, action, className = '', children }) => (
  <section className={`min-w-0 bg-white rounded-xl border border-slate-200 ${className}`}>
    <div className="flex items-center justify-between gap-3 px-5 pt-4 pb-3">
      <h2 className="text-[15px] font-semibold text-slate-900">{title}</h2>
      {action}
    </div>
    {children}
  </section>
);

const Bar: React.FC<{ percent: number; label: string }> = ({ percent, label }) => (
  <div role="img" aria-label={label} title={label} className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
    <div className="h-full rounded-full bg-blue-600" style={{ width: `${percent}%` }} />
  </div>
);

const Stat: React.FC<{ label: string; value: React.ReactNode; note?: string; tone?: string; to: string }> = ({ label, value, note, tone, to }) => (
  <Link to={to} className="block bg-white rounded-xl border border-slate-200 px-5 py-4 hover:border-blue-300 transition">
    <div className="text-xs text-slate-600">{label}</div>
    <div className={`mt-1 text-[26px] leading-tight font-semibold ${tone || 'text-slate-900'}`}>{value}</div>
    {note && <div className="mt-0.5 text-xs text-slate-500">{note}</div>}
  </Link>
);

export const Dashboard: React.FC = () => {
  const { user } = useAuth();
  const { data, isLoading, error, refetch } = useQuery<any>({
    queryKey: ['dashboardMetrics'],
    queryFn: async () => (await api.get('/dashboard/metrics')).data.data,
  });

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

  const { summary, engagements, my_work: work, workload, recentLogs } = data;
  const all = summary.checklists;
  const active: any[] = engagements.filter((e: any) => e.status !== 'Completed');
  const overdue = active.filter((e) => e.days_left < 0).length;
  const dueSoon = active.filter((e) => e.days_left >= 0 && e.days_left <= 7).length;
  // Active work first (nearest end date on top), signed-off engagements after it
  const rows: any[] = [...active, ...engagements.filter((e: any) => e.status === 'Completed')].slice(0, 8);
  const openAll = (to: string, text: string) => (
    <Link to={to} className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline">
      {text} <ArrowRight className="w-3.5 h-3.5" />
    </Link>
  );

  return (
    <div className="space-y-5">
      <h1 className="text-[22px] font-semibold tracking-tight text-slate-900">Dashboard</h1>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Stat to="/engagements" label="Active engagements" value={summary.activeEngagements} note={`${summary.clientsCount} clients`} />
        <Stat to="/engagements" label="Checklists done" value={`${all.completedOrPending} of ${all.total}`} note={`${all.inProgress + all.started} in progress`} />
        <Stat to="/engagements" label="Due in 7 days" value={dueSoon} note="engagements" />
        <Stat to="/engagements" label="Overdue" value={overdue} note="engagements" tone={overdue ? 'text-red-700' : undefined} />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5 items-start">
        <Card title="Engagements" className="xl:col-span-2" action={openAll('/engagements', 'All engagements')}>
          {rows.length === 0 ? (
            <p className="px-5 pb-5 text-sm text-slate-500">No engagements yet.</p>
          ) : (
            <ScrollTable>
              <table className="w-full min-w-[620px] text-sm text-left">
                <thead>
                  <tr className="border-y border-slate-200 bg-slate-50 text-xs text-slate-600">
                    <th className="py-2 px-5 font-medium">Client</th>
                    <th className="py-2 px-3 font-medium w-[150px]">End date</th>
                    <th className="py-2 px-5 font-medium w-[220px]">Progress</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((e) => {
                    const due = dueLabel(e);
                    return (
                      <tr key={e.engagement_id} className="hover:bg-slate-50">
                        <td className="py-3 px-5">
                          <Link to={`/engagements/${e.engagement_id}/checklist`} className="flex items-center gap-3 group">
                            <ClientLogo client={e.client} size="sm" />
                            <span className="min-w-0">
                              <span className="block font-medium text-slate-900 group-hover:text-blue-700">{e.client.client_name}</span>
                              <span className="block text-xs text-slate-500">{e.audit_name}</span>
                            </span>
                          </Link>
                        </td>
                        <td className="py-3 px-3">
                          <span className="block text-slate-800">{fmt(e.end_date)}</span>
                          <span className={`block text-xs ${due.cls}`}>{due.text}</span>
                        </td>
                        <td className="py-3 px-5">
                          <div className="flex justify-between text-xs mb-1.5">
                            <span className="text-slate-500">
                              {e.stats.completedOrPending} of {e.stats.total} done
                            </span>
                            <span className="font-medium text-slate-900 tabular-nums">{e.stats.percent}%</span>
                          </div>
                          <Bar percent={e.stats.percent} label={`${e.client.client_name}: ${e.stats.percent}% progress`} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </ScrollTable>
          )}
        </Card>

        <Card title="My work">
          {work.items.length === 0 ? (
            <p className="px-5 pb-5 text-sm text-slate-500">Nothing is waiting for you.</p>
          ) : (
            <>
              <p className="px-5 -mt-2 pb-3 text-xs text-slate-500">
                {work.review_count} to review, {work.todo_count} to complete
              </p>
              <ul className="border-t border-slate-100 divide-y divide-slate-100">
                {work.items.map((w: any) => (
                  <li key={`${w.kind}${w.working_id}`}>
                    <Link to={`/engagements/${w.engagement_id}/checklist/${w.working_id}`} className="block px-5 py-2.5 hover:bg-slate-50">
                      <span className="text-sm text-slate-900 line-clamp-1" title={w.title}>
                        {w.title}
                      </span>
                      <span className="block text-xs text-slate-500">
                        {w.kind === 'review' && <span className="font-medium text-amber-700">To review · </span>}
                        {w.client_name}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>

        {workload.length > 0 && (
          <Card title="Team workload" className="xl:col-span-2">
            <ScrollTable>
              <table className="w-full min-w-[560px] text-sm text-left">
                <thead>
                  <tr className="border-y border-slate-200 bg-slate-50 text-xs text-slate-600">
                    <th className="py-2 px-5 font-medium">Name</th>
                    <th className="py-2 px-3 font-medium text-right w-[90px]">Assigned</th>
                    <th className="py-2 px-3 font-medium text-right w-[90px]">Open</th>
                    <th className="py-2 px-5 font-medium w-[220px]">Progress</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {workload.slice(0, 10).map((u: any) => (
                    <tr key={u.user_id}>
                      <td className="py-2.5 px-5">
                        <span className="text-slate-900">
                          {u.name}
                          {u.user_id === user?.user_id && ' (you)'}
                        </span>
                        <span className="block text-xs text-slate-500">{u.role}</span>
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums">{u.total}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums">{u.total - u.completedOrPending}</td>
                      <td className="py-2.5 px-5">
                        <div className="flex items-center gap-3">
                          <Bar percent={u.percent} label={`${u.name}: ${u.percent}% progress`} />
                          <span className="w-9 text-right text-xs font-medium tabular-nums">{u.percent}%</span>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollTable>
          </Card>
        )}

        <Card title="Recent activity" action={user?.role === 'Super Admin' ? openAll('/audit-trail', 'Audit trail') : undefined}>
          {recentLogs.length === 0 ? (
            <p className="px-5 pb-5 text-sm text-slate-500">No activity yet.</p>
          ) : (
            <ul className="border-t border-slate-100 divide-y divide-slate-100">
              {recentLogs.map((l: any) => (
                <li key={l.log_id} className="px-5 py-2.5">
                  <p className="text-sm text-slate-800 line-clamp-2" title={l.details || ''}>
                    {l.details || l.action.toLowerCase().replace(/_/g, ' ')}
                  </p>
                  <p className="text-xs text-slate-500">
                    {l.actor?.name} · {when(l.timestamp)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
};

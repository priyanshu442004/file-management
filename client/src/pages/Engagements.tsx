import React, { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../services/api';
import { useAuth } from '../context/AuthContext';
import { AuditEngagementDTO, ClientDTO, AuditTypeDTO, UserDTO, MAX_WORKING_DAYS, MANAGEMENT_ROLES, PARTNER_ROLES, hasRole } from '@shared/types';
import {
  Briefcase,
  Plus,
  Calendar,
  AlertTriangle,
  CheckCircle2,
  Users,
  Clock,
  ArrowRight,
  ShieldAlert,
  PenLine,
  Archive,
  X,
  ListChecks,
} from 'lucide-react';
import { Link } from 'react-router-dom';

export const Engagements: React.FC = () => {
  const { user: currentUser } = useAuth();
  const queryClient = useQueryClient();
  const [showModal, setShowModal] = useState(false);

  // Form states
  const [clientId, setClientId] = useState<string>('');
  const [auditTypeId, setAuditTypeId] = useState<string>('');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [performerIds, setPerformerIds] = useState<number[]>([]);
  const [reviewerIds, setReviewerIds] = useState<number[]>([]);
  const [staffSearch, setStaffSearch] = useState('');
  const [partnerId, setPartnerId] = useState<string>('');
  const [signingDate, setSigningDate] = useState<string>('');
  const [archivalDate, setArchivalDate] = useState<string>('');
  const [periodFrom, setPeriodFrom] = useState<string>('');
  const [periodTo, setPeriodTo] = useState<string>('');
  const [backdateReason, setBackdateReason] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Partner-only Signing / Archival date editor
  const [datesEng, setDatesEng] = useState<any | null>(null);
  const [editSigning, setEditSigning] = useState('');
  const [editArchival, setEditArchival] = useState('');
  const [datesError, setDatesError] = useState<string | null>(null);
  const [editBackdateReason, setEditBackdateReason] = useState('');
  // Period of engagement editor (management roles)
  const [periodEng, setPeriodEng] = useState<any | null>(null);
  const [editPeriodFrom, setEditPeriodFrom] = useState('');
  const [editPeriodTo, setEditPeriodTo] = useState('');
  const [periodError, setPeriodError] = useState<string | null>(null);
  const isPartner = hasRole(currentUser?.role, PARTNER_ROLES);
  const toInput = (d?: string | null) => (d ? new Date(d).toISOString().slice(0, 10) : '');
  // No back-dated entries: date pickers start from today (local date)
  const today = (() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  })();
  const fmtDate = (d?: string | null) =>
    d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : 'Not set';
  // Archival: engagement file to be assembled within 60 days of the report date (SQC 1 / SA 230)
  const suggestArchival = (sign: string) => {
    if (!sign) return '';
    const d = new Date(sign);
    d.setDate(d.getDate() + 60);
    return d.toISOString().slice(0, 10);
  };

  // Live 45-day calculation
  let calculatedDuration = 0;
  let isOver45Days = false;

  if (startDate && endDate) {
    const start = new Date(startDate);
    const end = new Date(endDate);
    if (!isNaN(start.getTime()) && !isNaN(end.getTime()) && end > start) {
      calculatedDuration = Math.ceil((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));
      if (calculatedDuration > MAX_WORKING_DAYS) {
        isOver45Days = true;
      }
    }
  }

  const { data: engagements, isLoading } = useQuery<AuditEngagementDTO[]>({
    queryKey: ['engagements'],
    queryFn: async () => {
      const res = await api.get('/engagements');
      return res.data.data;
    },
  });

  const { data: clients } = useQuery<ClientDTO[]>({
    queryKey: ['clients'],
    queryFn: async () => {
      const res = await api.get('/clients');
      return res.data.data;
    },
  });

  const { data: auditTypes } = useQuery<AuditTypeDTO[]>({
    queryKey: ['auditTypes'],
    queryFn: async () => {
      const res = await api.get('/audit-types');
      return res.data.data;
    },
  });

  const { data: users } = useQuery<UserDTO[]>({
    queryKey: ['users'],
    queryFn: async () => {
      // Every staff member can be assigned, whatever the caller's level
      const res = await api.get('/users', { params: { all: 'true' } });
      return res.data.data;
    },
  });
  // Pick the first framework once the list has loaded (ids are not fixed)
  React.useEffect(() => {
    if (!auditTypeId && auditTypes?.length) setAuditTypeId(String(auditTypes[0].audit_type_id));
  }, [auditTypes, auditTypeId]);
  const selectedType = auditTypes?.find((t) => String(t.audit_type_id) === auditTypeId);
  const typeEmpty = !!selectedType && (selectedType._count?.checklist_items ?? 0) === 0;

  const activeStaff = useMemo(
    () => (users || []).filter((u: any) => u.is_active !== false).sort((a, b) => a.name.localeCompare(b.name)),
    [users]
  );

  const createEngagementMutation = useMutation({
    mutationFn: async (payload: any) => {
      const res = await api.post('/engagements', payload);
      return res.data;
    },
    onSuccess: (res: any) => {
      queryClient.invalidateQueries({ queryKey: ['engagements'] });
      queryClient.invalidateQueries({ queryKey: ['dashboardMetrics'] });
      setNotice(res?.message || 'Audit engagement created.');
      setShowModal(false);
      setClientId('');
      setStartDate('');
      setEndDate('');
      setSigningDate('');
      setArchivalDate('');
      setPeriodFrom('');
      setPeriodTo('');
      setBackdateReason('');
      setPerformerIds([]);
      setReviewerIds([]);
      setPartnerId('');
      setErrorMsg(null);
    },
    onError: (err: any) => {
      setErrorMsg(err.response?.data?.error || 'Failed to create audit engagement.');
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (isOver45Days) {
      setErrorMsg(`Regulatory Rule Violation: Engagement duration is ${calculatedDuration} days. Maximum allowed is 45 days.`);
      return;
    }

    if (signingDate && archivalDate && archivalDate < signingDate) {
      setErrorMsg('Archival date cannot be before the signing date.');
      return;
    }

    if (startDate < today) {
      setErrorMsg('Back-dated engagements are not allowed: the start date cannot be before today.');
      return;
    }
    if (periodFrom && periodTo && periodTo < periodFrom) {
      setErrorMsg('Period of engagement: the "to" date cannot be before the "from" date.');
      return;
    }
    // A back-dated signing date is allowed for partners, with a reason that goes to the audit trail
    if (signingDate && signingDate < today && !backdateReason.trim()) {
      setErrorMsg('Enter the reason for the back-dated signing date.');
      return;
    }
    if (archivalDate && archivalDate < today) {
      setErrorMsg('The archival date cannot be in the past.');
      return;
    }
    if (performerIds.length === 0 || reviewerIds.length === 0) {
      setErrorMsg('Select at least one staff member under Performed By and one under Reviewed By.');
      return;
    }

    const team: { user_id: number; role: string }[] = [
      ...performerIds.map((id) => ({ user_id: id, role: 'Performer' })),
      ...reviewerIds.map((id) => ({ user_id: id, role: 'Reviewer' })),
    ];
    if (partnerId && !performerIds.includes(Number(partnerId)) && !reviewerIds.includes(Number(partnerId))) {
      team.push({ user_id: Number(partnerId), role: 'Partner' });
    }

    createEngagementMutation.mutate({
      client_id: clientId,
      audit_type_id: auditTypeId,
      start_date: startDate,
      end_date: endDate,
      team_members: team,
      period_from: periodFrom || null,
      period_to: periodTo || null,
      ...(isPartner
        ? {
            signing_date: signingDate || null,
            archival_date: archivalDate || null,
            ...(signingDate && signingDate < today ? { backdate_reason: backdateReason.trim() } : {}),
          }
        : {}),
    });
  };

  const saveDatesMutation = useMutation({
    mutationFn: async () =>
      (
        await api.put(`/engagements/${datesEng.engagement_id}/partner-dates`, {
          signing_date: editSigning || null,
          archival_date: editArchival || null,
          ...(editBackdateReason.trim() ? { backdate_reason: editBackdateReason.trim() } : {}),
        })
      ).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['engagements'] });
      setDatesEng(null);
    },
    onError: (err: any) => setDatesError(err.response?.data?.error || 'Failed to save dates.'),
  });

  const savePeriodMutation = useMutation({
    mutationFn: async () =>
      (
        await api.put(`/engagements/${periodEng.engagement_id}/period`, {
          period_from: editPeriodFrom || null,
          period_to: editPeriodTo || null,
        })
      ).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['engagements'] });
      setPeriodEng(null);
    },
    onError: (err: any) => setPeriodError(err.response?.data?.error || 'Failed to save the period.'),
  });

  const canCreateEngagement = hasRole(currentUser?.role, MANAGEMENT_ROLES);

  return (
    <div className="space-y-6">
      {notice && (
        <div role="status" className="flex items-start justify-between gap-3 p-3 rounded-xl bg-emerald-50 border border-emerald-300 text-emerald-900 text-xs font-medium">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" /> {notice}
          </span>
          <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss" className="text-emerald-700 hover:text-emerald-900 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Audit Engagements
          </h1>
        </div>

        {canCreateEngagement && (
          <button
            onClick={() => {
              setShowModal(true);
              // default date range: 30 days from today (compliant)
              // local calendar dates (toISOString is UTC: before 05:30 IST it gave yesterday)
              const ymd = (d: Date) =>
                `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
              const now = new Date();
              const end = new Date();
              end.setDate(now.getDate() + 30);
              setStartDate(ymd(now));
              setEndDate(ymd(end));
            }}
            className="inline-flex items-center space-x-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium shadow-sm transition"
          >
            <Plus className="w-4 h-4" />
            <span>Launch New Engagement</span>
          </button>
        )}
      </div>

      {/* Engagements List */}
      <div className="space-y-4">
        {isLoading ? (
          <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-slate-500 text-xs">
            Loading engagements...
          </div>
        ) : (engagements || []).length === 0 ? (
          <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-slate-500 text-xs">
            No engagements active. Click "Launch New Engagement" above.
          </div>
        ) : (
          (engagements || []).map((eng: any) => (
            <div
              key={eng.engagement_id}
              className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm hover:border-blue-400 transition flex flex-col md:flex-row md:items-center justify-between gap-6"
            >
              <div className="space-y-2 flex-1">
                <div className="flex items-center space-x-3">
                  <div className="w-9 h-9 rounded-lg bg-blue-100 text-blue-700 flex items-center justify-center font-bold text-sm shrink-0">
                    <Briefcase className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="flex items-center space-x-2">
                      <h3 className="font-semibold text-slate-900 text-sm">{eng.client?.client_name}</h3>
                      <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                        {eng.audit_type?.audit_name}
                      </span>
                    </div>
                    <span className="text-[10px] text-slate-400 font-mono">
                      ENG-ID #{eng.engagement_id} • Created by {eng.creator?.name}
                    </span>
                  </div>
                </div>

                {/* Duration & 45-day status */}
                <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 pt-1">
                  <span className="flex items-center space-x-1">
                    <Clock className="w-3.5 h-3.5 text-slate-400" />
                    <span>
                      {new Date(eng.start_date).toLocaleDateString()} &rarr;{' '}
                      {new Date(eng.end_date).toLocaleDateString()}
                    </span>
                  </span>

                  <span className="px-2 py-0.5 rounded font-mono text-[11px] font-semibold bg-slate-100 text-slate-800 border border-slate-200">
                    {eng.durationDays} Days Duration
                  </span>

                  {eng.durationDays <= 45 ? (
                    <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 flex items-center space-x-1">
                      <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                      <span>Compliant (≤ 45 Days)</span>
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-red-50 text-red-800 border border-red-200 flex items-center space-x-1">
                      <AlertTriangle className="w-3 h-3 text-red-600" />
                      <span>Exceeds 45-Day Cap</span>
                    </span>
                  )}

                  {(eng.period_from || eng.period_to || canCreateEngagement) && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200">
                      Period: {eng.period_from || eng.period_to ? `${fmtDate(eng.period_from)} – ${fmtDate(eng.period_to)}` : 'Not set'}
                      {canCreateEngagement && (
                        <button
                          type="button"
                          title="Edit the period of engagement"
                          onClick={() => {
                            setPeriodError(null);
                            setEditPeriodFrom(toInput(eng.period_from));
                            setEditPeriodTo(toInput(eng.period_to));
                            setPeriodEng(eng);
                          }}
                          className="ml-0.5 text-indigo-500 hover:text-indigo-800 cursor-pointer"
                        >
                          <PenLine className="w-3 h-3" />
                        </button>
                      )}
                    </span>
                  )}

                  {eng.udin && (
                    <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-purple-50 text-purple-800 border border-purple-200 font-mono">
                      UDIN: {eng.udin}
                    </span>
                  )}
                </div>

                {/* Signing & Archival dates (visible to partners only) */}
                {eng.can_view_partner_dates && (
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 font-semibold">
                      <PenLine className="w-3 h-3" /> Signing Date: {fmtDate(eng.signing_date)}
                    </span>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 font-semibold">
                      <Archive className="w-3 h-3" /> Archival Date: {fmtDate(eng.archival_date)}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setDatesError(null);
                        setEditSigning(toInput(eng.signing_date));
                        setEditArchival(toInput(eng.archival_date));
                        setEditBackdateReason('');
                        setDatesEng(eng);
                      }}
                      className="px-2 py-0.5 rounded border border-emerald-300 text-emerald-700 hover:bg-emerald-50 font-semibold cursor-pointer"
                    >
                      Set Dates
                    </button>
                  </div>
                )}

                {/* Team Members List */}
                <div className="flex items-center space-x-2 text-xs text-slate-500">
                  <Users className="w-3.5 h-3.5 text-slate-400" />
                  <span>Assigned Team:</span>
                  <div className="flex items-center space-x-1">
                    {eng.team_members?.map((tm: any) => (
                      <span
                        key={tm.engagement_team_id}
                        className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-medium"
                      >
                        {tm.user?.name} ({tm.assigned_role})
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              {/* Progress & Link to Working Papers */}
              <div className="flex flex-col items-end space-y-2 shrink-0">
                <div className="text-right">
                  <div className="text-lg font-bold text-slate-900">{eng.stats?.percent || 0}%</div>
                  <div className="text-[10px] text-slate-400">
                    {eng.stats?.completedOrPending || 0} / {eng.stats?.total || 49} Procedures Completed / Reviewed
                  </div>
                </div>

                <div className="w-36 bg-slate-100 rounded-full h-2 overflow-hidden">
                  <div
                    className="bg-blue-600 h-2 rounded-full"
                    style={{ width: `${eng.stats?.percent || 0}%` }}
                  ></div>
                </div>

                <Link
                  to={`/engagements/${eng.engagement_id}/checklist`}
                  className="mt-1 inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition shadow-sm"
                >
                  <ListChecks className="w-3.5 h-3.5" />
                  <span>Open Checklist</span>
                  <ArrowRight className="w-3 h-3" />
                </Link>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Launch Engagement Modal with Strict 45-Day Period Validation */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4">
          {/* Header and footer stay in view; only the form fields scroll */}
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Launch New Audit Engagement"
            className="bg-white rounded-2xl shadow-xl border border-slate-200 max-w-xl w-full max-h-[calc(100vh-2rem)] flex flex-col text-xs overflow-hidden"
          >
            <div className="shrink-0 flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <div>
                <h3 className="text-base font-bold text-slate-900">Launch New Audit Engagement</h3>
              </div>
              <span className="px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-mono text-[10px] font-bold">
                Max 45 Days Rule
              </span>
            </div>

            <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col">
              <div className="flex-1 min-h-0 overflow-y-auto px-6 py-4 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Corporate Client *</label>
                  <select
                    required
                    value={clientId}
                    onChange={(e) => setClientId(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  >
                    <option value="">Select Corporate Client</option>
                    {clients?.map((c) => (
                      <option key={c.client_id} value={c.client_id}>
                        {c.client_name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Audit Framework *</label>
                  <select
                    required
                    value={auditTypeId}
                    onChange={(e) => setAuditTypeId(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  >
                    {auditTypes?.map((t) => (
                      <option key={t.audit_type_id} value={t.audit_type_id}>
                        {t.audit_name}
                      </option>
                    ))}
                  </select>
                  {typeEmpty && (
                    <p className="mt-1 text-[10px] font-semibold text-amber-700">
                      This framework's checklist library has not been uploaded yet (Settings → Checklist Library).
                    </p>
                  )}
                </div>
              </div>

              {/* Period of engagement: the financial period under audit */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Period of Engagement: From</label>
                  <input
                    type="date"
                    value={periodFrom}
                    onChange={(e) => setPeriodFrom(e.target.value)}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Period of Engagement: To</label>
                  <input
                    type="date"
                    value={periodTo}
                    min={periodFrom || undefined}
                    onChange={(e) => setPeriodTo(e.target.value)}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  />
                </div>
              </div>

              {/* Date pickers with Live 45-day calculation */}
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-800">Audit Period</span>
                  <span
                    className={`font-mono text-xs font-bold px-2 py-0.5 rounded ${
                      isOver45Days
                        ? 'bg-red-100 text-red-700'
                        : calculatedDuration > 0
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-slate-200 text-slate-600'
                    }`}
                  >
                    {calculatedDuration} / 45 Days Allowed
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">Start Date *</label>
                    <input
                      type="date"
                      required
                      min={today}
                      value={startDate}
                      onChange={(e) => setStartDate(e.target.value)}
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                    />
                    {startDate && startDate < today && (
                      <p className="mt-1 text-[10px] font-semibold text-red-600">Back-dated entry not allowed: pick today or a later date.</p>
                    )}
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">Target End Date *</label>
                    <input
                      type="date"
                      required
                      min={startDate || today}
                      value={endDate}
                      onChange={(e) => setEndDate(e.target.value)}
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                    />
                    {endDate && endDate < today && (
                      <p className="mt-1 text-[10px] font-semibold text-red-600">Back-dated entry not allowed: pick today or a later date.</p>
                    )}
                  </div>
                </div>

                {isOver45Days && (
                  <div className="p-2.5 rounded-lg bg-red-100 border border-red-300 text-red-800 text-[11px] flex items-center space-x-2">
                    <ShieldAlert className="w-4 h-4 text-red-600 shrink-0" />
                    <span>
                      <strong>STRICT AUDIT VIOLATION:</strong> The scheduled period of {calculatedDuration} days exceeds the 45-day maximum window mandated by audit regulations.
                    </span>
                  </div>
                )}
              </div>

              {/* Signing & Archival Date (shown to partners) */}
              {isPartner && (
                <div className="p-3.5 rounded-xl bg-emerald-50/60 border border-emerald-200 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-emerald-900">Signing Date & Archival Date</span>
                    <span className="text-[10px] font-bold text-emerald-700 uppercase">Partner</span>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] text-slate-600 mb-1">Signing Date</label>
                      <input
                        type="date"
                        value={signingDate}
                        onChange={(e) => {
                          setSigningDate(e.target.value);
                          if (!archivalDate) setArchivalDate(suggestArchival(e.target.value));
                        }}
                        className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                      />
                      {signingDate && signingDate < today && (
                        <p className="mt-1 text-[10px] font-semibold text-amber-700">Back-dated: a reason is required and is recorded in the audit trail.</p>
                      )}
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-600 mb-1">Archival Date</label>
                      <input
                        type="date"
                        value={archivalDate}
                        min={signingDate && signingDate > today ? signingDate : today}
                        onChange={(e) => setArchivalDate(e.target.value)}
                        className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                      />
                      {archivalDate && archivalDate < today && (
                        <p className="mt-1 text-[10px] font-semibold text-red-600">Back-dated entry not allowed: pick today or a later date.</p>
                      )}
                    </div>
                  </div>
                  {signingDate && signingDate < today && (
                    <div>
                      <label className="block text-[11px] text-slate-600 mb-1">Reason for back-dated signing date *</label>
                      <input
                        type="text"
                        value={backdateReason}
                        maxLength={500}
                        onChange={(e) => setBackdateReason(e.target.value)}
                        placeholder="e.g. Report signed on this date; engagement entered in the software later"
                        className="w-full px-3 py-1.5 border border-amber-300 rounded-lg bg-white focus:ring-2 focus:ring-amber-500 focus:outline-none"
                      />
                    </div>
                  )}
                  <p className="text-[10px] text-emerald-800">Archival date is suggested as 60 days after signing; you can change it.</p>
                </div>
              )}

              {/* Team assignment: all staff, multi-select, nothing auto-assigned */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="block font-semibold text-slate-700">Audit Team Assignment *</label>
                  <input
                    type="search"
                    value={staffSearch}
                    onChange={(e) => setStaffSearch(e.target.value)}
                    placeholder="Search staff..."
                    aria-label="Search staff"
                    className="w-40 px-2.5 py-1 border border-slate-300 rounded-lg bg-white text-[11px] focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {[
                    { title: 'Performed By', ids: performerIds, set: setPerformerIds, other: reviewerIds },
                    { title: 'Reviewed By', ids: reviewerIds, set: setReviewerIds, other: performerIds },
                  ].map(({ title, ids, set, other }) => (
                    <fieldset key={title} className="min-w-0 rounded-lg border border-slate-300 bg-white">
                      <legend className="ml-2 px-1 text-[10px] text-slate-500 uppercase font-semibold">
                        {title} ({ids.length} selected)
                      </legend>
                      <div className="max-h-40 overflow-y-auto px-2 pb-2 space-y-0.5">
                        {activeStaff
                          .filter((u) => !staffSearch || `${u.name} ${u.role}`.toLowerCase().includes(staffSearch.toLowerCase()))
                          .map((u) => {
                            const checked = ids.includes(u.user_id);
                            const taken = other.includes(u.user_id);
                            return (
                              <label
                                key={u.user_id}
                                title={taken ? `Already selected under the other list` : `${u.name} (${u.role})`}
                                className={`flex items-center gap-2 px-1.5 py-1 rounded text-[11px] ${
                                  taken ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer hover:bg-slate-50'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  disabled={taken}
                                  checked={checked}
                                  onChange={() => set(checked ? ids.filter((x) => x !== u.user_id) : [...ids, u.user_id])}
                                  className="accent-blue-600"
                                />
                                <span className="min-w-0 flex-1 font-medium text-slate-800 truncate">{u.name}</span>
                                <span className="text-[10px] text-slate-400 shrink-0 whitespace-nowrap">{u.role}</span>
                              </label>
                            );
                          })}
                        {activeStaff.length === 0 && <p className="text-[11px] text-slate-400 p-1">No staff found.</p>}
                      </div>
                    </fieldset>
                  ))}
                </div>
                <div>
                  <label className="block text-[10px] text-slate-500 uppercase">Partner</label>
                  <select
                    value={partnerId}
                    onChange={(e) => setPartnerId(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white text-xs"
                  >
                    <option value="">Not assigned</option>
                    {activeStaff
                      .filter((u) => ['Partner', 'Quality Partner'].includes(u.role))
                      .map((u) => (
                        <option key={u.user_id} value={u.user_id}>
                          {u.name}
                        </option>
                      ))}
                  </select>
                </div>
                <p className="text-[10px] text-slate-500">Everyone selected gets an email when the engagement is created.</p>
              </div>

              </div>
              {errorMsg && (
                <div role="alert" className="shrink-0 mx-6 mt-3 p-3 rounded-lg bg-red-50 text-red-700 border border-red-200 text-xs flex items-center space-x-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-red-600" />
                  <span>{errorMsg}</span>
                </div>
              )}
              <div className="shrink-0 flex items-center justify-end gap-3 px-6 py-3.5 mt-3 border-t border-slate-200 bg-slate-50">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-4 py-2 border border-slate-300 bg-white rounded-lg text-slate-700 hover:bg-slate-100 transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isOver45Days || typeEmpty || createEngagementMutation.isPending}
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-medium shadow-sm transition disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  {createEngagementMutation.isPending ? 'Creating...' : 'Create Checklist'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Partner: Signing & Archival dates modal */}
      {datesEng && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 max-w-md w-full p-6 text-xs space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">Signing & Archival Dates</h3>
                <p className="text-slate-500">
                  {datesEng.client?.client_name} — {datesEng.audit_type?.audit_name}
                </p>
              </div>
              <button onClick={() => setDatesEng(null)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            {datesError && <div className="p-2.5 rounded bg-red-50 text-red-700 border border-red-200">{datesError}</div>}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Signing Date</label>
                <input
                  type="date"
                  value={editSigning}
                  onChange={(e) => {
                    setEditSigning(e.target.value);
                    if (!editArchival) setEditArchival(suggestArchival(e.target.value));
                  }}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Archival Date</label>
                <input
                  type="date"
                  value={editArchival}
                  min={editSigning || undefined}
                  onChange={(e) => setEditArchival(e.target.value)}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            {editSigning && editSigning < today && editSigning !== toInput(datesEng.signing_date) && (
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Reason for back-dated signing date *</label>
                <input
                  type="text"
                  value={editBackdateReason}
                  maxLength={500}
                  onChange={(e) => setEditBackdateReason(e.target.value)}
                  placeholder="Recorded in the audit trail"
                  className="w-full px-3 py-1.5 border border-amber-300 rounded-lg"
                />
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                onClick={() => setDatesEng(null)}
                className="px-4 py-2 border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  setDatesError(null);
                  if (editSigning && editSigning < today && editSigning !== toInput(datesEng.signing_date) && !editBackdateReason.trim()) {
                    setDatesError('Enter the reason for the back-dated signing date.');
                    return;
                  }
                  saveDatesMutation.mutate();
                }}
                disabled={saveDatesMutation.isPending}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-semibold disabled:opacity-50 cursor-pointer"
              >
                {saveDatesMutation.isPending ? 'Saving...' : 'Save Dates'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Period of engagement modal */}
      {periodEng && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 max-w-md w-full p-6 text-xs space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">Period of Engagement</h3>
                <p className="text-slate-500">
                  {periodEng.client?.client_name} — {periodEng.audit_type?.audit_name}
                </p>
              </div>
              <button onClick={() => setPeriodEng(null)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            {periodError && <div className="p-2.5 rounded bg-red-50 text-red-700 border border-red-200">{periodError}</div>}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">From</label>
                <input type="date" value={editPeriodFrom} onChange={(e) => setEditPeriodFrom(e.target.value)} className="w-full px-3 py-1.5 border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">To</label>
                <input
                  type="date"
                  value={editPeriodTo}
                  min={editPeriodFrom || undefined}
                  onChange={(e) => setEditPeriodTo(e.target.value)}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <p className="text-[10px] text-slate-500">Changes are recorded in the audit trail.</p>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button onClick={() => setPeriodEng(null)} className="px-4 py-2 border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50 cursor-pointer">
                Cancel
              </button>
              <button
                onClick={() => {
                  setPeriodError(null);
                  if (editPeriodFrom && editPeriodTo && editPeriodTo < editPeriodFrom) {
                    setPeriodError('The "to" date cannot be before the "from" date.');
                    return;
                  }
                  savePeriodMutation.mutate();
                }}
                disabled={savePeriodMutation.isPending}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-semibold disabled:opacity-50 cursor-pointer"
              >
                {savePeriodMutation.isPending ? 'Saving...' : 'Save Period'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

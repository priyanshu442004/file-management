import React, { useState } from 'react';
import { ScrollTable } from '../components/ScrollTable';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import api from '../services/api';
import { useAuth } from '../context/AuthContext';
import {
  Building2,
  Users,
  Briefcase,
  FileCheck,
  TrendingUp,
  Download,
  X,
  ChevronRight,
  ChevronLeft,
  ExternalLink,
} from 'lucide-react';

export const Dashboard: React.FC = () => {
  const { user } = useAuth();
  // Overview is split across two pages, switched with the pagination bar at the bottom
  const [activeTab, setActiveTab] = useState<'page1' | 'page2'>('page1');
  const goToPage = (page: 'page1' | 'page2') => {
    setActiveTab(page);
    document.querySelector('main')?.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const [selectedClientModal, setSelectedClientModal] = useState<any | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ['dashboardMetrics'],
    queryFn: async () => {
      const res = await api.get('/dashboard/metrics');
      return res.data.data;
    },
  });

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="p-4 bg-red-50 text-red-700 rounded-lg text-sm">
        Failed to load audit metrics. Please ensure backend is running.
      </div>
    );
  }

  const {
    summary = {},
    phaseBreakdown = [],
    engagementTimeline = [],
    recentLogs = [],
    clientsList = [],
    evidenceFilesCount = 38,
  } = data;

  const activeEng = engagementTimeline[0] || {
    client_name: 'Apex Global Technologies Ltd.',
    audit_name: 'Limited Review (SEBI LODR & SRE 2410)',
    totalDays: 30,
    elapsedDays: 12,
    remainingDays: 18,
    isCompliant45Days: true,
    start_date: '2026-11-12',
    end_date: '2026-12-12',
  };

  const statusCounts = summary.statusCounts || {
    notStarted: 26,
    started: 9,
    inProgress: 7,
    pending: 7,
    total: 49,
  };

  const totalItems = statusCounts.total || 49;
  const notStartedCount = statusCounts.notStarted ?? 26;
  const startedCount = statusCounts.started ?? 9;
  const inProgressCount = statusCounts.inProgress ?? 7;
  const pendingCount = statusCounts.pending ?? 7;

  const notStartedPct = Math.round((notStartedCount / totalItems) * 100);
  const startedPct = Math.round((startedCount / totalItems) * 100);
  const inProgressPct = Math.round((inProgressCount / totalItems) * 100);
  const pendingPct = Math.round((pendingCount / totalItems) * 100);

  const circ = 238.76;
  const notStartedDash = ((notStartedCount / totalItems) * circ).toFixed(1);
  const startedDash = ((startedCount / totalItems) * circ).toFixed(1);
  const inProgressDash = ((inProgressCount / totalItems) * circ).toFixed(1);
  const pendingDash = ((pendingCount / totalItems) * circ).toFixed(1);

  const startedOffset = (-((notStartedCount / totalItems) * circ)).toFixed(1);
  const inProgOffset = (-(((notStartedCount + startedCount) / totalItems) * circ)).toFixed(1);
  const pendingOffset = (-(((notStartedCount + startedCount + inProgressCount) / totalItems) * circ)).toFixed(1);

  const overallProgress = summary?.overallProgressPercent ?? 26;

  // Monthly client onboarding cumulative data
  const onboardingMonths = [
    { month: 'Jun', count: 0 },
    { month: 'Jul', count: 1 },
    { month: 'Aug', count: 1 },
    { month: 'Sep', count: 1 },
    { month: 'Oct', count: 2 },
    { month: 'Nov', count: 3, isLatest: true },
  ];

  // Dynamic Phase Breakdown from Backend
  const displayPhases = phaseBreakdown.length > 0 ? phaseBreakdown.map((p: any) => ({
    name: p.phase,
    procs: p.total,
    pct: p.percent,
    notStarted: p.notStarted ?? 0,
    started: p.started ?? 0,
    inProg: p.inProgress ?? 0,
    pending: p.completed ?? 0,
  })) : [
    { name: '1 Planning', procs: 8, pct: 69, notStarted: 1, started: 2, inProg: 1, pending: 4 },
    { name: '2 Inquiries & Analytics', procs: 9, pct: 42, notStarted: 3, started: 2, inProg: 2, pending: 2 },
    { name: '3 Financial Statements', procs: 14, pct: 20, notStarted: 8, started: 3, inProg: 2, pending: 1 },
    { name: '4 SEBI LODR', procs: 10, pct: 8, notStarted: 8, started: 1, inProg: 1, pending: 0 },
    { name: '5 Completion & Reporting', procs: 8, pct: 0, notStarted: 8, started: 0, inProg: 0, pending: 0 },
  ];

  // Dynamic Clients List from Backend
  const displayClients = clientsList && clientsList.length > 0 ? clientsList : [
    { client_id: 1, client_name: 'Apex Global Technologies Ltd.', engagement_name: 'Limited Review | 26% complete', status: 'In Review' },
    { client_id: 2, client_name: 'Zenith Heavy Engineering Ltd.', engagement_name: 'Onboarded | no engagement yet', status: 'Ready' },
    { client_id: 3, client_name: 'Orion Consumer Brands Ltd.', engagement_name: 'Onboarded | no engagement yet', status: 'Ready' },
  ];

  // Team workload rows matching Page 2 of PDF exactly
  const teamWorkload = [
    {
      role: 'Partner',
      code: 'PT',
      task: 'Awaiting Phase 5: partner sign-off and UDIN',
      assigned: 6,
      notStarted: 6,
      started: 0,
      inProgress: 0,
      pending: 0,
      progress: 0,
      color: 'bg-blue-600 text-white',
    },
    {
      role: 'Admin',
      code: 'AD',
      task: 'Client and engagement set-up, access control',
      assigned: '-',
      notStarted: '-',
      started: '-',
      inProgress: '-',
      pending: '-',
      statusText: 'Set-up complete',
      color: 'bg-slate-400 text-white',
    },
    {
      role: 'Manager',
      code: 'MG',
      task: 'Engagement letter terms, prior-period reports',
      assigned: 9,
      notStarted: 1,
      started: 2,
      inProgress: 1,
      pending: 5,
      progress: 67,
      color: 'bg-purple-600 text-white',
    },
    {
      role: 'Quality Partner',
      code: 'QP',
      task: 'Reviewing submitted items from Phases 1 to 3',
      assigned: '-',
      notStarted: '-',
      started: '-',
      inProgress: '-',
      pending: '-',
      statusText: '7 in review queue',
      color: 'bg-slate-500 text-white',
    },
    {
      role: 'Senior',
      code: 'SR',
      task: 'Revenue testing (Ind AS 115), variance analysis',
      assigned: 18,
      notStarted: 10,
      started: 4,
      inProgress: 3,
      pending: 1,
      progress: 19,
      color: 'bg-teal-600 text-white',
    },
    {
      role: 'Article Trainee',
      code: 'AT',
      task: 'Receivables ageing and ECL, inventory movements',
      assigned: 16,
      notStarted: 9,
      started: 3,
      inProgress: 3,
      pending: 1,
      progress: 20,
      color: 'bg-amber-500 text-white',
    },
  ];

  return (
    <div className="space-y-6">
      {/* 360 Dashboard Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-3 border-b border-slate-200">
        <div>
          <h1 className="text-2xl font-black tracking-tight text-slate-900">
            360° Audit Dashboard
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {activeTab === 'page2'
              ? 'Timeline, team workload, review trail and open decisions'
              : 'Engagement overview as of 24 Nov 2026 | Clients, engagements, progress and team activity in one view'}
          </p>
        </div>

        {/* Download PDF */}
        <div className="flex items-center space-x-2">
          <a
            href="/Audit_360_Dashboard_Report.pdf"
            download="Audit_360_Dashboard_Report.pdf"
            className="inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200 transition shadow-xs"
            title="Download exact 360 Dashboard PDF"
          >
            <Download className="w-3.5 h-3.5 text-blue-600" />
            <span>PDF</span>
          </a>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* PAGE 1 CONTENT: OVERVIEW (TOP METRICS, PROGRESS, CLIENTS, PIPELINE)      */}
      {/* ========================================================================= */}
      {activeTab === 'page1' && (
        <div className="space-y-6 pt-2">

          {/* Top 5 Stat Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            {/* 1. Clients */}
            <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-xs flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                  Clients
                </span>
                <div className="w-6 h-6 rounded-md bg-blue-50 flex items-center justify-center text-blue-600">
                  <Building2 className="w-3.5 h-3.5" />
                </div>
              </div>
              <div className="mt-3 flex items-baseline justify-between">
                <span className="text-3xl font-extrabold text-slate-900">
                  {summary.clientsCount || 3}
                </span>
                <span className="text-[11px] font-semibold text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded">
                  Active Portfolios
                </span>
              </div>
            </div>

            {/* 2. Staff */}
            <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-xs flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                  Staff
                </span>
                <div className="w-6 h-6 rounded-md bg-purple-50 flex items-center justify-center text-purple-600">
                  <Users className="w-3.5 h-3.5" />
                </div>
              </div>
              <div className="mt-3 flex items-baseline justify-between">
                <span className="text-3xl font-extrabold text-slate-900">
                  {summary.usersCount || 6}
                </span>
                <span className="text-[11px] font-medium text-slate-500">
                  All 7 Roles
                </span>
              </div>
            </div>

            {/* 3. Engagements */}
            <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-xs flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                  Engagements
                </span>
                <div className="w-6 h-6 rounded-md bg-indigo-50 flex items-center justify-center text-indigo-600">
                  <Briefcase className="w-3.5 h-3.5" />
                </div>
              </div>
              <div className="mt-3 flex items-baseline justify-between">
                <span className="text-3xl font-extrabold text-slate-900">
                  {summary.engagementsCount || 1}
                </span>
                <span className="text-[11px] font-medium text-slate-500">
                  1 In Review
                </span>
              </div>
            </div>

            {/* 4. Procedures */}
            <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-xs flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                  Procedures
                </span>
                <div className="w-6 h-6 rounded-md bg-teal-50 flex items-center justify-center text-teal-600">
                  <FileCheck className="w-3.5 h-3.5" />
                </div>
              </div>
              <div className="mt-3 flex items-baseline justify-between">
                <span className="text-3xl font-extrabold text-slate-900">
                  {statusCounts.total || 49}
                </span>
                <span className="text-[11px] font-semibold text-blue-600">
                  49 Review Items
                </span>
              </div>
            </div>

            {/* 5. Audit Progress */}
            <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-xs flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                  Audit Progress
                </span>
                <div className="w-6 h-6 rounded-md bg-emerald-50 flex items-center justify-center text-emerald-600">
                  <TrendingUp className="w-3.5 h-3.5" />
                </div>
              </div>
              <div className="mt-3 flex items-baseline justify-between">
                <span className="text-3xl font-extrabold text-emerald-600">
                  {overallProgress}%
                </span>
                <span className="text-[11px] font-medium text-slate-500">
                  Overall Weighted
                </span>
              </div>
            </div>
          </div>

          {/* ENGAGEMENT SCHEDULE & DURATION TRACKER */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 mb-3 border-b border-slate-100">
              <h2 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                Engagement Schedule & Duration Tracker
              </h2>
              <div className="flex items-center space-x-4 text-xs font-medium">
                <div className="flex items-center space-x-1.5">
                  <span className="w-2 h-2 rounded-full bg-blue-300"></span>
                  <span className="text-slate-600">Time elapsed 40%</span>
                </div>
                <div className="flex items-center space-x-1.5">
                  <span className="w-2 h-2 rounded-full bg-blue-600"></span>
                  <span className="text-slate-600">Work completed 26%</span>
                </div>
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <span className="font-bold text-slate-900 text-sm">
                    {activeEng.client_name}
                  </span>
                  <span className="ml-2 text-xs text-slate-500">
                    ({activeEng.audit_name})
                  </span>
                </div>
                <div className="flex items-center space-x-3 text-xs">
                  <span className="text-slate-600">
                    Duration: <strong>{activeEng.totalDays} Days</strong> / 45 Days Max
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full font-bold text-[10px] bg-emerald-100 text-emerald-800 border border-emerald-200">
                    COMPLIANT (within 45d)
                  </span>
                </div>
              </div>

              {/* Two-Layer Progress Bar (Elapsed vs Completed) */}
              <div className="relative w-full bg-slate-100 rounded-full h-3 overflow-hidden">
                <div
                  className="absolute top-0 left-0 h-3 bg-blue-200/80 rounded-full"
                  style={{ width: '40%' }}
                ></div>
                <div
                  className="absolute top-0 left-0 h-3 bg-blue-600 rounded-full"
                  style={{ width: '26%' }}
                ></div>
              </div>

              <div className="flex justify-between items-center text-[11px] text-slate-500 font-medium">
                <span>Start: 12 Nov 2026</span>
                <span className="font-semibold text-slate-700">18 Days Remaining</span>
                <span>Target End: 12 Dec 2026</span>
              </div>
            </div>
          </div>

          {/* Middle Row (3 Cards): Progress by Phase | Status Mix Donut | Client Portfolio */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Card 1: AUDIT PROGRESS BY PHASE */}
            <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-5 flex flex-col justify-between">
              <div>
                <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                  Audit Progress By Phase
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  49 procedures across 5 checklist phases, split by work-item status
                </p>

                {/* 5 Phase Progress Bars */}
                <div className="mt-4 space-y-3.5">
                  {displayPhases.map((p: any) => (
                    <div key={p.name} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-800">{p.name}</span>
                        <div className="flex items-center space-x-2">
                          <span className="text-[11px] text-slate-400">{p.procs} procedures</span>
                          <span className="font-bold text-slate-900 w-8 text-right">{p.pct}%</span>
                        </div>
                      </div>

                      {/* Stacked colored segments */}
                      <div className="w-full h-2 rounded-full bg-slate-100 flex overflow-hidden">
                        <div
                          style={{ width: `${p.procs > 0 ? (p.pending / p.procs) * 100 : 0}%` }}
                          className="bg-purple-600 h-full"
                          title={`Completed / Reviewed: ${p.pending}`}
                        ></div>
                        <div
                          style={{ width: `${p.procs > 0 ? (p.inProg / p.procs) * 100 : 0}%` }}
                          className="bg-blue-600 h-full"
                          title={`In Progress: ${p.inProg}`}
                        ></div>
                        <div
                          style={{ width: `${p.procs > 0 ? (p.started / p.procs) * 100 : 0}%` }}
                          className="bg-amber-500 h-full"
                          title={`Started: ${p.started}`}
                        ></div>
                        <div
                          style={{ width: `${p.procs > 0 ? (p.notStarted / p.procs) * 100 : 0}%` }}
                          className="bg-slate-300 h-full"
                          title={`Not Started: ${p.notStarted}`}
                        ></div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Legend */}
              <div className="mt-5 pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between text-[10px] text-slate-500 font-medium">
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-xs bg-slate-300"></span> Not started
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-xs bg-amber-500"></span> Started
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-xs bg-blue-600"></span> In Progress
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-xs bg-purple-600"></span> Completed / Reviewed
                </span>
              </div>
            </div>

            {/* Card 2: PROCEDURE STATUS MIX (Donut Chart) */}
            <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-5 flex flex-col justify-between">
              <div>
                <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                  Procedure Status Mix
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  All {totalItems} working items
                </p>

                {/* Donut Chart SVG */}
                <div className="relative flex items-center justify-center my-4 h-40">
                  <svg className="w-36 h-36 transform -rotate-90" viewBox="0 0 100 100">
                    <circle cx="50" cy="50" r="38" fill="none" stroke="#f1f5f9" strokeWidth="14" />
                    {/* 1. Not Started */}
                    <circle
                      cx="50"
                      cy="50"
                      r="38"
                      fill="none"
                      stroke="#cbd5e1"
                      strokeWidth="14"
                      strokeDasharray={`${notStartedDash} ${circ}`}
                      strokeDashoffset="0"
                    />
                    {/* 2. Started */}
                    <circle
                      cx="50"
                      cy="50"
                      r="38"
                      fill="none"
                      stroke="#f59e0b"
                      strokeWidth="14"
                      strokeDasharray={`${startedDash} ${circ}`}
                      strokeDashoffset={startedOffset}
                    />
                    {/* 3. In Progress */}
                    <circle
                      cx="50"
                      cy="50"
                      r="38"
                      fill="none"
                      stroke="#2563eb"
                      strokeWidth="14"
                      strokeDasharray={`${inProgressDash} ${circ}`}
                      strokeDashoffset={inProgOffset}
                    />
                    {/* 4. Completed / Reviewed */}
                    <circle
                      cx="50"
                      cy="50"
                      r="38"
                      fill="none"
                      stroke="#9333ea"
                      strokeWidth="14"
                      strokeDasharray={`${pendingDash} ${circ}`}
                      strokeDashoffset={pendingOffset}
                    />
                  </svg>
                  {/* Center Text */}
                  <div className="absolute text-center">
                    <div className="text-2xl font-black text-slate-900 leading-none">{totalItems}</div>
                    <div className="text-[10px] text-slate-500 font-semibold uppercase mt-0.5">procedures</div>
                  </div>
                </div>

                {/* Status Stats Grid */}
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="p-2 rounded-lg bg-slate-50 border border-slate-100 flex items-center justify-between">
                    <div className="flex items-center space-x-1.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-slate-400"></span>
                      <span className="text-slate-600 text-[11px]">Not started</span>
                    </div>
                    <span className="font-bold text-slate-900">{notStartedCount} ({notStartedPct}%)</span>
                  </div>

                  <div className="p-2 rounded-lg bg-amber-50/50 border border-amber-100 flex items-center justify-between">
                    <div className="flex items-center space-x-1.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-amber-500"></span>
                      <span className="text-slate-600 text-[11px]">Started</span>
                    </div>
                    <span className="font-bold text-amber-900">{startedCount} ({startedPct}%)</span>
                  </div>

                  <div className="p-2 rounded-lg bg-blue-50/50 border border-blue-100 flex items-center justify-between">
                    <div className="flex items-center space-x-1.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-blue-600"></span>
                      <span className="text-slate-600 text-[11px]">In Progress</span>
                    </div>
                    <span className="font-bold text-blue-900">{inProgressCount} ({inProgressPct}%)</span>
                  </div>

                  <div className="p-2 rounded-lg bg-purple-50/50 border border-purple-100 flex items-center justify-between">
                    <div className="flex items-center space-x-1.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-purple-600"></span>
                      <span className="text-slate-600 text-[11px]">Completed / Reviewed</span>
                    </div>
                    <span className="font-bold text-purple-900">{pendingCount} ({pendingPct}%)</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Card 3: CLIENT PORTFOLIO & ONBOARDING */}
            <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-5 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                    Client Portfolio & Onboarding
                  </h3>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
                    +{displayClients.length} clients
                  </span>
                </div>

                <div className="flex items-baseline space-x-2 my-2">
                  <span className="text-2xl font-black text-slate-900">{displayClients.length}</span>
                  <span className="text-xs text-slate-500">active clients</span>
                </div>

                {/* Client List (Scrollable) */}
                <div className="mt-3 space-y-2.5 max-h-[270px] overflow-y-auto pr-1.5 p-0.5">
                  {displayClients.map((c: any) => (
                    <div
                      key={c.client_id}
                      onClick={() => setSelectedClientModal(c)}
                      className={`p-3.5 rounded-xl border cursor-pointer hover:border-blue-400 hover:shadow-sm transition group ${selectedClientModal?.client_id === c.client_id
                        ? 'border-blue-500 bg-blue-50/70 ring-2 ring-blue-400'
                        : c.status === 'In Review'
                          ? 'border-blue-200 bg-blue-50/30'
                          : 'border-slate-200 bg-slate-50'
                        }`}
                      title="Click to view client audit progress"
                    >
                      <div className="flex items-center justify-between">
                        <div>
                          <h4 className="text-xs font-bold text-slate-900 group-hover:text-blue-700 transition">
                            {c.client_name}
                          </h4>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            {c.engagement_name}
                          </p>
                        </div>
                        <span
                          className={`px-2.5 py-1 rounded-full text-[10px] font-bold ${c.status === 'In Review'
                            ? 'bg-blue-100 text-blue-800'
                            : 'bg-slate-200 text-slate-700'
                            }`}
                        >
                          {c.status}
                        </span>
                      </div>

                      {/* Client Progress Bar & Click CTA */}
                      <div className="mt-2.5 pt-2 border-t border-slate-200/60">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-slate-500 font-medium">Progress</span>
                          <span className="font-bold text-slate-900">{c.progress ?? 0}%</span>
                        </div>
                        <div className="w-full bg-slate-200 rounded-full h-1.5 mt-1 overflow-hidden">
                          <div
                            style={{ width: `${c.progress ?? 0}%` }}
                            className={`h-full rounded-full transition-all ${(c.progress ?? 0) > 0 ? 'bg-blue-600' : 'bg-slate-300'
                              }`}
                          ></div>
                        </div>
                        <div className="flex items-center justify-between mt-1 text-[10px] text-blue-600 font-semibold group-hover:underline">
                          <span>Click to view detailed progress</span>
                          <span>→</span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Bottom Row (3 Cards): Cumulative Onboarding | Pipeline | Key Insights */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Card 1: CLIENT ONBOARDING (CUMULATIVE) */}
            <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-5">
              <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                Client Onboarding (Cumulative)
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                New clients added to the portfolio, Jun to Nov 2026
              </p>

              {/* Bar Chart Visualization */}
              <div className="mt-6 flex items-end justify-between h-36 px-2 pb-2 border-b border-slate-200">
                {onboardingMonths.map((item) => {
                  const barHeight = item.count === 0 ? 4 : (item.count / 3) * 100;
                  return (
                    <div key={item.month} className="flex flex-col items-center gap-1.5 flex-1">
                      <span className="text-[11px] font-bold text-slate-700">
                        {item.count}
                      </span>
                      <div className="w-8 flex items-end justify-center h-24">
                        <div
                          style={{ height: `${barHeight}%` }}
                          className={`w-full rounded-t-md transition-all ${item.isLatest
                            ? 'bg-emerald-600'
                            : item.count > 0
                              ? 'bg-blue-500'
                              : 'bg-slate-200'
                            }`}
                        ></div>
                      </div>
                      <span className="text-[10px] font-semibold text-slate-500">
                        {item.month}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Card 2: ENGAGEMENT PIPELINE */}
            <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-5 flex flex-col justify-between">
              <div>
                <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                  Engagement Pipeline
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Where every engagement sits in its lifecycle
                </p>

                {/* 4 Pipeline Stages */}
                <div className="grid grid-cols-4 gap-2 mt-4 text-center">
                  <div className="p-2.5 rounded-lg border border-slate-200 bg-slate-50">
                    <div className="text-xl font-bold text-slate-700">0</div>
                    <div className="text-[10px] font-semibold text-slate-500 uppercase mt-0.5">
                      Draft
                    </div>
                  </div>

                  <div className="p-2.5 rounded-lg border border-slate-200 bg-slate-50">
                    <div className="text-xl font-bold text-slate-700">0</div>
                    <div className="text-[10px] font-semibold text-slate-500 uppercase mt-0.5">
                      Active
                    </div>
                  </div>

                  <div className="p-2.5 rounded-lg border border-blue-400 bg-blue-50/80 shadow-xs">
                    <div className="text-xl font-black text-blue-700">1</div>
                    <div className="text-[10px] font-bold text-blue-800 uppercase mt-0.5">
                      In Review
                    </div>
                  </div>

                  <div className="p-2.5 rounded-lg border border-slate-200 bg-slate-50">
                      <div className="text-xl font-bold text-slate-700">0</div>
                      <div className="text-[10px] font-semibold text-slate-500 uppercase mt-0.5">
                        Signed off
                      </div>
                    </div>
                  </div>

                  {/* Duration Limit Boxes */}
                  <div className="grid grid-cols-3 gap-2 mt-4 text-center">
                    <div className="p-2 rounded-lg bg-slate-50 border border-slate-100">
                      <div className="text-[10px] text-slate-500 uppercase">Planned</div>
                      <div className="text-xs font-bold text-slate-900">30 days</div>
                    </div>
                    <div className="p-2 rounded-lg bg-slate-50 border border-slate-100">
                      <div className="text-[10px] text-slate-500 uppercase">Maximum</div>
                      <div className="text-xs font-bold text-slate-900">45 days</div>
                    </div>
                    <div className="p-2 rounded-lg bg-slate-50 border border-slate-100">
                      <div className="text-[10px] text-slate-500 uppercase">Buffer</div>
                      <div className="text-xs font-bold text-emerald-700">15 days</div>
                    </div>
                  </div>
                </div>

                <p className="text-[10px] text-slate-400 italic mt-3 text-center">
                  Engagement closes after partner sign-off and UDIN.
                </p>
              </div>

              {/* Card 3: KEY INSIGHTS */}
              <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-5">
                <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                  Key Insights
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  What the numbers say right now
                </p>

                <div className="mt-4 space-y-3 text-xs leading-relaxed">
                  <div className="flex items-start space-x-2.5">
                    <span className="w-2 h-2 rounded-full bg-amber-500 mt-1 shrink-0"></span>
                    <p className="text-slate-700">
                      <strong>Work is behind time:</strong> 26% of work is done against 40% of time elapsed (12 of 30 days).
                  </p>
                </div>

                <div className="flex items-start space-x-2.5">
                  <span className="w-2 h-2 rounded-full bg-purple-600 mt-1 shrink-0"></span>
                  <p className="text-slate-700">
                    <strong>7 procedures are awaiting review:</strong> Clearing them unlocks Inquiries and Financial Statements.
                  </p>
                </div>

                <div className="flex items-start space-x-2.5">
                  <span className="w-2 h-2 rounded-full bg-emerald-600 mt-1 shrink-0"></span>
                  <p className="text-slate-700">
                    <strong>Duration is compliant:</strong> 30 planned days against a 45-day maximum leaves a 15-day buffer.
                  </p>
                </div>

                <div className="flex items-start space-x-2.5">
                  <span className="w-2 h-2 rounded-full bg-blue-600 mt-1 shrink-0"></span>
                  <p className="text-slate-700">
                    <strong>16 of the 18 items</strong> in SEBI LODR and Completion phases have not started yet.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* PAGE 2 CONTENT (EXACT REPLICA OF USER IMAGE media_1795534327878_f34fc68e) */}
      {/* ========================================================================= */}
      {activeTab === 'page2' && (
        <div className="space-y-6">
          {/* 1. ENGAGEMENT TIMELINE (45-DAY WINDOW) GANTT */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-6">
            <div className="mb-4">
              <h2 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                ENGAGEMENT TIMELINE (45-DAY WINDOW)
              </h2>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Indicative phase windows inside the 30-day plan. Shaded area is the buffer up to the 45-day maximum.
              </p>
            </div>

            {/* Interactive Timeline Chart Container */}
            <div className="relative pt-2 pb-10 overflow-x-auto min-w-[760px]">
              {/* Date Header Markers on Top */}
              <div className="relative flex justify-between text-[11px] font-semibold text-slate-500 mb-3 pl-48 pr-2">
                <span className="w-0 text-center">12 Nov</span>
                <span className="w-0 text-center">17 Nov</span>
                <span className="w-0 text-center">22 Nov</span>
                <span className="w-0 text-center">27 Nov</span>
                <span className="w-0 text-center">2 Dec</span>
                <span className="w-0 text-center">7 Dec</span>
                <span className="w-0 text-center">12 Dec</span>
                <span className="w-0 text-center">17 Dec</span>
                <span className="w-0 text-center">22 Dec</span>
                <span className="w-0 text-center">27 Dec</span>
              </div>

              {/* Chart Body with Rows and Shaded Buffer */}
              <div className="relative pl-48 pr-2">
                {/* 15-Day Buffer Zone (from 66.7% to 100%) */}
                <div
                  className="absolute top-0 bottom-0 rounded-r-md border-l border-dashed border-slate-400 pointer-events-none"
                  style={{
                    left: '66.7%',
                    width: '33.3%',
                    backgroundColor: 'rgba(254, 243, 199, 0.55)',
                  }}
                ></div>

                {/* Vertical Red Marker: Today: 24 Nov (at 26.7%) */}
                <div
                  className="absolute top-0 bottom-0 border-l-2 border-red-500 z-20 pointer-events-none"
                  style={{ left: '26.7%' }}
                >
                  <span className="absolute -bottom-6 -left-10 whitespace-nowrap text-[11px] font-bold text-red-600 bg-white px-1">
                    Today: 24 Nov
                  </span>
                </div>

                {/* Planned End Line at 66.7% (12 Dec) */}
                <div
                  className="absolute top-0 bottom-0 border-l border-dashed border-slate-700 z-20 pointer-events-none"
                  style={{ left: '66.7%' }}
                >
                  <span className="absolute -bottom-6 -left-14 whitespace-nowrap text-[11px] font-bold text-slate-700 bg-white px-1">
                    Planned end: 12 Dec
                  </span>
                </div>

                {/* 45-day Max Line at 100% (27 Dec) */}
                <div
                  className="absolute top-0 bottom-0 border-l border-dashed border-slate-700 z-20 pointer-events-none"
                  style={{ left: '100%' }}
                >
                  <span className="absolute -bottom-6 -left-20 whitespace-nowrap text-[11px] font-bold text-slate-700 bg-white px-1">
                    45-day maximum: 27 Dec
                  </span>
                </div>

                {/* The 5 Phase Horizontal Gantt Bars */}
                <div className="space-y-4 py-1 z-10 relative">
                  {/* Row 1: 1 Planning */}
                  <div className="relative h-6 flex items-center">
                    <span className="absolute -left-48 w-44 text-xs font-bold text-slate-900">
                      1 Planning
                    </span>
                    <div
                      className="absolute h-5 bg-blue-600 rounded-full shadow-xs"
                      style={{ left: '0%', width: '13.3%' }}
                    ></div>
                    <span
                      className="absolute text-[11px] font-bold text-slate-800"
                      style={{ left: '14.5%' }}
                    >
                      69%
                    </span>
                  </div>

                  {/* Row 2: 2 Inquiries & Analytics */}
                  <div className="relative h-6 flex items-center">
                    <span className="absolute -left-48 w-44 text-xs font-bold text-slate-900">
                      2 Inquiries & Analytics
                    </span>
                    <div
                      className="absolute h-5 bg-indigo-600 rounded-l-full shadow-xs"
                      style={{ left: '11.1%', width: '10%' }}
                    ></div>
                    <div
                      className="absolute h-5 bg-indigo-200/90 rounded-r-full"
                      style={{ left: '21.1%', width: '10%' }}
                    ></div>
                    <span
                      className="absolute text-[11px] font-bold text-slate-800"
                      style={{ left: '32%' }}
                    >
                      42%
                    </span>
                  </div>

                  {/* Row 3: 3 Financial Statements */}
                  <div className="relative h-6 flex items-center">
                    <span className="absolute -left-48 w-44 text-xs font-bold text-slate-900">
                      3 Financial Statements
                    </span>
                    <div
                      className="absolute h-5 bg-teal-600 rounded-l-full shadow-xs"
                      style={{ left: '22.2%', width: '7%' }}
                    ></div>
                    <div
                      className="absolute h-5 bg-teal-200/90 rounded-r-full"
                      style={{ left: '29.2%', width: '19.2%' }}
                    ></div>
                    <span
                      className="absolute text-[11px] font-bold text-slate-800"
                      style={{ left: '49.5%' }}
                    >
                      20%
                    </span>
                  </div>

                  {/* Row 4: 4 SEBI LODR */}
                  <div className="relative h-6 flex items-center">
                    <span className="absolute -left-48 w-44 text-xs font-bold text-slate-900">
                      4 SEBI LODR
                    </span>
                    <div
                      className="absolute w-5 h-5 bg-amber-600 rounded-full shadow-xs z-10"
                      style={{ left: '44.4%' }}
                    ></div>
                    <div
                      className="absolute h-5 bg-amber-200/80 rounded-full"
                      style={{ left: '46.5%', width: '15%' }}
                    ></div>
                    <span
                      className="absolute text-[11px] font-bold text-slate-800"
                      style={{ left: '62.5%' }}
                    >
                      8%
                    </span>
                  </div>

                  {/* Row 5: 5 Completion & Reporting */}
                  <div className="relative h-6 flex items-center">
                    <span className="absolute -left-48 w-44 text-xs font-bold text-slate-900">
                      5 Completion & Reporting
                    </span>
                    <div
                      className="absolute h-5 bg-purple-200/80 rounded-full"
                      style={{ left: '55.6%', width: '11.1%' }}
                    ></div>
                    <span
                      className="absolute text-[11px] font-bold text-slate-800"
                      style={{ left: '67.5%' }}
                    >
                      0%
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 2. TEAM WORKLOAD: WHO IS WORKING ON WHAT */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-6">
            <h2 className="text-xs font-bold text-slate-900 uppercase tracking-wider mb-0.5">
              TEAM WORKLOAD: WHO IS WORKING ON WHAT
            </h2>
            <p className="text-[11px] text-slate-500 mb-4">
              Procedures by performer and status, with the task each person is on now
            </p>

            <ScrollTable>
              <table className="w-full text-xs text-left border-collapse min-w-[760px]">
                <thead>
                  <tr className="bg-slate-50 text-slate-600 border-b border-slate-200 font-semibold uppercase tracking-wider text-[10px]">
                    <th className="py-2.5 px-3">TEAM MEMBER</th>
                    <th className="py-2.5 px-3">CURRENTLY WORKING ON</th>
                    <th className="py-2.5 px-2 text-center">ASSIGNED</th>
                    <th className="py-2.5 px-2 text-center">NOT STARTED</th>
                    <th className="py-2.5 px-2 text-center">STARTED</th>
                    <th className="py-2.5 px-2 text-center">SAVE AS DRAFT</th>
                    <th className="py-2.5 px-2 text-center">COMPLETED / REVIEWED</th>
                    <th className="py-2.5 px-3 text-center">PROGRESS</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {teamWorkload.map((m, idx) => (
                    <tr key={m.role} className={idx % 2 === 1 ? 'bg-slate-50/30' : 'bg-white'}>
                      <td className="py-2.5 px-3 font-bold text-slate-900 flex items-center space-x-2">
                        <span className={`w-5 h-5 rounded-full text-[9px] font-bold flex items-center justify-center shrink-0 ${m.color}`}>
                          {m.code}
                        </span>
                        <span>{m.role}</span>
                      </td>
                      <td className="py-2.5 px-3 text-slate-600 text-[11px]">
                        {m.task}
                      </td>
                      <td className="py-2.5 px-2 text-center font-bold text-slate-800">
                        {m.assigned}
                      </td>
                      <td className="py-2.5 px-2 text-center text-slate-600">
                        {m.notStarted}
                      </td>
                      <td className={`py-2.5 px-2 text-center ${m.started === 0 ? 'text-slate-300' : 'text-slate-600'}`}>
                        {m.started}
                      </td>
                      <td className={`py-2.5 px-2 text-center ${m.inProgress === 0 ? 'text-slate-300' : 'text-slate-600'}`}>
                        {m.inProgress}
                      </td>
                      <td className={`py-2.5 px-2 text-center font-semibold ${m.pending === 0 ? 'text-slate-300' : 'text-purple-700'}`}>
                        {m.pending}
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        {m.statusText ? (
                          <span
                            className={`text-[11px] font-semibold ${m.statusText === 'Set-up complete'
                              ? 'text-emerald-600 font-bold'
                              : 'text-purple-600 font-bold'
                              }`}
                          >
                            {m.statusText}
                          </span>
                        ) : (
                          <div className="flex items-center justify-center space-x-2">
                            <div className="w-24 bg-slate-200 rounded-full h-1.5 overflow-hidden">
                              <div
                                style={{ width: `${m.progress}%` }}
                                className={`h-1.5 rounded-full ${m.role === 'Manager'
                                  ? 'bg-purple-600'
                                  : m.role === 'Senior'
                                    ? 'bg-teal-600'
                                    : m.role === 'Article Trainee'
                                      ? 'bg-amber-600'
                                      : 'bg-emerald-600'
                                  }`}
                              ></div>
                            </div>
                            <span className="text-[11px] font-bold text-slate-700 w-7 text-right">
                              {m.progress}%
                            </span>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                  {/* Total Row */}
                  <tr className="bg-slate-100/90 font-bold text-slate-900 border-t border-slate-300">
                    <td className="py-2.5 px-3" colSpan={2}>
                      Total, all performers
                    </td>
                    <td className="py-2.5 px-2 text-center">49</td>
                    <td className="py-2.5 px-2 text-center">26</td>
                    <td className="py-2.5 px-2 text-center">9</td>
                    <td className="py-2.5 px-2 text-center">7</td>
                    <td className="py-2.5 px-2 text-center text-purple-800">7</td>
                    <td className="py-2.5 px-3 text-center">
                      <div className="flex items-center justify-center space-x-2">
                        <div className="w-24 bg-slate-200 rounded-full h-1.5 overflow-hidden">
                          <div style={{ width: '26%' }} className="bg-emerald-600 h-1.5 rounded-full"></div>
                        </div>
                        <span className="text-[11px] font-extrabold text-emerald-700 w-7 text-right">26%</span>
                      </div>
                    </td>
                  </tr>
                </tbody>
              </table>
            </ScrollTable>
          </div>

          {/* 3. Bottom 3 Cards of Page 2 */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Card 1: RECENT ACTIVITY & REVIEW TRAIL */}
            <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-5 flex flex-col justify-between">
              <div>
                <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                  RECENT ACTIVITY & REVIEW TRAIL
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5 mb-4">
                  Submission time and review remarks are recorded against each item
                </p>

                <div className="space-y-3.5">
                  {[
                    { time: '24 Nov 10:20', text: 'Associate submitted Receivables ageing and ECL', ring: 'border-blue-600' },
                    { time: '24 Nov 09:05', text: 'Reviewer added remarks on Team independence', ring: 'border-purple-600' },
                    { time: '23 Nov 17:40', text: 'Senior Associate started Revenue (Ind AS 115)', ring: 'border-emerald-600' },
                    { time: '23 Nov 15:15', text: 'Lead uploaded evidence: Prior-period reports', ring: 'border-amber-600' },
                    { time: '22 Nov 11:30', text: 'Lead submitted Engagement letter terms', ring: 'border-blue-600' },
                    { time: '12 Nov 09:00', text: 'Admin created engagement and assigned the team', ring: 'border-slate-400' },
                  ].map((item, idx) => (
                    <div key={idx} className="flex items-start space-x-2.5 text-xs">
                      <span className="font-mono text-[10px] text-slate-400 w-18 shrink-0">{item.time}</span>
                      <span className={`w-3.5 h-3.5 rounded-full border-2 ${item.ring} bg-white mt-0.5 shrink-0`}></span>
                      <span className="text-slate-800 font-medium text-[11px] leading-snug">{item.text}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Card 2: REVIEW & EVIDENCE SNAPSHOT */}
            <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-5 flex flex-col justify-between">
              <div>
                <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                  REVIEW & EVIDENCE SNAPSHOT
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5 mb-4">
                  Status of files and review work
                </p>

                <div className="grid grid-cols-2 gap-3.5">
                  <div className="p-4 rounded-xl bg-blue-50/70 border border-blue-100 flex flex-col justify-center">
                    <div className="text-3xl font-black text-blue-600 leading-none">{evidenceFilesCount}</div>
                    <div className="text-xs text-slate-600 font-medium mt-2">
                      Evidence files
                    </div>
                  </div>

                  <div className="p-4 rounded-xl bg-purple-50/70 border border-purple-100 flex flex-col justify-center">
                    <div className="text-3xl font-black text-purple-600 leading-none">7</div>
                    <div className="text-xs text-slate-600 font-medium mt-2">
                      Completed / Reviewed
                    </div>
                  </div>

                  <div className="p-4 rounded-xl bg-rose-50/70 border border-rose-100 flex flex-col justify-center">
                    <div className="text-3xl font-black text-rose-600 leading-none">4</div>
                    <div className="text-xs text-slate-600 font-medium mt-2">
                      Past-due items
                    </div>
                  </div>

                  <div className="p-4 rounded-xl bg-emerald-50/70 border border-emerald-100 flex flex-col justify-center">
                    <div className="text-3xl font-black text-emerald-600 leading-none">18</div>
                    <div className="text-xs text-slate-600 font-medium mt-2">
                      Days remaining
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Card 3: OPEN DECISIONS TO FINALISE */}
            <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-5 flex flex-col justify-between">
              <div>
                <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                  OPEN DECISIONS TO FINALISE
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5 mb-4">
                  Four confirmations from the blueprint
                </p>

                <div className="space-y-3.5 text-xs">
                  <div className="flex items-start space-x-3">
                    <span className="w-5 h-5 rounded-full bg-blue-100 text-blue-700 font-bold text-[10px] flex items-center justify-center shrink-0 mt-0.5">
                      1
                    </span>
                    <div>
                      <h4 className="font-bold text-slate-900 text-xs">Roles & permissions</h4>
                      <p className="text-slate-500 text-[11px] mt-0.5 leading-snug">Confirm the roles and what each can do.</p>
                    </div>
                  </div>

                  <div className="flex items-start space-x-3">
                    <span className="w-5 h-5 rounded-full bg-blue-100 text-blue-700 font-bold text-[10px] flex items-center justify-center shrink-0 mt-0.5">
                      2
                    </span>
                    <div>
                      <h4 className="font-bold text-slate-900 text-xs">Review steps</h4>
                      <p className="text-slate-500 text-[11px] mt-0.5 leading-snug">Add Submitted, Reviewed or Returned statuses?</p>
                    </div>
                  </div>

                  <div className="flex items-start space-x-3">
                    <span className="w-5 h-5 rounded-full bg-blue-100 text-blue-700 font-bold text-[10px] flex items-center justify-center shrink-0 mt-0.5">
                      3
                    </span>
                    <div>
                      <h4 className="font-bold text-slate-900 text-xs">Working paper reference</h4>
                      <p className="text-slate-500 text-[11px] mt-0.5 leading-snug">Separate reference field or file upload only?</p>
                    </div>
                  </div>

                  <div className="flex items-start space-x-3">
                    <span className="w-5 h-5 rounded-full bg-blue-100 text-blue-700 font-bold text-[10px] flex items-center justify-center shrink-0 mt-0.5">
                      4
                    </span>
                    <div>
                      <h4 className="font-bold text-slate-900 text-xs">Extra activities</h4>
                      <p className="text-slate-500 text-[11px] mt-0.5 leading-snug">Fraud risk, ICQ, governance meetings: tasks or checklist items?</p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}

      {/* Pagination */}
      <div className="flex items-center justify-center gap-1.5 pt-2">
        <button
          type="button"
          onClick={() => goToPage('page1')}
          disabled={activeTab === 'page1'}
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed transition"
        >
          <ChevronLeft className="w-3.5 h-3.5" /> Prev
        </button>
        {(['page1', 'page2'] as const).map((pg, i) => (
          <button
            key={pg}
            type="button"
            onClick={() => goToPage(pg)}
            aria-current={activeTab === pg ? 'page' : undefined}
            className={`w-8 h-8 rounded-lg text-xs font-bold border transition ${
              activeTab === pg
                ? 'bg-blue-600 border-blue-600 text-white shadow-sm'
                : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            {i + 1}
          </button>
        ))}
        <button
          type="button"
          onClick={() => goToPage('page2')}
          disabled={activeTab === 'page2'}
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed transition"
        >
          Next <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Footer Note from PDF */}
      <div className="pt-4 border-t border-slate-200 text-center text-[10px] text-slate-400 font-medium">
        Audit Financial File Management System | 360° Dashboard Report | Figures from the dashboard: 3 clients, 6 staff, 1 engagement, 49 procedures, 26% progress.
      </div>

      {/* ========================================================================= */}
      {/* CLIENT AUDIT PROGRESS MODAL (Opens when clicking any client card)       */}
      {/* ========================================================================= */}
      {selectedClientModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-200"
          onClick={() => setSelectedClientModal(null)}
        >
          <div
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl overflow-hidden animate-in zoom-in-95 duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="bg-gradient-to-r from-blue-900 via-slate-900 to-indigo-900 text-white p-5 flex items-start justify-between">
              <div className="space-y-1">
                <div className="flex items-center space-x-2">
                  <Building2 className="w-5 h-5 text-teal-300" />
                  <h3 className="text-base font-bold tracking-tight">
                    {selectedClientModal.client_name}
                  </h3>
                </div>
                <p className="text-xs text-blue-200">
                  {selectedClientModal.engagement_name}
                </p>
              </div>
              <button
                onClick={() => setSelectedClientModal(null)}
                className="p-1.5 rounded-lg text-blue-200 hover:text-white hover:bg-white/10 transition"
                title="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 space-y-5 max-h-[80vh] overflow-y-auto">
              {selectedClientModal.engagement_id ? (
                <>
                  {/* Top Progress Overview */}
                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="flex items-center space-x-4">
                      <div className="w-16 h-16 flex items-center justify-center bg-white rounded-full border-4 border-blue-600 shadow-xs shrink-0">
                        <span className="text-lg font-black text-blue-700">
                          {selectedClientModal.progress}%
                        </span>
                      </div>
                      <div>
                        <div className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                          Overall Audit Progress
                        </div>
                        <div className="text-sm font-extrabold text-slate-900 mt-0.5">
                          {selectedClientModal.progress}% Completed
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {selectedClientModal.totalProcedures || 49} Total Review Procedures
                        </div>
                      </div>
                    </div>

                    <div className="text-left sm:text-right space-y-1 border-t sm:border-t-0 pt-2 sm:pt-0 border-slate-200">
                      <span className="inline-block px-2.5 py-0.5 rounded-full text-xs font-bold bg-blue-100 text-blue-800">
                        {selectedClientModal.status}
                      </span>
                      <div className="text-xs text-slate-600 font-medium">
                        Duration: <strong>{selectedClientModal.totalDays || 30} Days</strong> / 45d Max
                      </div>
                      <div className="text-[11px] text-emerald-700 font-bold">
                        {selectedClientModal.remainingDays ?? 18} Days Remaining
                      </div>
                    </div>
                  </div>

                  {/* 4 Status Breakdown Cards */}
                  <div>
                    <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                      Procedure Execution Status
                    </h4>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center text-xs">
                      <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                        <div className="text-xl font-black text-slate-700">
                          {selectedClientModal.notStartedCount ?? 26}
                        </div>
                        <div className="text-[10px] text-slate-500 uppercase mt-0.5 font-medium">
                          Not Started
                        </div>
                      </div>
                      <div className="p-3 rounded-lg bg-amber-50/70 border border-amber-200">
                        <div className="text-xl font-black text-amber-800">
                          {selectedClientModal.startedCount ?? 9}
                        </div>
                        <div className="text-[10px] text-amber-700 uppercase mt-0.5 font-medium">
                          Started
                        </div>
                      </div>
                      <div className="p-3 rounded-lg bg-blue-50/70 border border-blue-200">
                        <div className="text-xl font-black text-blue-800">
                          {selectedClientModal.inProgressCount ?? 7}
                        </div>
                        <div className="text-[10px] text-blue-700 uppercase mt-0.5 font-medium">
                          In Progress
                        </div>
                      </div>
                      <div className="p-3 rounded-lg bg-purple-50/70 border border-purple-200">
                        <div className="text-xl font-black text-purple-800">
                          {selectedClientModal.pendingCount ?? 7}
                        </div>
                        <div className="text-[10px] text-purple-700 uppercase mt-0.5 font-semibold">
                          Completed / Reviewed
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* 5 Blueprint Phases Breakdown */}
                  <div>
                    <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                      Progress Across 5 Blueprint Phases
                    </h4>
                    <div className="space-y-2.5 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                      {(selectedClientModal.phaseBreakdown && selectedClientModal.phaseBreakdown.length > 0
                        ? selectedClientModal.phaseBreakdown
                        : displayPhases
                      ).map((p: any) => (
                        <div key={p.phase || p.name} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-semibold text-slate-800">{p.phase || p.name}</span>
                            <span className="font-bold text-slate-900">{p.percent ?? p.pct}%</span>
                          </div>
                          <div className="w-full h-2 rounded-full bg-slate-200 overflow-hidden">
                            <div
                              style={{ width: `${p.percent ?? p.pct}%` }}
                              className="bg-blue-600 h-full rounded-full transition-all"
                            ></div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Action Links */}
                  <div className="pt-2 flex flex-col sm:flex-row items-center justify-between gap-3 border-t border-slate-100">
                    <Link
                      to="/working-papers"
                      className="w-full sm:w-auto inline-flex items-center justify-center space-x-1.5 px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 transition shadow-xs"
                    >
                      <span>Open Working Papers for this Client</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </Link>
                    <Link
                      to="/engagements"
                      className="w-full sm:w-auto text-center text-xs font-medium text-slate-600 hover:text-blue-600 transition"
                    >
                      View Engagement Timeline →
                    </Link>
                  </div>
                </>
              ) : (
                <div className="text-center py-8 space-y-3">
                  <div className="w-12 h-12 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
                    <Briefcase className="w-6 h-6" />
                  </div>
                  <div>
                    <h4 className="text-sm font-bold text-slate-800">Client is Onboarded (0% Progress)</h4>
                    <p className="text-xs text-slate-500 max-w-sm mx-auto mt-1">
                      No active audit engagement has been assigned to {selectedClientModal.client_name} yet.
                    </p>
                  </div>
                  <Link
                    to="/engagements"
                    className="inline-flex items-center space-x-1.5 px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 transition"
                  >
                    <span>+ Create Audit Engagement</span>
                  </Link>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="bg-slate-50 px-6 py-3 border-t border-slate-200 flex justify-end">
              <button
                onClick={() => setSelectedClientModal(null)}
                className="px-4 py-1.5 rounded-lg border border-slate-300 text-slate-700 text-xs font-medium hover:bg-slate-100 transition"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

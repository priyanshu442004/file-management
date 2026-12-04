import React, { useState, useEffect, useMemo } from 'react';
import { ScrollTable } from './ScrollTable';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../services/api';
import { useAuth } from '../context/AuthContext';
import { DESIGNATION_ROLES, ALL_ROLES, UserRole, getVisibleSubordinateRoles, canRemove } from '@shared/types';
import {
  UserPlus,
  Clock,
  CheckCircle2,
  XCircle,
  Trash2,
  Edit3,
  FileText,
  Upload,
  Plus,
  X,
  AlertCircle,
  ShieldCheck,
  Building2,
  UserCheck,
  RefreshCw,
  ExternalLink,
  Search,
  UserX,
  RotateCcw,
  KeyRound,
  ChevronDown,
} from 'lucide-react';

// Firm designations: Partner, Quality Partner, Manager, Senior, Article Trainee
const DESIGNATIONS: string[] = DESIGNATION_ROLES;
const DEFAULT_DESIGNATION = 'Article Trainee';

const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('') || '?';

const designationStyle = (d: string) => {
  switch (d) {
    case 'Partner':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'Quality Partner':
      return 'bg-teal-50 text-teal-800 border-teal-200';
    case 'Manager':
      return 'bg-indigo-50 text-indigo-800 border-indigo-200';
    case 'Senior':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'Article Trainee':
      return 'bg-sky-50 text-sky-800 border-sky-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
};

const ACTIVE = { label: 'Active', cls: 'bg-emerald-100 text-emerald-800', dot: 'bg-emerald-600' };
const TERMINATED = { label: 'Terminated', cls: 'bg-red-100 text-red-800', dot: 'bg-red-600' };
const PROFILE_STATUS: Record<string, { label: string; cls: string; dot: string }> = {
  Approved: ACTIVE,
  Pending: { label: 'Pending Approval', cls: 'bg-amber-100 text-amber-800', dot: 'bg-amber-500' },
  Review: { label: 'Under Review', cls: 'bg-purple-100 text-purple-800', dot: 'bg-purple-600' },
  Deleted: TERMINATED,
};

type StaffRow = {
  key: string;
  name: string;
  email: string;
  designation: string;
  code: string;
  photo?: string;
  terminated: boolean;
  status: { label: string; cls: string; dot: string };
  user?: any;
  profile?: any;
};

export const StaffOnboardingManager: React.FC = () => {
  const { user: currentUser } = useAuth();
  const queryClient = useQueryClient();
  const isAdminOrSuper = ['Super Admin', 'Admin'].includes(currentUser?.role || '');
  const isPartner = canRemove(currentUser?.role); // only partners can terminate / remove

  const [showTerminated, setShowTerminated] = useState(false);
  const [search, setSearch] = useState('');
  const [confirmTerminateId, setConfirmTerminateId] = useState<number | null>(null);
  const callerRole = (currentUser?.role || 'Article Trainee') as UserRole;
  const visibleRolesForCaller = getVisibleSubordinateRoles(callerRole);
  // Who appears in the list: Super Admin sees everyone; everyone else sees their own level and below
  const listableRoles: string[] =
    callerRole === 'Super Admin' ? [...ALL_ROLES] : Array.from(new Set([callerRole, ...visibleRolesForCaller]));
  const [showAddMenu, setShowAddMenu] = useState(false);
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [loginName, setLoginName] = useState('');
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginRole, setLoginRole] = useState<string>(visibleRolesForCaller[visibleRolesForCaller.length - 1] || 'Article Trainee');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [showFormModal, setShowFormModal] = useState(false);
  const [editingStaff, setEditingStaff] = useState<any | null>(null);
  const [approvalModalStaff, setApprovalModalStaff] = useState<any | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Staff Form State (matching handwritten form)
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [gender, setGender] = useState('Male');
  const [age, setAge] = useState('24');
  const [maritalStatus, setMaritalStatus] = useState('Single');
  const [qualification, setQualification] = useState('');

  const [aadharNumber, setAadharNumber] = useState('');
  const [panNumber, setPanNumber] = useState('');
  const [currentAddress, setCurrentAddress] = useState('');
  const [permanentAddress, setPermanentAddress] = useState('');
  const [sameAsCurrent, setSameAsCurrent] = useState(false);

  const [bankAccountNo, setBankAccountNo] = useState('');
  const [confirmBankAccountNo, setConfirmBankAccountNo] = useState('');
  const [ifscCode, setIfscCode] = useState('');
  const [branchName, setBranchName] = useState('');

  const [designation, setDesignation] = useState(DEFAULT_DESIGNATION);
  // Login for the new staff member: Mail ID + default password (Login ID is generated)
  const [loginMailId, setLoginMailId] = useState('');
  const [defaultPassword, setDefaultPassword] = useState('');
  const [whomToReport, setWhomToReport] = useState<string[]>([]);

  // Document File Inputs
  const [profilePicFile, setProfilePicFile] = useState<File | null>(null);
  const [aadharDocFile, setAadharDocFile] = useState<File | null>(null);
  const [panDocFile, setPanDocFile] = useState<File | null>(null);
  const [cancelledChequeFile, setCancelledChequeFile] = useState<File | null>(null);
  const [certificateDocFile, setCertificateDocFile] = useState<File | null>(null);

  // Remark / Employment Terms State (used in Add/Edit or Admin Approval modal)
  const [employmentType, setEmploymentType] = useState('On site');
  const [agreedSalary, setAgreedSalary] = useState('');
  const [incrementTimeline, setIncrementTimeline] = useState('');
  const [incrementAmount, setIncrementAmount] = useState('');
  const [officialEmailApp, setOfficialEmailApp] = useState('');
  const [officialMobile, setOfficialMobile] = useState('');
  const [officialEmail, setOfficialEmail] = useState('');
  const [adminRemarks, setAdminRemarks] = useState('');
  const [joiningLetterFile, setJoiningLetterFile] = useState<File | null>(null);
  const [offerLetterFile, setOfferLetterFile] = useState<File | null>(null);
  const [memoFile, setMemoFile] = useState<File | null>(null);

  useEffect(() => {
    if (notice) {
      const t = setTimeout(() => setNotice(null), 4000);
      return () => clearTimeout(t);
    }
  }, [notice]);

  useEffect(() => {
    if (sameAsCurrent) {
      setPermanentAddress(currentAddress);
    }
  }, [sameAsCurrent, currentAddress]);

  const { data: staffList, isLoading } = useQuery({
    queryKey: ['staffList', 'ALL'],
    queryFn: async () => {
      const res = await api.get('/staff?status=ALL');
      return res.data.data;
    },
  });

  const { data: allUsers, isLoading: usersLoading } = useQuery({
    queryKey: ['allUsersForReporting'],
    queryFn: async () => {
      const res = await api.get('/users?all=true');
      return res.data.data;
    },
  });

  // One list of staff: every login account with a firm designation, plus onboarding records
  const rows = useMemo<StaffRow[]>(() => {
    const profiles: any[] = staffList || [];
    const users: any[] = allUsers || [];
    const profileByUser = new Map(profiles.filter((p) => p.user_id).map((p) => [p.user_id, p]));
    const userIds = new Set(users.map((u) => u.user_id));

    const fromUsers: StaffRow[] = users
      .filter((u) => listableRoles.includes(u.role))
      .map((u) => {
        const p = profileByUser.get(u.user_id);
        const terminated = u.is_active === false || p?.approval_status === 'Deleted';
        return {
          key: `u-${u.user_id}`,
          name: u.name,
          email: u.email,
          designation: u.role,
          code: u.login_id,
          photo: p?.profile_pic_url,
          terminated,
          status: terminated ? TERMINATED : p ? PROFILE_STATUS[p.approval_status] || ACTIVE : ACTIVE,
          user: u,
          profile: p,
        };
      });

    const fromProfiles: StaffRow[] = profiles
      .filter((p) => (!p.user_id || !userIds.has(p.user_id)) && listableRoles.includes(p.designation))
      .map((p) => ({
        key: `p-${p.staff_id}`,
        name: `${p.first_name} ${p.last_name}`.trim(),
        email: p.official_email || p.user?.email || '',
        designation: p.designation,
        code: p.emp_code,
        photo: p.profile_pic_url,
        terminated: p.approval_status === 'Deleted',
        status: PROFILE_STATUS[p.approval_status] || PROFILE_STATUS.Pending,
        profile: p,
      }));

    const order = (d: string) => {
      const i = ALL_ROLES.indexOf(d as UserRole);
      return i === -1 ? 99 : i;
    };
    return [...fromUsers, ...fromProfiles].sort(
      (a, b) => order(a.designation) - order(b.designation) || a.name.localeCompare(b.name)
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [staffList, allUsers, callerRole]);

  const terminatedCount = rows.filter((r) => r.terminated).length;
  const visibleRows = rows.filter((r) => {
    if (r.terminated !== showTerminated) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return [r.name, r.email, r.code, r.designation].some((v) => (v || '').toLowerCase().includes(q));
  });

  const createLoginMutation = useMutation({
    mutationFn: async () =>
      (await api.post('/users', { name: loginName.trim(), email: loginEmail.trim(), password: loginPassword, role: loginRole })).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['allUsersForReporting'] });
      queryClient.invalidateQueries({ queryKey: ['users'] });
      queryClient.invalidateQueries({ queryKey: ['allUsersForAssignment'] });
      queryClient.invalidateQueries({ queryKey: ['dashboardMetrics'] });
      setNotice({ type: 'success', message: `Login created for ${loginName.trim()}.` });
      setShowLoginModal(false);
      setLoginName('');
      setLoginEmail('');
      setLoginPassword('');
      setLoginError(null);
    },
    onError: (err: any) => setLoginError(err.response?.data?.error || 'Failed to create login.'),
  });

  const activeMutation = useMutation({
    mutationFn: async ({ id, is_active }: { id: number; is_active: boolean; name: string }) =>
      (await api.put(`/users/${id}`, { is_active })).data,
    onSuccess: (_res, vars) => {
      queryClient.invalidateQueries({ queryKey: ['allUsersForReporting'] });
      queryClient.invalidateQueries({ queryKey: ['users'] });
      queryClient.invalidateQueries({ queryKey: ['allUsersForAssignment'] });
      queryClient.invalidateQueries({ queryKey: ['dashboardMetrics'] });
      setNotice({
        type: 'success',
        message: vars.is_active ? `${vars.name} has been reinstated.` : `${vars.name} has been terminated.`,
      });
    },
    onError: (err: any) => setNotice({ type: 'error', message: err.response?.data?.error || 'Action failed.' }),
  });

  const resetForm = () => {
    setEditingStaff(null);
    setFirstName('');
    setLastName('');
    setGender('Male');
    setAge('24');
    setMaritalStatus('Single');
    setQualification('');
    setAadharNumber('');
    setPanNumber('');
    setCurrentAddress('');
    setPermanentAddress('');
    setSameAsCurrent(false);
    setBankAccountNo('');
    setConfirmBankAccountNo('');
    setIfscCode('');
    setBranchName('');
    setDesignation(DEFAULT_DESIGNATION);
    setLoginMailId('');
    setDefaultPassword('');
    setWhomToReport([]);
    setProfilePicFile(null);
    setAadharDocFile(null);
    setPanDocFile(null);
    setCancelledChequeFile(null);
    setCertificateDocFile(null);
    setEmploymentType('On site');
    setAgreedSalary('');
    setIncrementTimeline('');
    setIncrementAmount('');
    setOfficialEmailApp('');
    setOfficialMobile('');
    setOfficialEmail('');
    setAdminRemarks('');
    setJoiningLetterFile(null);
    setOfferLetterFile(null);
    setMemoFile(null);
  };

  const openEditModal = (s: any) => {
    setEditingStaff(s);
    setFirstName(s.first_name || '');
    setLastName(s.last_name || '');
    setGender(s.gender || 'Male');
    setAge(String(s.age || 24));
    setMaritalStatus(s.marital_status || 'Single');
    setQualification(s.qualification || '');
    setAadharNumber(s.aadhar_number || '');
    setPanNumber(s.pan_number || '');
    setCurrentAddress(s.current_address || '');
    setPermanentAddress(s.permanent_address || '');
    setSameAsCurrent(false);
    setBankAccountNo(s.bank_account_no || '');
    setConfirmBankAccountNo(s.bank_account_no || '');
    setIfscCode(s.ifsc_code || '');
    setBranchName(s.branch_name || '');
    setDesignation(DESIGNATIONS.includes(s.designation) ? s.designation : DEFAULT_DESIGNATION);
    setWhomToReport(Array.isArray(s.whom_to_report) ? s.whom_to_report : []);
    setProfilePicFile(null);
    setAadharDocFile(null);
    setPanDocFile(null);
    setCancelledChequeFile(null);
    setCertificateDocFile(null);
    setEmploymentType(s.employment_type || 'On site');
    setAgreedSalary(s.agreed_salary || '');
    setIncrementTimeline(s.committed_increment_timeline || '');
    setIncrementAmount(s.committed_increment_amount || '');
    setOfficialEmailApp(s.official_email_app || '');
    setOfficialMobile(s.official_mobile || '');
    setOfficialEmail(s.official_email || '');
    setAdminRemarks(s.admin_remarks || '');
    setJoiningLetterFile(null);
    setOfferLetterFile(null);
    setMemoFile(null);
    setShowFormModal(true);
  };

  const openApprovalModal = (s: any) => {
    setApprovalModalStaff(s);
    setEmploymentType(s.employment_type || 'On site');
    setAgreedSalary(s.agreed_salary || '');
    setIncrementTimeline(s.committed_increment_timeline || '');
    setIncrementAmount(s.committed_increment_amount || '');
    setOfficialEmailApp(s.official_email_app || '');
    setOfficialMobile(s.official_mobile || '');
    setOfficialEmail(s.official_email || '');
    setAdminRemarks(s.admin_remarks || '');
    setJoiningLetterFile(null);
    setOfferLetterFile(null);
    setMemoFile(null);
  };

  const saveStaffMutation = useMutation({
    mutationFn: async () => {
      const fd = new FormData();
      fd.append('first_name', firstName);
      fd.append('last_name', lastName);
      fd.append('gender', gender);
      fd.append('age', age);
      fd.append('marital_status', maritalStatus);
      fd.append('qualification', qualification);
      fd.append('aadhar_number', aadharNumber);
      fd.append('pan_number', panNumber);
      fd.append('current_address', currentAddress);
      fd.append('permanent_address', permanentAddress);
      fd.append('bank_account_no', bankAccountNo);
      fd.append('confirm_bank_account_no', confirmBankAccountNo);
      fd.append('ifsc_code', ifscCode);
      fd.append('branch_name', branchName);
      fd.append('designation', designation);
      fd.append('whom_to_report', JSON.stringify(whomToReport));

      fd.append('employment_type', employmentType);
      fd.append('agreed_salary', agreedSalary);
      fd.append('committed_increment_timeline', incrementTimeline);
      fd.append('committed_increment_amount', incrementAmount);
      fd.append('official_email_app', officialEmailApp);
      fd.append('official_mobile', officialMobile);
      fd.append('official_email', officialEmail);
      fd.append('admin_remarks', adminRemarks);
      if (!editingStaff) {
        fd.append('login_email', loginMailId.trim());
        fd.append('login_password', defaultPassword);
      }

      if (profilePicFile) fd.append('profile_pic', profilePicFile);
      if (aadharDocFile) fd.append('aadhar_doc', aadharDocFile);
      if (panDocFile) fd.append('pan_doc', panDocFile);
      if (cancelledChequeFile) fd.append('cancelled_cheque', cancelledChequeFile);
      if (certificateDocFile) fd.append('certificate_doc', certificateDocFile);
      if (joiningLetterFile) fd.append('joining_letter', joiningLetterFile);
      if (offerLetterFile) fd.append('offer_letter', offerLetterFile);
      if (memoFile) fd.append('memo_misconduct', memoFile);

      if (editingStaff) {
        const res = await api.put(`/staff/${editingStaff.staff_id}`, fd);
        return res.data;
      } else {
        const res = await api.post('/staff', fd);
        return res.data;
      }
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['staffList'] });
      setShowFormModal(false);
      resetForm();
      setNotice({ type: 'success', message: res.message || 'Staff profile saved!' });
    },
    onError: (err: any) => {
      setNotice({ type: 'error', message: err.response?.data?.error || 'Failed to save staff.' });
    },
  });

  const decisionMutation = useMutation({
    mutationFn: async ({
      staffId,
      decision,
    }: {
      staffId: number;
      decision: 'Approved' | 'Deleted' | 'Review';
    }) => {
      const fd = new FormData();
      fd.append('decision', decision);
      fd.append('employment_type', employmentType);
      fd.append('agreed_salary', agreedSalary);
      fd.append('committed_increment_timeline', incrementTimeline);
      fd.append('committed_increment_amount', incrementAmount);
      fd.append('official_email_app', officialEmailApp);
      fd.append('official_mobile', officialMobile);
      fd.append('official_email', officialEmail);
      fd.append('admin_remarks', adminRemarks);
      if (joiningLetterFile) fd.append('joining_letter', joiningLetterFile);
      if (offerLetterFile) fd.append('offer_letter', offerLetterFile);
      if (memoFile) fd.append('memo_misconduct', memoFile);

      const res = await api.post(`/staff/${staffId}/decision`, fd);
      return res.data;
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['staffList'] });
      setApprovalModalStaff(null);
      setNotice({ type: 'success', message: res.message || 'Decision recorded!' });
    },
    onError: (err: any) => {
      setNotice({ type: 'error', message: err.response?.data?.error || 'Action failed.' });
    },
  });

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (bankAccountNo !== confirmBankAccountNo) {
      setNotice({
        type: 'error',
        message: 'Bank Account Number and Re-entered Bank Account Number do not match!',
      });
      return;
    }
    saveStaffMutation.mutate();
  };

  const toggleReportPerson = (label: string) => {
    setWhomToReport((prev) =>
      prev.includes(label) ? prev.filter((x) => x !== label) : [...prev, label]
    );
  };

  const bankMismatch =
    confirmBankAccountNo.length > 0 && bankAccountNo !== confirmBankAccountNo;

  return (
    <div className="space-y-5">
      {/* Notice Toast */}
      {notice && (
        <div
          className={`p-3 rounded-xl border text-xs font-semibold flex items-center justify-between ${
            notice.type === 'success'
              ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
              : 'bg-red-50 border-red-300 text-red-800'
          }`}
        >
          <div className="flex items-center space-x-2">
            {notice.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            ) : (
              <AlertCircle className="w-4 h-4 text-red-600" />
            )}
            <span>{notice.message}</span>
          </div>
          <button onClick={() => setNotice(null)} className="text-slate-400 hover:text-slate-600">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Toolbar: search, Terminated view, Add Staff */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-3 rounded-xl border border-slate-200 shadow-xs">
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, email, ID or designation..."
            className="w-full pl-9 pr-3 py-1.5 text-xs rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowTerminated((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border transition cursor-pointer ${
              showTerminated
                ? 'bg-red-600 text-white border-red-600 shadow-xs'
                : 'bg-white text-red-700 border-red-200 hover:bg-red-50'
            }`}
          >
            <UserX className="w-4 h-4" />
            <span>Terminated ({terminatedCount})</span>
          </button>
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowAddMenu((v) => !v)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-xs transition cursor-pointer"
            >
              <UserPlus className="w-4 h-4" />
              <span>Add Staff</span>
              <ChevronDown className={`w-3.5 h-3.5 transition ${showAddMenu ? 'rotate-180' : ''}`} />
            </button>
            {showAddMenu && <div className="fixed inset-0 z-30" onClick={() => setShowAddMenu(false)} />}
            {showAddMenu && (
              <div className="absolute right-0 mt-2 w-72 z-40 bg-white rounded-xl border border-slate-200 shadow-xl p-1.5 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setShowAddMenu(false);
                    resetForm();
                    setShowFormModal(true);
                  }}
                  className="w-full flex items-start gap-2.5 px-3 py-2.5 rounded-lg hover:bg-slate-50 text-left cursor-pointer"
                >
                  <UserPlus className="w-4 h-4 text-blue-600 mt-0.5 shrink-0" />
                  <span>
                    <span className="block font-semibold text-slate-900">Onboard new staff</span>
                    <span className="block text-[11px] text-slate-500">Full profile: personal, KYC, bank and documents</span>
                  </span>
                </button>
                {visibleRolesForCaller.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowAddMenu(false);
                      setLoginError(null);
                      setShowLoginModal(true);
                    }}
                    className="w-full flex items-start gap-2.5 px-3 py-2.5 rounded-lg hover:bg-slate-50 text-left cursor-pointer"
                  >
                    <KeyRound className="w-4 h-4 text-emerald-600 mt-0.5 shrink-0" />
                    <span>
                      <span className="block font-semibold text-slate-900">Create login account</span>
                      <span className="block text-[11px] text-slate-500">Name, email, password and designation only</span>
                    </span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {callerRole !== 'Super Admin' && (
        <p className="text-[11px] text-slate-500 -mt-2">
          Showing staff at your level and below: {listableRoles.join(', ')}.
        </p>
      )}

      {showTerminated && (
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl border border-red-200 bg-red-50 text-xs text-red-800">
          <span className="font-semibold">Showing terminated staff only.</span>
          <button
            type="button"
            onClick={() => setShowTerminated(false)}
            className="font-semibold underline hover:text-red-900 cursor-pointer"
          >
            Back to all staff
          </button>
        </div>
      )}

      {/* Staff Members Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-clip">
        <ScrollTable>
          <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
            <thead className="bg-slate-50 text-slate-600 font-semibold uppercase tracking-wider text-[10px] whitespace-nowrap">
              <tr>
                <th className="px-4 py-3 w-10 text-center">#</th>
                <th className="px-4 py-3">Staff Member</th>
                <th className="px-4 py-3">Mail ID</th>
                <th className="px-4 py-3">Designation</th>
                <th className="px-4 py-3">Employee ID</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {isLoading || usersLoading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    Loading staff...
                  </td>
                </tr>
              ) : visibleRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    {showTerminated
                      ? 'No terminated staff.'
                      : search
                      ? 'No staff match your search.'
                      : 'No staff yet. Click "Add Staff" to onboard someone.'}
                  </td>
                </tr>
              ) : (
                visibleRows.map((row, idx) => {
                  const u = row.user;
                  const p = row.profile;
                  const canManageUser =
                    !!u &&
                    u.user_id !== currentUser?.user_id &&
                    (currentUser?.role === 'Super Admin' || visibleRolesForCaller.includes(u.role));
                  return (
                    <tr key={row.key} className="hover:bg-slate-50/80 transition align-middle">
                      <td className="px-4 py-3 text-center text-slate-400 font-mono">{idx + 1}</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          {row.photo ? (
                            <img src={row.photo} alt={row.name} className="w-8 h-8 rounded-full object-cover border border-slate-200 shrink-0" />
                          ) : (
                            <div className="w-8 h-8 rounded-full bg-slate-800 text-white flex items-center justify-center font-semibold text-[11px] shrink-0">
                              {initialsOf(row.name)}
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 truncate">{row.name}</div>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-[11px] whitespace-nowrap">
                        {row.email ? (
                          <a href={`mailto:${row.email}`} className="text-blue-700 hover:underline">
                            {row.email}
                          </a>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className={`inline-block px-2 py-0.5 rounded-full border text-[10px] font-bold ${designationStyle(row.designation)}`}>
                          {row.designation || '—'}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-slate-700 whitespace-nowrap">{row.code || '—'}</td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold ${row.status.cls}`}>
                          <span className={`w-1.5 h-1.5 rounded-full ${row.status.dot}`} />
                          {row.status.label}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1.5 whitespace-nowrap">
                          {p && (
                            <button
                              type="button"
                              onClick={() => openEditModal(p)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold cursor-pointer"
                            >
                              <Edit3 className="w-3 h-3" /> Profile
                            </button>
                          )}
                          {p && isAdminOrSuper && (
                            <button
                              type="button"
                              onClick={() => openApprovalModal(p)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold cursor-pointer"
                            >
                              <ShieldCheck className="w-3 h-3" /> {p.approval_status === 'Approved' ? 'Remarks / Docs' : 'Approve / Review'}
                            </button>
                          )}
                          {canManageUser &&
                            (row.terminated ? (
                              <button
                                type="button"
                                disabled={activeMutation.isPending}
                                onClick={() => activeMutation.mutate({ id: u.user_id, is_active: true, name: row.name })}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                              >
                                <RotateCcw className="w-3 h-3" /> Reinstate
                              </button>
                            ) : !isPartner ? null : confirmTerminateId === u.user_id ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    activeMutation.mutate({ id: u.user_id, is_active: false, name: row.name });
                                    setConfirmTerminateId(null);
                                  }}
                                  className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-semibold cursor-pointer"
                                >
                                  Confirm
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmTerminateId(null)}
                                  className="px-2 py-1 text-[11px] text-slate-500 hover:text-slate-800 cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmTerminateId(u.user_id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-red-50 text-red-700 border border-red-200 hover:bg-red-100 text-[11px] font-semibold cursor-pointer"
                              >
                                <UserX className="w-3 h-3" /> Terminate
                              </button>
                            ))}
                          {!p && !canManageUser && <span className="text-[11px] text-slate-400 italic">—</span>}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </ScrollTable>
      </div>

      {showLoginModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs" onClick={() => setShowLoginModal(false)}>
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              setLoginError(null);
              createLoginMutation.mutate();
            }}
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md overflow-hidden text-xs"
          >
            <div className="bg-gradient-to-r from-blue-900 to-slate-900 text-white px-5 py-4 flex items-center justify-between">
              <h3 className="text-sm font-bold flex items-center gap-2">
                <KeyRound className="w-4 h-4" /> Create Login Account
              </h3>
              <button type="button" onClick={() => setShowLoginModal(false)} className="p-1 rounded-lg text-blue-200 hover:text-white hover:bg-white/10 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3">
              {loginError && (
                <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-700 font-semibold">{loginError}</div>
              )}
              <label className="block">
                <span className="block font-semibold text-slate-700 mb-1">Full Name *</span>
                <input required value={loginName} onChange={(e) => setLoginName(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300 focus:ring-2 focus:ring-blue-500 focus:outline-none" />
              </label>
              <label className="block">
                <span className="block font-semibold text-slate-700 mb-1">Email *</span>
                <input required type="email" value={loginEmail} onChange={(e) => setLoginEmail(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300 focus:ring-2 focus:ring-blue-500 focus:outline-none" />
              </label>
              <label className="block">
                <span className="block font-semibold text-slate-700 mb-1">Password *</span>
                <input required type="password" minLength={6} autoComplete="new-password" value={loginPassword} onChange={(e) => setLoginPassword(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300 focus:ring-2 focus:ring-blue-500 focus:outline-none" />
              </label>
              <label className="block">
                <span className="block font-semibold text-slate-700 mb-1">Designation *</span>
                <select value={loginRole} onChange={(e) => setLoginRole(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white focus:ring-2 focus:ring-blue-500 focus:outline-none">
                  {visibleRolesForCaller.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="flex justify-end gap-2 px-5 py-3.5 border-t border-slate-200 bg-slate-50">
              <button type="button" onClick={() => setShowLoginModal(false)} className="px-4 py-2 rounded-lg border border-slate-300 bg-white font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer">
                Cancel
              </button>
              <button type="submit" disabled={createLoginMutation.isPending} className="px-4 py-2 rounded-lg bg-blue-600 text-white font-semibold hover:bg-blue-700 disabled:opacity-50 cursor-pointer">
                {createLoginMutation.isPending ? 'Creating...' : 'Create Login'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ========================================================================= */}
      {/* ADD / UPDATE STAFF PROFILE MODAL (Full Handwritten Form Fields)           */}
      {/* ========================================================================= */}
      {showFormModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="bg-gradient-to-r from-blue-900 to-slate-900 text-white px-6 py-4 flex items-center justify-between shrink-0">
              <div>
                <h3 className="text-base font-bold">
                  {editingStaff
                    ? `Update Staff Profile — ${editingStaff.first_name} ${editingStaff.last_name} (${editingStaff.emp_code})`
                    : 'Add New Staff'}
                </h3>
              </div>
              <button
                onClick={() => setShowFormModal(false)}
                className="p-1.5 rounded-lg text-blue-200 hover:text-white hover:bg-white/10"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleFormSubmit} className="p-6 overflow-y-auto space-y-6 text-xs">
              {/* 1. Personal Details & Profile Pic */}
              <div className="space-y-3">
                <h4 className="font-bold text-slate-800 uppercase tracking-wider text-[11px] border-b border-slate-200 pb-1">
                  1. Personal Details & Profile Picture
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">First Name *</label>
                    <input
                      type="text"
                      required
                      value={firstName}
                      onChange={(e) => setFirstName(e.target.value)}
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Last Name *</label>
                    <input
                      type="text"
                      required
                      value={lastName}
                      onChange={(e) => setLastName(e.target.value)}
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Profile Pic (Upload)</label>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => setProfilePicFile(e.target.files?.[0] || null)}
                      className="w-full text-[11px] file:mr-2 file:py-1 file:px-2.5 file:rounded file:border-0 file:bg-blue-50 file:text-blue-700"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Gender *</label>
                    <select
                      value={gender}
                      onChange={(e) => setGender(e.target.value)}
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="Male">Male</option>
                      <option value="Female">Female</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Age *</label>
                    <input
                      type="number"
                      min={18}
                      max={85}
                      required
                      value={age}
                      onChange={(e) => setAge(e.target.value)}
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Marital Status *</label>
                    <select
                      value={maritalStatus}
                      onChange={(e) => setMaritalStatus(e.target.value)}
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="Single">Single</option>
                      <option value="Married">Married</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* 2. KYC & Qualification */}
              <div className="space-y-3">
                <h4 className="font-bold text-slate-800 uppercase tracking-wider text-[11px] border-b border-slate-200 pb-1">
                  2. KYC Documents & Qualification
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Aadhar Number *</label>
                    <input
                      type="text"
                      required
                      value={aadharNumber}
                      onChange={(e) => setAadharNumber(e.target.value)}
                      placeholder="12-digit Aadhar number"
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Aadhar (Upload Document)</label>
                    <input
                      type="file"
                      onChange={(e) => setAadharDocFile(e.target.files?.[0] || null)}
                      className="w-full text-[11px] file:mr-2 file:py-1 file:px-2.5 file:rounded file:border-0 file:bg-blue-50 file:text-blue-700"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">PAN Number *</label>
                    <input
                      type="text"
                      required
                      value={panNumber}
                      onChange={(e) => setPanNumber(e.target.value.toUpperCase())}
                      placeholder="ABCDE1234F"
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-lg font-mono uppercase"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">PAN (Upload Document)</label>
                    <input
                      type="file"
                      onChange={(e) => setPanDocFile(e.target.files?.[0] || null)}
                      className="w-full text-[11px] file:mr-2 file:py-1 file:px-2.5 file:rounded file:border-0 file:bg-blue-50 file:text-blue-700"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Qualification *</label>
                    <input
                      type="text"
                      required
                      value={qualification}
                      onChange={(e) => setQualification(e.target.value)}
                      placeholder="e.g. CA, B.Com, M.Com, MBA"
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Certificate (Upload)</label>
                    <input
                      type="file"
                      onChange={(e) => setCertificateDocFile(e.target.files?.[0] || null)}
                      className="w-full text-[11px] file:mr-2 file:py-1 file:px-2.5 file:rounded file:border-0 file:bg-blue-50 file:text-blue-700"
                    />
                  </div>
                </div>
              </div>

              {/* 3. Addresses */}
              <div className="space-y-3">
                <div className="flex items-center justify-between border-b border-slate-200 pb-1">
                  <h4 className="font-bold text-slate-800 uppercase tracking-wider text-[11px]">
                    3. Address Details (Current & Permanent)
                  </h4>
                  <label className="inline-flex items-center space-x-1.5 text-[11px] text-blue-700 font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={sameAsCurrent}
                      onChange={(e) => setSameAsCurrent(e.target.checked)}
                    />
                    <span>Permanent same as Current</span>
                  </label>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">(1) Current Address *</label>
                    <textarea
                      rows={2}
                      required
                      value={currentAddress}
                      onChange={(e) => setCurrentAddress(e.target.value)}
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">(2) Permanent Address *</label>
                    <textarea
                      rows={2}
                      required
                      disabled={sameAsCurrent}
                      value={permanentAddress}
                      onChange={(e) => setPermanentAddress(e.target.value)}
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-lg disabled:bg-slate-100"
                    />
                  </div>
                </div>
              </div>

              {/* 4. Bank Details */}
              <div className="space-y-3">
                <h4 className="font-bold text-slate-800 uppercase tracking-wider text-[11px] border-b border-slate-200 pb-1">
                  4. Bank Details & Name-Printed Cancelled Cheque
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Bank A/C Code (Number) *</label>
                    <input
                      type="text"
                      required
                      value={bankAccountNo}
                      onChange={(e) => setBankAccountNo(e.target.value)}
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Re-enter Bank A/C Code *</label>
                    <input
                      type="text"
                      required
                      value={confirmBankAccountNo}
                      onChange={(e) => setConfirmBankAccountNo(e.target.value)}
                      className={`w-full px-3 py-1.5 border rounded-lg font-mono ${
                        bankMismatch ? 'border-red-500 bg-red-50' : 'border-slate-300'
                      }`}
                    />
                    {bankMismatch && (
                      <span className="text-[10px] text-red-600 font-semibold">
                        Account numbers do not match!
                      </span>
                    )}
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">IFSC Code *</label>
                    <input
                      type="text"
                      required
                      value={ifscCode}
                      onChange={(e) => setIfscCode(e.target.value.toUpperCase())}
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-lg font-mono uppercase"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Branch *</label>
                    <input
                      type="text"
                      required
                      value={branchName}
                      onChange={(e) => setBranchName(e.target.value)}
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block font-semibold text-slate-700 mb-1">
                      Name-Printed Cancelled Cheque (Upload Document)
                    </label>
                    <input
                      type="file"
                      onChange={(e) => setCancelledChequeFile(e.target.files?.[0] || null)}
                      className="w-full text-[11px] file:mr-2 file:py-1 file:px-2.5 file:rounded file:border-0 file:bg-blue-50 file:text-blue-700"
                    />
                  </div>
                </div>
              </div>

              {/* Login account (new staff only): Mail ID + default ID and password */}
              {!editingStaff && (
                <div className="space-y-3 p-3 rounded-xl bg-blue-50/60 border border-blue-200">
                  <h4 className="font-bold text-blue-900 uppercase tracking-wider text-[11px]">Login Details (required)</h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Mail ID *</label>
                      <input
                        required
                        type="email"
                        autoComplete="off"
                        value={loginMailId}
                        onChange={(e) => setLoginMailId(e.target.value)}
                        placeholder="name@agasax.in"
                        className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Default Password *</label>
                      <input
                        required
                        type="password"
                        minLength={6}
                        autoComplete="new-password"
                        value={defaultPassword}
                        onChange={(e) => setDefaultPassword(e.target.value)}
                        placeholder="At least 6 characters"
                        className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white"
                      />
                    </div>
                  </div>
                  <p className="text-[10px] text-blue-800">
                    A default Login ID (AS-###) is generated. The staff member signs in with the Mail ID or Login ID and this password.
                  </p>
                </div>
              )}

              {/* 5. Designation, Nature & Whom to Report */}
              <div className="space-y-3">
                <h4 className="font-bold text-slate-800 uppercase tracking-wider text-[11px] border-b border-slate-200 pb-1">
                  5. Designation & Reporting Managers
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Designation *</label>
                    <select
                      value={designation}
                      onChange={(e) => setDesignation(e.target.value)}
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white"
                    >
                      {DESIGNATIONS.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block font-semibold text-slate-700 mb-1.5">
                      Whom to Report (Multi-Select)
                    </label>
                    <div className="flex flex-wrap gap-2">
                      {(allUsers || []).map((u: any) => {
                        const label = `${u.name} (${u.role})`;
                        const checked = whomToReport.includes(label);
                        return (
                          <button
                            key={u.user_id}
                            type="button"
                            onClick={() => toggleReportPerson(label)}
                            className={`px-2.5 py-1 rounded-full border text-[11px] font-medium transition cursor-pointer ${
                              checked
                                ? 'bg-blue-600 text-white border-blue-600'
                                : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
                            }`}
                          >
                            {checked ? '✓ ' : '+ '}
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex justify-end space-x-3 pt-4 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowFormModal(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 text-slate-700 font-medium hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saveStaffMutation.isPending || bankMismatch}
                  className="px-5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold shadow-xs disabled:opacity-50 cursor-pointer"
                >
                  {saveStaffMutation.isPending
                    ? 'Saving...'
                    : editingStaff
                    ? 'Update Staff Profile'
                    : 'Create'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* ADMIN APPROVAL & REMARK MODAL (# Remark, Salary, Official Email, Letters) */}
      {/* ========================================================================= */}
      {approvalModalStaff && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="bg-gradient-to-r from-slate-900 to-blue-900 text-white px-6 py-4 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold">
                  Admin Remark & Approval — {approvalModalStaff.first_name} {approvalModalStaff.last_name}
                </h3>
                <p className="text-[11px] text-blue-200">
                  Current ID: {approvalModalStaff.emp_code} ({approvalModalStaff.id_type}) • Approving converts Temp ID to Permanent ID.
                </p>
              </div>
              <button
                onClick={() => setApprovalModalStaff(null)}
                className="p-1 rounded-lg text-blue-200 hover:text-white hover:bg-white/10"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Type of Employment</label>
                  <select
                    value={employmentType}
                    onChange={(e) => setEmploymentType(e.target.value)}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="On site">On site</option>
                    <option value="Off site">Off site</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Agreed Salary</label>
                  <input
                    type="text"
                    value={agreedSalary}
                    onChange={(e) => setAgreedSalary(e.target.value)}
                    placeholder="e.g. ₹35,000 / month"
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Committed Increment (Timeline)</label>
                  <input
                    type="text"
                    value={incrementTimeline}
                    onChange={(e) => setIncrementTimeline(e.target.value)}
                    placeholder="e.g. After 6 months / Annual"
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Committed Increment (Amount)</label>
                  <input
                    type="text"
                    value={incrementAmount}
                    onChange={(e) => setIncrementAmount(e.target.value)}
                    placeholder="e.g. ₹5,000 or 12%"
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                <h5 className="font-bold text-slate-700 text-[11px] uppercase">
                  Official Onboarding Contact (Post-Approval)
                </h5>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    placeholder="Official Email App (e.g. Google Workspace)"
                    value={officialEmailApp}
                    onChange={(e) => setOfficialEmailApp(e.target.value)}
                    className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                  />
                  <input
                    type="text"
                    placeholder="Official Mobile No"
                    value={officialMobile}
                    onChange={(e) => setOfficialMobile(e.target.value)}
                    className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                  />
                  <input
                    type="email"
                    placeholder="Official Email ID"
                    value={officialEmail}
                    onChange={(e) => setOfficialEmail(e.target.value)}
                    className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Joining Letter (Upload)</label>
                  <input
                    type="file"
                    onChange={(e) => setJoiningLetterFile(e.target.files?.[0] || null)}
                    className="w-full text-[11px] file:mr-2 file:py-1 file:px-2 file:rounded file:border-0 file:bg-blue-50 file:text-blue-700"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Offer Letter (Upload)</label>
                  <input
                    type="file"
                    onChange={(e) => setOfferLetterFile(e.target.files?.[0] || null)}
                    className="w-full text-[11px] file:mr-2 file:py-1 file:px-2 file:rounded file:border-0 file:bg-blue-50 file:text-blue-700"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Memo (Misconduct)</label>
                  <input
                    type="file"
                    onChange={(e) => setMemoFile(e.target.files?.[0] || null)}
                    className="w-full text-[11px] file:mr-2 file:py-1 file:px-2 file:rounded file:border-0 file:bg-amber-50 file:text-amber-700"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Admin Remarks</label>
                <textarea
                  rows={2}
                  value={adminRemarks}
                  onChange={(e) => setAdminRemarks(e.target.value)}
                  placeholder="Enter onboarding remarks, review notes, or reason..."
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200">
                <div className="flex items-center space-x-2">
                  {isPartner && (
                  <button
                    type="button"
                    disabled={decisionMutation.isPending}
                    onClick={() =>
                      decisionMutation.mutate({
                        staffId: approvalModalStaff.staff_id,
                        decision: 'Deleted',
                      })
                    }
                    className="inline-flex items-center space-x-1 px-3 py-2 rounded-lg bg-red-50 text-red-700 border border-red-200 hover:bg-red-100 font-semibold cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Reject / Terminate</span>
                  </button>
                  )}
                  <button
                    type="button"
                    disabled={decisionMutation.isPending}
                    onClick={() =>
                      decisionMutation.mutate({
                        staffId: approvalModalStaff.staff_id,
                        decision: 'Review',
                      })
                    }
                    className="inline-flex items-center space-x-1 px-3 py-2 rounded-lg bg-purple-50 text-purple-700 border border-purple-200 hover:bg-purple-100 font-semibold cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Mark Review (Renew 7d)</span>
                  </button>
                </div>

                <button
                  type="button"
                  disabled={decisionMutation.isPending}
                  onClick={() =>
                    decisionMutation.mutate({
                      staffId: approvalModalStaff.staff_id,
                      decision: 'Approved',
                    })
                  }
                  className="inline-flex items-center space-x-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold shadow-xs cursor-pointer"
                >
                  <UserCheck className="w-4 h-4" />
                  <span>Approve → Convert to Permanent ID</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

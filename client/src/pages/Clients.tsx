import React, { useMemo, useState } from 'react';
import { ScrollTable } from '../components/ScrollTable';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../services/api';
import { useAuth } from '../context/AuthContext';
import { MANAGEMENT_ROLES, hasRole, canRemove, INCORPORATION_TYPES, constitutionRole } from '@shared/types';
import { openProtectedFile } from '../utils/links';
import {
  Building2,
  Plus,
  Search,
  Phone,
  Mail,
  MapPin,
  Briefcase,
  Camera,
  X,
  Trash2,
  Star,
  FileText,
  Pencil,
  AlertCircle,
  CheckCircle2,
  Receipt,
  BadgeCheck,
  Upload,
} from 'lucide-react';

// Nature of Business pick list (Office ERP)
export const NATURE_OF_BUSINESS = [
  'Manufacturing',
  'Trading',
  'Manufacturing & Trading',
  'Services',
  'Professional Services',
  'IT / ITES / Software',
  'Construction & Real Estate',
  'Infrastructure',
  'Banking',
  'NBFC / Financial Services',
  'Insurance',
  'Healthcare & Pharmaceuticals',
  'Education',
  'Hospitality & Tourism',
  'Logistics & Transportation',
  'Retail & E-commerce',
  'FMCG',
  'Agriculture & Allied',
  'Power & Energy',
  'Telecommunication',
  'Media & Entertainment',
  'Textiles',
  'Automobile & Auto Components',
  'Chemicals',
  'Mining & Metals',
  'Import / Export',
  'Trust / NGO / Section 8',
  'Government / PSU',
  'Others',
];

// GST state codes (first two digits of GSTIN)
export const GST_STATES: { code: string; name: string }[] = [
  { code: '01', name: 'Jammu & Kashmir' },
  { code: '02', name: 'Himachal Pradesh' },
  { code: '03', name: 'Punjab' },
  { code: '04', name: 'Chandigarh' },
  { code: '05', name: 'Uttarakhand' },
  { code: '06', name: 'Haryana' },
  { code: '07', name: 'Delhi' },
  { code: '08', name: 'Rajasthan' },
  { code: '09', name: 'Uttar Pradesh' },
  { code: '10', name: 'Bihar' },
  { code: '11', name: 'Sikkim' },
  { code: '12', name: 'Arunachal Pradesh' },
  { code: '13', name: 'Nagaland' },
  { code: '14', name: 'Manipur' },
  { code: '15', name: 'Mizoram' },
  { code: '16', name: 'Tripura' },
  { code: '17', name: 'Meghalaya' },
  { code: '18', name: 'Assam' },
  { code: '19', name: 'West Bengal' },
  { code: '20', name: 'Jharkhand' },
  { code: '21', name: 'Odisha' },
  { code: '22', name: 'Chhattisgarh' },
  { code: '23', name: 'Madhya Pradesh' },
  { code: '24', name: 'Gujarat' },
  { code: '26', name: 'Dadra & Nagar Haveli and Daman & Diu' },
  { code: '27', name: 'Maharashtra' },
  { code: '29', name: 'Karnataka' },
  { code: '30', name: 'Goa' },
  { code: '31', name: 'Lakshadweep' },
  { code: '32', name: 'Kerala' },
  { code: '33', name: 'Tamil Nadu' },
  { code: '34', name: 'Puducherry' },
  { code: '35', name: 'Andaman & Nicobar Islands' },
  { code: '36', name: 'Telangana' },
  { code: '37', name: 'Andhra Pradesh' },
  { code: '38', name: 'Ladakh' },
  { code: '97', name: 'Other Territory' },
];
const stateByCode = (code: string) => GST_STATES.find((s) => s.code === code);
const GSTIN_REGEX = /^[0-9]{2}[A-Z0-9]{13}$/;
const CIN_REGEX = /^[LU][0-9]{5}[A-Z]{2}[0-9]{4}[A-Z]{3}[0-9]{6}$/;
const LLPIN_REGEX = /^[A-Z]{3}-[0-9]{4}$/;
const TAN_REGEX = /^[A-Z]{4}[0-9]{5}[A-Z]$/;

type GstRow = { state_code: string; state: string; gstin: string; address: string; saved?: boolean };
type ContactRow = { name: string; mobile: string; email: string; address: string; is_primary: boolean; saved?: boolean };
type MemberRow = { name: string; mobile: string; email: string; pan: string; address: string; saved?: boolean };
type DocRow = { key: number; document_type: 'AOA' | 'MOA' | 'Others'; other_specify: string; files: File[] };

const emptyMember = (): MemberRow => ({ name: '', mobile: '', email: '', pan: '', address: '' });
const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const emptyContact = (primary = false): ContactRow => ({ name: '', mobile: '', email: '', address: '', is_primary: primary });
let docKey = 1;
const emptyDoc = (type: DocRow['document_type'] = 'AOA'): DocRow => ({ key: docKey++, document_type: type, other_specify: '', files: [] });

const inputCls =
  'w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:outline-none bg-white text-xs';

const SectionTitle: React.FC<{ n: number; title: string; right?: React.ReactNode }> = ({ n, title, right }) => (
  <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
    <h4 className="font-bold text-slate-800 uppercase tracking-wider text-[11px]">
      {n}. {title}
    </h4>
    {right}
  </div>
);

export const Clients: React.FC = () => {
  const { user: currentUser } = useAuth();
  const queryClient = useQueryClient();
  const canManageClients = hasRole(currentUser?.role, MANAGEMENT_ROLES);
  const isPartner = canRemove(currentUser?.role); // removing saved data is partner-only

  const [searchTerm, setSearchTerm] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<any | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // ---- form state ----
  const [pictureFile, setPictureFile] = useState<File | null>(null);
  const [picturePreview, setPicturePreview] = useState<string | null>(null);
  const [clientName, setClientName] = useState('');
  const [natureOfBusiness, setNatureOfBusiness] = useState('');
  const [pan, setPan] = useState('');
  const [incorporation, setIncorporation] = useState('');
  const [cin, setCin] = useState('');
  const [tan, setTan] = useState('');
  const [bizDescription, setBizDescription] = useState('');
  const [msme, setMsme] = useState<'Yes' | 'No'>('No');
  const [address, setAddress] = useState('');
  const [gstRows, setGstRows] = useState<GstRow[]>([]);
  const [stateToAdd, setStateToAdd] = useState('');
  const [contacts, setContacts] = useState<ContactRow[]>([emptyContact(true)]);
  const [members, setMembers] = useState<MemberRow[]>([emptyMember()]);
  const role = constitutionRole(incorporation); // key person label of the chosen nature of incorporation
  const [docRows, setDocRows] = useState<DocRow[]>([emptyDoc('AOA'), emptyDoc('MOA')]);

  const { data: clients, isLoading } = useQuery<any[]>({
    queryKey: ['clients'],
    queryFn: async () => (await api.get('/clients')).data.data,
  });

  const { data: editingDocs, refetch: refetchEditingDocs } = useQuery<any[]>({
    queryKey: ['clientRegistrationDocs', editing?.client_id],
    queryFn: async () => (await api.get(`/clients/${editing.client_id}/documents?category=Registration`)).data.data,
    enabled: !!editing,
  });

  const resetForm = () => {
    setPictureFile(null);
    setPicturePreview(null);
    setClientName('');
    setNatureOfBusiness('');
    setPan('');
    setIncorporation('');
    setCin('');
    setTan('');
    setBizDescription('');
    setMsme('No');
    setAddress('');
    setGstRows([]);
    setStateToAdd('');
    setContacts([emptyContact(true)]);
    setMembers([emptyMember()]);
    setDocRows([emptyDoc('AOA'), emptyDoc('MOA')]);
    setErrorMsg(null);
  };

  const openCreate = () => {
    resetForm();
    setEditing(null);
    setShowModal(true);
  };

  const openEdit = (c: any) => {
    resetForm();
    setEditing(c);
    setPicturePreview(c.profile_pic_url || null);
    setClientName(c.client_name || '');
    setNatureOfBusiness(c.nature_of_client || '');
    setPan(c.pan || '');
    setIncorporation(c.constitution_type || '');
    setCin(c.cin || '');
    setTan(c.tan || '');
    setBizDescription(c.business_description || '');
    setMsme(c.msme_status === 'Yes' ? 'Yes' : 'No');
    setAddress(c.address || '');
    const regs = Array.isArray(c.gst_registrations) ? c.gst_registrations : [];
    setGstRows(
      regs.map((g: any) => ({
        state_code: g.state_code || '',
        state: g.state || stateByCode(g.state_code)?.name || '',
        gstin: g.gstin || '',
        address: g.address || '',
        saved: true,
      }))
    );
    const pocs = (c.points_of_contact || []).map((p: any) => ({
      name: p.name || '',
      mobile: p.mobile || '',
      email: p.email || '',
      address: p.address || '',
      is_primary: !!p.is_primary,
      saved: true,
    }));
    if (pocs.length === 0 && c.contact_person) {
      pocs.push({ name: c.contact_person, mobile: c.phone || '', email: c.email || '', address: '', is_primary: true });
    }
    setContacts(pocs.length ? pocs : [emptyContact(true)]);
    const mems = (c.constitution_members || []).map((m: any) => ({
      name: m.name || '',
      mobile: m.mobile || '',
      email: m.email || '',
      pan: m.pan || '',
      address: m.address || '',
      saved: true,
    }));
    setMembers(mems.length ? mems : [emptyMember()]);
    setDocRows([emptyDoc('AOA')]);
    setShowModal(true);
  };

  // ---- GST helpers ----
  const addGstState = (code: string) => {
    const st = stateByCode(code);
    if (!st) return; // a client can hold several GSTINs in the same state
    setGstRows((prev) => [...prev, { state_code: st.code, state: st.name, gstin: '', address: '' }]);
    setStateToAdd('');
  };

  const updateGstin = (idx: number, raw: string) => {
    const gstin = raw.toUpperCase().replace(/\s/g, '').slice(0, 15);
    setGstRows((prev) => prev.map((g, i) => (i === idx ? { ...g, gstin } : g)));
  };

  const gstErrors = useMemo(
    () =>
      gstRows.map((g) => {
        if (!g.gstin) return 'GSTIN required';
        if (!GSTIN_REGEX.test(g.gstin)) return 'Enter a valid 15-character GSTIN';
        if (g.gstin.slice(0, 2) !== g.state_code) return `GSTIN must start with state code ${g.state_code}`;
        if (pan && pan.length === 10 && g.gstin.slice(2, 12) !== pan) return 'PAN inside GSTIN does not match client PAN';
        return null;
      }),
    [gstRows, pan]
  );

  // ---- Contacts ----
  const setPrimary = (idx: number) => setContacts((prev) => prev.map((c, i) => ({ ...c, is_primary: i === idx })));
  const removeContact = (idx: number) =>
    setContacts((prev) => {
      const next = prev.filter((_, i) => i !== idx);
      if (next.length > 0 && !next.some((c) => c.is_primary)) next[0] = { ...next[0], is_primary: true };
      return next.length ? next : [emptyContact(true)];
    });

  // ---- Save ----
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (cin && !CIN_REGEX.test(cin) && !LLPIN_REGEX.test(cin)) {
      setErrorMsg('CIN must be 21 characters (e.g. L17110MH1973PLC019786), or an LLPIN like AAB-1234.');
      return;
    }
    if (tan && !TAN_REGEX.test(tan)) {
      setErrorMsg('TAN must be 10 characters (e.g. DELA12345B).');
      return;
    }
    const seen = new Set<string>();
    if (gstRows.some((g) => g.gstin && (seen.has(g.gstin) || !seen.add(g.gstin)))) {
      setErrorMsg('The same GSTIN is entered twice.');
      return;
    }
    if (gstErrors.some(Boolean)) {
      setErrorMsg('Please correct the GST registration details.');
      return;
    }
    const filledMembers = members.filter((m) => m.name.trim());
    if (role && filledMembers.length === 0) {
      setErrorMsg(`Enter the ${role.role.toLowerCase()} details under Nature of Incorporation.`);
      return;
    }
    const badPan = filledMembers.find((m) => m.pan && !PAN_REGEX.test(m.pan));
    if (badPan) {
      setErrorMsg(`PAN of ${badPan.name.trim()} must be 10 characters (e.g. ABCDE1234F).`);
      return;
    }
    if (!contacts.some((c) => c.name.trim())) {
      setErrorMsg('Add at least one point of contact.');
      return;
    }
    const pendingDocs = docRows.filter((d) => d.files.length > 0);
    const badOther = pendingDocs.find((d) => d.document_type === 'Others' && !d.other_specify.trim());
    if (badOther) {
      setErrorMsg('Please specify the document name for "Others".');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        client_name: clientName,
        nature_of_client: natureOfBusiness,
        pan,
        constitution_type: incorporation,
        cin,
        tan,
        business_description: bizDescription,
        msme_status: msme,
        address,
        gst_registrations: gstRows,
        points_of_contact: contacts.filter((c) => c.name.trim()),
        constitution_members: (role?.single ? filledMembers.slice(0, 1) : filledMembers).map(({ saved, ...m }) => m),
      };
      const res = editing ? await api.put(`/clients/${editing.client_id}`, payload) : await api.post('/clients', payload);
      const clientId = res.data.data.client_id;

      if (pictureFile) {
        const fd = new FormData();
        fd.append('picture', pictureFile);
        await api.post(`/clients/${clientId}/picture`, fd);
      }

      for (const d of pendingDocs) {
        const fd = new FormData();
        fd.append('category', 'Registration');
        fd.append('document_type', d.document_type);
        if (d.document_type === 'Others') fd.append('other_specify', d.other_specify.trim());
        d.files.forEach((f) => fd.append('files', f));
        await api.post(`/clients/${clientId}/documents`, fd);
      }

      await queryClient.invalidateQueries({ queryKey: ['clients'] });
      queryClient.invalidateQueries({ queryKey: ['engagements'] });
      setShowModal(false);
      setNotice(editing ? `Client "${clientName}" updated.` : `Client "${clientName}" registered.`);
      setTimeout(() => setNotice(null), 3500);
      setEditing(null);
      resetForm();
    } catch (err: any) {
      setErrorMsg(err.response?.data?.error || 'Failed to save client.');
    } finally {
      setSaving(false);
    }
  };

  const deleteExistingDoc = async (docId: number) => {
    try {
      await api.delete(`/client-documents/${docId}`);
      refetchEditingDocs();
      queryClient.invalidateQueries({ queryKey: ['clients'] });
    } catch (err: any) {
      setErrorMsg(err.response?.data?.error || 'Failed to delete document.');
    }
  };

  const filteredClients = (clients || []).filter((c) => {
    const q = searchTerm.toLowerCase();
    return (
      c.client_name.toLowerCase().includes(q) ||
      (c.contact_person && c.contact_person.toLowerCase().includes(q)) ||
      (c.email && c.email.toLowerCase().includes(q)) ||
      (c.nature_of_client && c.nature_of_client.toLowerCase().includes(q)) ||
      (Array.isArray(c.gst_registrations) && c.gst_registrations.some((g: any) => (g.gstin || '').toLowerCase().includes(q)))
    );
  });

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Clients</h1>

        {canManageClients && (
          <button
            onClick={openCreate}
            className="inline-flex items-center space-x-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium shadow-sm transition cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Register New Client</span>
          </button>
        )}
      </div>

      {notice && (
        <div className="p-3 rounded-xl border bg-emerald-50 border-emerald-300 text-emerald-800 text-xs font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          {notice}
        </div>
      )}

      {/* Search Toolbar */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm flex items-center justify-between">
        <div className="relative w-full sm:w-96">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            placeholder="Search by name, contact, email, nature of business or GSTIN..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-9 pr-3 py-1.5 text-xs rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        <span className="text-xs text-slate-500 hidden sm:inline">
          Showing <strong>{filteredClients.length}</strong> clients
        </span>
      </div>

      {/* Clients Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {isLoading ? (
          <div className="col-span-full py-12 text-center text-slate-500 text-xs">Loading clients...</div>
        ) : filteredClients.length === 0 ? (
          <div className="col-span-full py-12 text-center text-slate-500 text-xs">No clients match the search query.</div>
        ) : (
          filteredClients.map((client) => {
            const regs = Array.isArray(client.gst_registrations) ? client.gst_registrations : [];
            const primary = (client.points_of_contact || []).find((p: any) => p.is_primary);
            return (
              <div
                key={client.client_id}
                className="bg-white rounded-xl border border-slate-200 shadow-sm hover:shadow-md transition p-5 flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center space-x-3 min-w-0">
                      {client.profile_pic_url ? (
                        <img
                          src={client.profile_pic_url}
                          alt={client.client_name}
                          className="w-11 h-11 rounded-xl object-cover border border-slate-200 shrink-0"
                        />
                      ) : (
                        <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-blue-500 to-indigo-600 text-white flex items-center justify-center font-bold text-sm shadow shrink-0">
                          {client.client_name.charAt(0)}
                        </div>
                      )}
                      <div className="min-w-0">
                        <h3 className="font-semibold text-slate-900 text-sm leading-tight truncate">{client.client_name}</h3>
                        <span className="text-[10px] text-slate-500 block truncate">
                          {[client.constitution_type, client.nature_of_client].filter(Boolean).join(' · ') || 'Nature of business not set'}
                        </span>
                        {(client.cin || client.tan) && (
                          <span className="text-[10px] text-slate-400 font-mono block truncate">
                            {[client.cin && `CIN ${client.cin}`, client.tan && `TAN ${client.tan}`].filter(Boolean).join(' · ')}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      {client.msme_status === 'Yes' && (
                        <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold">
                          MSME
                        </span>
                      )}
                      {canManageClients && (
                        <button
                          onClick={() => openEdit(client)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-50 text-[10px] font-semibold cursor-pointer"
                        >
                          <Pencil className="w-3 h-3" /> Edit
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="mt-4 space-y-2 text-xs text-slate-600 border-t border-slate-100 pt-3">
                    {(primary?.name || client.contact_person) && (
                      <div className="flex items-center space-x-2">
                        <Star className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                        <span className="text-slate-900 font-medium truncate">{primary?.name || client.contact_person}</span>
                        <span className="text-[10px] text-slate-400">Primary</span>
                      </div>
                    )}
                    {(primary?.email || client.email) && (
                      <div className="flex items-center space-x-2 text-slate-500">
                        <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="truncate">{primary?.email || client.email}</span>
                      </div>
                    )}
                    {(primary?.mobile || client.phone) && (
                      <div className="flex items-center space-x-2 text-slate-500">
                        <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span>{primary?.mobile || client.phone}</span>
                      </div>
                    )}
                    {client.address && (
                      <div className="flex items-start space-x-2 text-slate-500">
                        <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                        <span className="text-[11px] line-clamp-2">{client.address}</span>
                      </div>
                    )}
                    {regs.length > 0 && (
                      <div className="flex items-start space-x-2 text-slate-500">
                        <Receipt className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                        <div className="flex flex-wrap gap-1">
                          {regs.map((g: any) => (
                            <span
                              key={g.gstin}
                              title={`${g.state} — ${g.gstin}`}
                              className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-mono text-[10px]"
                            >
                              {g.state_code} · {g.gstin}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                <div className="mt-5 pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
                  <div className="flex items-center space-x-1.5 text-blue-600 font-medium">
                    <Briefcase className="w-3.5 h-3.5" />
                    <span>{client._count?.engagements || 0} Engagements</span>
                  </div>
                  <span className="text-[10px] text-slate-400 flex items-center gap-1">
                    <FileText className="w-3 h-3" />
                    {client._count?.documents || 0} Docs
                  </span>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Register / Edit Client Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 max-w-3xl w-full max-h-[92vh] flex flex-col overflow-hidden text-xs">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
              <h3 className="text-base font-bold text-slate-900">
                {editing ? `Edit Client — ${editing.client_name}` : 'Register New Client'}
              </h3>
              <button onClick={() => setShowModal(false)} className="p-1 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-6 overflow-y-auto space-y-6">
              {errorMsg && (
                <div className="p-2.5 rounded bg-red-50 text-red-700 border border-red-200 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  {errorMsg}
                </div>
              )}

              {/* 1. Company Details (picture is a small avatar beside the name) */}
              <div className="space-y-3">
                <SectionTitle n={1} title="Company Details" />
                <div className="flex items-end gap-3">
                  <label
                    title={picturePreview ? 'Change picture' : 'Upload company logo or photo (JPG / PNG)'}
                    className="relative w-12 h-12 rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 hover:border-blue-400 flex items-center justify-center overflow-hidden shrink-0 cursor-pointer group"
                  >
                    {picturePreview ? (
                      <img src={picturePreview} alt="Client" className="w-full h-full object-cover" />
                    ) : (
                      <Camera className="w-5 h-5 text-slate-400 group-hover:text-blue-500" />
                    )}
                    {picturePreview && (
                      <span className="absolute inset-0 bg-slate-900/50 text-white text-[9px] font-semibold items-center justify-center hidden group-hover:flex">
                        Change
                      </span>
                    )}
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0] || null;
                        setPictureFile(f);
                        setPicturePreview(f ? URL.createObjectURL(f) : editing?.profile_pic_url || null);
                      }}
                    />
                  </label>
                  <div className="flex-1 min-w-0">
                    <label className="block font-semibold text-slate-700 mb-1">Company / Entity Name *</label>
                    <input
                      type="text"
                      required
                      value={clientName}
                      onChange={(e) => setClientName(e.target.value)}
                      placeholder="e.g. Reliance Industries Limited"
                      className={inputCls}
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block font-semibold text-slate-700 mb-1">Nature of Business *</label>
                    <select
                      required
                      value={natureOfBusiness}
                      onChange={(e) => setNatureOfBusiness(e.target.value)}
                      className={inputCls}
                    >
                      <option value="">Select nature of business</option>
                      {NATURE_OF_BUSINESS.map((n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                      {natureOfBusiness && !NATURE_OF_BUSINESS.includes(natureOfBusiness) && (
                        <option value={natureOfBusiness}>{natureOfBusiness}</option>
                      )}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">MSME *</label>
                    <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                      {(['Yes', 'No'] as const).map((v) => (
                        <button
                          key={v}
                          type="button"
                          onClick={() => setMsme(v)}
                          className={`py-1 rounded-md font-semibold transition cursor-pointer ${
                            msme === v ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-500 hover:text-slate-800'
                          }`}
                        >
                          {v}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">PAN</label>
                    <input
                      type="text"
                      value={pan}
                      maxLength={10}
                      onChange={(e) => setPan(e.target.value.toUpperCase().replace(/\s/g, ''))}
                      placeholder="ABCDE1234F"
                      className={`${inputCls} font-mono uppercase`}
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">CIN / LLPIN</label>
                    <input
                      type="text"
                      value={cin}
                      maxLength={21}
                      onChange={(e) => setCin(e.target.value.toUpperCase().replace(/\s/g, ''))}
                      placeholder="L17110MH1973PLC019786"
                      className={`${inputCls} font-mono uppercase ${cin && !CIN_REGEX.test(cin) && !LLPIN_REGEX.test(cin) ? 'border-amber-400' : ''}`}
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">TAN</label>
                    <input
                      type="text"
                      value={tan}
                      maxLength={10}
                      onChange={(e) => setTan(e.target.value.toUpperCase().replace(/\s/g, ''))}
                      placeholder="DELA12345B"
                      className={`${inputCls} font-mono uppercase ${tan && !TAN_REGEX.test(tan) ? 'border-amber-400' : ''}`}
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Business Description</label>
                    <textarea
                      rows={2}
                      value={bizDescription}
                      onChange={(e) => setBizDescription(e.target.value)}
                      placeholder="What the entity does: products, services, key operations..."
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Registered Address</label>
                    <textarea
                      rows={2}
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="Registered office address..."
                      className={inputCls}
                    />
                  </div>
                </div>
              </div>

              {/* 2. GST (Multi State) */}
              <div className="space-y-3">
                <SectionTitle
                  n={2}
                  title="GST Registrations"
                  right={
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10px] text-slate-500">{gstRows.length} GSTIN(s)</span>
                      <select
                        value={stateToAdd}
                        onChange={(e) => {
                          setStateToAdd(e.target.value);
                          if (e.target.value) addGstState(e.target.value);
                        }}
                        title="Add a GSTIN: pick its state"
                        className="px-2 py-1 border border-blue-200 rounded bg-blue-50 text-blue-700 font-semibold text-[11px] cursor-pointer max-w-[11rem]"
                      >
                        <option value="">+ Add GSTIN</option>
                        {GST_STATES.map((s) => (
                          <option key={s.code} value={s.code}>
                            {s.code} — {s.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  }
                />

                {gstRows.length === 0 ? (
                  <div className="text-[11px] text-slate-400 italic">No GSTIN added (unregistered client). Use “+ Add GSTIN” to add one; a state can have more than one.</div>
                ) : (
                  <ScrollTable className="rounded-xl border border-slate-200 overflow-clip">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50 text-slate-600 text-[10px] uppercase">
                        <tr>
                          <th className="text-left px-3 py-2 w-48">State</th>
                          <th className="text-left px-3 py-2 w-56">GSTIN *</th>
                          <th className="text-left px-3 py-2">Principal Place of Business</th>
                          <th className="px-2 py-2 w-16"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {gstRows.map((g, idx) => (
                          <tr key={idx} className="align-top">
                            <td className="px-3 py-2">
                              <div className="font-semibold text-slate-800">{g.state}</div>
                              <div className="text-[10px] text-slate-400 font-mono">Code {g.state_code}</div>
                            </td>
                            <td className="px-3 py-2">
                              <input
                                type="text"
                                value={g.gstin}
                                onChange={(e) => updateGstin(idx, e.target.value)}
                                placeholder={`${g.state_code}ABCDE1234F1Z5`}
                                className={`${inputCls} font-mono uppercase ${gstErrors[idx] && g.gstin ? 'border-red-400 bg-red-50' : ''}`}
                              />
                              {gstErrors[idx] && g.gstin && (
                                <div className="text-[10px] text-red-600 mt-0.5">{gstErrors[idx]}</div>
                              )}
                            </td>
                            <td className="px-3 py-2">
                              <input
                                type="text"
                                value={g.address}
                                onChange={(e) =>
                                  setGstRows((prev) => prev.map((r, i) => (i === idx ? { ...r, address: e.target.value } : r)))
                                }
                                placeholder="Address as per GST certificate"
                                className={inputCls}
                              />
                            </td>
                            <td className="px-2 py-2 text-center whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() =>
                                  setGstRows((prev) => [
                                    ...prev.slice(0, idx + 1),
                                    { state_code: g.state_code, state: g.state, gstin: '', address: '' },
                                    ...prev.slice(idx + 1),
                                  ])
                                }
                                className="p-1.5 rounded text-slate-400 hover:text-blue-600 hover:bg-blue-50 cursor-pointer"
                                title={`Add another GSTIN in ${g.state}`}
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                              {(isPartner || !g.saved) && <button
                                type="button"
                                onClick={() => setGstRows((prev) => prev.filter((_, i) => i !== idx))}
                                className="p-1.5 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                                title="Remove state"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </ScrollTable>
                )}
              </div>

              {/* 3. Nature of Incorporation and its key persons (directors, proprietor, partners, karta...) */}
              <div className="space-y-3">
                <SectionTitle
                  n={3}
                  title="Nature of Incorporation"
                  right={
                    role && !role.single ? (
                      <button
                        type="button"
                        onClick={() => setMembers((prev) => [...prev, emptyMember()])}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100 font-semibold text-[11px] cursor-pointer"
                      >
                        <Plus className="w-3 h-3" /> Add {role.role}
                      </button>
                    ) : undefined
                  }
                />
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Nature of Incorporation *</label>
                    <select required value={incorporation} onChange={(e) => setIncorporation(e.target.value)} className={inputCls}>
                      <option value="">Select type of entity</option>
                      {INCORPORATION_TYPES.map((n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                      {incorporation && !(INCORPORATION_TYPES as readonly string[]).includes(incorporation) && (
                        <option value={incorporation}>{incorporation}</option>
                      )}
                    </select>
                  </div>
                  {role && (
                    <p className="sm:col-span-2 self-end pb-2 text-[11px] text-slate-500">
                      {role.single ? `Enter the ${role.role.toLowerCase()}'s details below.` : `Enter the ${role.plural.toLowerCase()}' details below. Use Add ${role.role} for more than one.`}
                    </p>
                  )}
                </div>
                {role && (
                  <div className="space-y-2">
                    {(role.single ? members.slice(0, 1) : members).map((m, idx) => (
                      <div key={idx} className="p-3 rounded-xl border space-y-2 bg-indigo-50/40 border-indigo-200">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-slate-700">
                            {role.role}
                            {!role.single && members.length > 1 ? ` ${idx + 1}` : ''}
                          </span>
                          {!role.single && members.length > 1 && (isPartner || !m.saved) && (
                            <button
                              type="button"
                              onClick={() => setMembers((prev) => prev.filter((_, i) => i !== idx))}
                              className="text-red-500 hover:text-red-700 text-[11px] font-semibold cursor-pointer"
                            >
                              Remove
                            </button>
                          )}
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                          <input
                            type="text"
                            placeholder={`${role.role} name *`}
                            required={idx === 0}
                            value={m.name}
                            onChange={(e) => setMembers((prev) => prev.map((r, i) => (i === idx ? { ...r, name: e.target.value } : r)))}
                            className={inputCls}
                          />
                          <input
                            type="text"
                            placeholder="Mobile"
                            value={m.mobile}
                            onChange={(e) => setMembers((prev) => prev.map((r, i) => (i === idx ? { ...r, mobile: e.target.value } : r)))}
                            className={inputCls}
                          />
                          <input
                            type="email"
                            placeholder="Email"
                            value={m.email}
                            onChange={(e) => setMembers((prev) => prev.map((r, i) => (i === idx ? { ...r, email: e.target.value } : r)))}
                            className={inputCls}
                          />
                          <input
                            type="text"
                            placeholder="PAN"
                            maxLength={10}
                            value={m.pan}
                            onChange={(e) =>
                              setMembers((prev) => prev.map((r, i) => (i === idx ? { ...r, pan: e.target.value.toUpperCase().replace(/\s/g, '') } : r)))
                            }
                            className={`${inputCls} font-mono uppercase ${m.pan && !PAN_REGEX.test(m.pan) ? 'border-amber-400' : ''}`}
                          />
                          <input
                            type="text"
                            placeholder="Address"
                            value={m.address}
                            onChange={(e) => setMembers((prev) => prev.map((r, i) => (i === idx ? { ...r, address: e.target.value } : r)))}
                            className={`${inputCls} sm:col-span-4`}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* 4. Points of Contact */}
              <div className="space-y-3">
                <SectionTitle
                  n={4}
                  title="Points of Contact"
                  right={
                    <button
                      type="button"
                      onClick={() => setContacts((prev) => [...prev, emptyContact(false)])}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100 font-semibold text-[11px] cursor-pointer"
                    >
                      <Plus className="w-3 h-3" /> Add Contact
                    </button>
                  }
                />
                <div className="space-y-2">
                  {contacts.map((c, idx) => (
                    <div
                      key={idx}
                      className={`p-3 rounded-xl border space-y-2 ${c.is_primary ? 'bg-blue-50/50 border-blue-200' : 'bg-slate-50 border-slate-200'}`}
                    >
                      <div className="flex items-center justify-between">
                        <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
                          <input type="radio" name="primary-contact" checked={c.is_primary} onChange={() => setPrimary(idx)} />
                          <span>{c.is_primary ? 'Primary Contact' : 'Set as Primary'}</span>
                          {c.is_primary && <BadgeCheck className="w-3.5 h-3.5 text-blue-600" />}
                        </label>
                        {contacts.length > 1 && (isPartner || !c.saved) && (
                          <button
                            type="button"
                            onClick={() => removeContact(idx)}
                            className="text-red-500 hover:text-red-700 text-[11px] font-semibold cursor-pointer"
                          >
                            Remove
                          </button>
                        )}
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <input
                          type="text"
                          placeholder="Name *"
                          required={idx === 0}
                          value={c.name}
                          onChange={(e) => setContacts((prev) => prev.map((r, i) => (i === idx ? { ...r, name: e.target.value } : r)))}
                          className={inputCls}
                        />
                        <input
                          type="text"
                          placeholder="Mobile"
                          value={c.mobile}
                          onChange={(e) => setContacts((prev) => prev.map((r, i) => (i === idx ? { ...r, mobile: e.target.value } : r)))}
                          className={inputCls}
                        />
                        <input
                          type="email"
                          placeholder="Email"
                          value={c.email}
                          onChange={(e) => setContacts((prev) => prev.map((r, i) => (i === idx ? { ...r, email: e.target.value } : r)))}
                          className={inputCls}
                        />
                        <input
                          type="text"
                          placeholder="Designation / Address"
                          value={c.address}
                          onChange={(e) => setContacts((prev) => prev.map((r, i) => (i === idx ? { ...r, address: e.target.value } : r)))}
                          className={`${inputCls} sm:col-span-3`}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* 5. Registration Certificates & Documents */}
              <div className="space-y-3">
                <SectionTitle
                  n={5}
                  title="Registration Certificates & Documents"
                  right={
                    <button
                      type="button"
                      onClick={() => setDocRows((prev) => [...prev, emptyDoc('Others')])}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100 font-semibold text-[11px] cursor-pointer"
                    >
                      <Plus className="w-3 h-3" /> Add Document
                    </button>
                  }
                />

                {editing && (editingDocs || []).length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[10px] uppercase font-bold text-slate-500">Uploaded</div>
                    {(editingDocs || []).map((d) => (
                      <div key={d.document_id} className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200 bg-white">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 font-bold text-[10px] shrink-0">
                            {d.document_type === 'Others' ? `Others: ${d.other_specify || d.document_name}` : d.document_type}
                          </span>
                          <button
                            type="button"
                            onClick={() => openProtectedFile(`/client-documents/${d.document_id}/download`, d.file_name)}
                            className="truncate text-blue-700 hover:underline cursor-pointer"
                          >
                            {d.file_name}
                          </button>
                        </div>
                        {isPartner && <button
                          type="button"
                          onClick={() => deleteExistingDoc(d.document_id)}
                          className="p-1 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                          title="Delete document"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>}
                      </div>
                    ))}
                  </div>
                )}

                <div className="space-y-2">
                  {docRows.map((d, idx) => (
                    <div key={d.key} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                      <select
                        value={d.document_type}
                        onChange={(e) =>
                          setDocRows((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, document_type: e.target.value as DocRow['document_type'] } : r))
                          )
                        }
                        className={`${inputCls} sm:col-span-3`}
                      >
                        <option value="AOA">AOA</option>
                        <option value="MOA">MOA</option>
                        <option value="Others">Others</option>
                      </select>
                      {d.document_type === 'Others' ? (
                        <input
                          type="text"
                          placeholder="Others (Please Specify) *"
                          value={d.other_specify}
                          onChange={(e) =>
                            setDocRows((prev) => prev.map((r, i) => (i === idx ? { ...r, other_specify: e.target.value } : r)))
                          }
                          className={`${inputCls} sm:col-span-4`}
                        />
                      ) : (
                        <div className="sm:col-span-4 text-[11px] text-slate-500">
                          {d.document_type === 'AOA' ? 'Articles of Association' : 'Memorandum of Association'}
                        </div>
                      )}
                      <input
                        type="file"
                        multiple
                        onChange={(e) => {
                          const files = Array.from(e.target.files || []);
                          setDocRows((prev) => prev.map((r, i) => (i === idx ? { ...r, files } : r)));
                        }}
                        className="sm:col-span-4 w-full text-[11px] file:mr-2 file:py-1 file:px-2.5 file:rounded file:border-0 file:bg-blue-50 file:text-blue-700"
                      />
                      <button
                        type="button"
                        onClick={() => setDocRows((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : [emptyDoc('AOA')]))}
                        className="sm:col-span-1 justify-self-end p-1.5 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                        title="Remove row"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-end space-x-3 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-4 py-2 border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50 transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-medium shadow-sm transition disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'Saving...' : editing ? 'Save Changes' : 'Save Client'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

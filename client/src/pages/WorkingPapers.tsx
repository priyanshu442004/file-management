import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollTable } from '../components/ScrollTable';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import api from '../services/api';
import { AuditEngagementDTO, canRemove } from '@shared/types';
import { useAuth } from '../context/AuthContext';
import { AttachmentPreview } from '../components/AttachmentPreview';
import { checklistPath, formatBytes } from '../utils/links';
import {
  Search,
  FileUp,
  FileText,
  FileSpreadsheet,
  FileImage,
  File as FileIcon,
  Trash2,
  Eye,
  CheckCircle2,
  AlertCircle,
  X,
  FolderOpen,
} from 'lucide-react';

const iconFor = (name: string) => {
  const ext = name.split('.').pop()?.toLowerCase() || '';
  if (['xls', 'xlsx', 'csv'].includes(ext)) return <FileSpreadsheet className="w-4 h-4 text-emerald-600" />;
  if (['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(ext)) return <FileImage className="w-4 h-4 text-purple-600" />;
  if (['pdf', 'doc', 'docx', 'txt'].includes(ext)) return <FileText className="w-4 h-4 text-red-600" />;
  return <FileIcon className="w-4 h-4 text-slate-500" />;
};

export const WorkingPapers: React.FC = () => {
  const { user } = useAuth();
  const isPartner = canRemove(user?.role); // removing documents is partner-only
  const queryClient = useQueryClient();
  const fileInput = useRef<HTMLInputElement>(null);
  const [selectedEngagementId, setSelectedEngagementId] = useState<number | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 3500);
    return () => clearTimeout(t);
  }, [notice]);

  const { data: engagements } = useQuery<AuditEngagementDTO[]>({
    queryKey: ['engagements'],
    queryFn: async () => (await api.get('/engagements')).data.data,
  });

  useEffect(() => {
    if (engagements && engagements.length > 0) {
      if (!selectedEngagementId || !engagements.some((e) => e.engagement_id === selectedEngagementId)) {
        setSelectedEngagementId(engagements[0].engagement_id);
      }
    }
  }, [engagements, selectedEngagementId]);

  const selectedEng = engagements?.find((e) => e.engagement_id === selectedEngagementId);
  const clientId = selectedEng?.client_id;

  const docsKey = ['clientWorkingDocs', clientId];
  const { data: documents, isLoading } = useQuery<any[]>({
    queryKey: docsKey,
    queryFn: async () => (await api.get(`/clients/${clientId}/working-documents`)).data.data,
    enabled: !!clientId,
  });

  const filtered = useMemo(() => {
    const q = searchTerm.toLowerCase().trim();
    return (documents || []).filter(
      (d) =>
        !q ||
        d.file_name.toLowerCase().includes(q) ||
        (d.reference || '').toLowerCase().includes(q) ||
        (d.uploader?.name || '').toLowerCase().includes(q) ||
        (d.engagement_label || '').toLowerCase().includes(q)
    );
  }, [documents, searchTerm]);

  const [viewing, setViewing] = useState<any | null>(null);

  const uploadFiles = async (files: FileList | File[]) => {
    const list = Array.from(files);
    if (!clientId || list.length === 0) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('category', 'Working');
      if (selectedEngagementId) fd.append('engagement_id', String(selectedEngagementId));
      list.forEach((f) => fd.append('files', f));
      await api.post(`/clients/${clientId}/documents`, fd);
      await queryClient.invalidateQueries({ queryKey: docsKey });
      setNotice({ type: 'success', message: `${list.length} document(s) uploaded.` });
    } catch (err: any) {
      setNotice({ type: 'error', message: err.response?.data?.error || 'Upload failed.' });
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const deleteDoc = async (d: any) => {
    try {
      if (d.source === 'Checklist') await api.delete(`/attachments/${d.id}`);
      else await api.delete(`/client-documents/${d.id}`);
      await queryClient.invalidateQueries({ queryKey: docsKey });
      setNotice({ type: 'success', message: 'Document deleted.' });
    } catch (err: any) {
      setNotice({ type: 'error', message: err.response?.data?.error || 'Delete failed.' });
    } finally {
      setConfirmDelete(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <h1 className="text-[22px] font-semibold tracking-tight text-slate-900">Working Papers</h1>

        <div className="flex items-center space-x-2">
          <span className="text-xs font-medium text-slate-600">Engagement</span>
          <select
            value={selectedEngagementId || ''}
            onChange={(e) => setSelectedEngagementId(Number(e.target.value))}
            className="text-xs rounded-lg border border-slate-300 py-1.5 px-3 bg-white font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500 shadow-sm"
          >
            {engagements?.map((eng) => (
              <option key={eng.engagement_id} value={eng.engagement_id}>
                {eng.client.client_name} — {eng.audit_type?.audit_name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {notice && (
        <div
          className={`p-3 rounded-xl border text-xs font-medium flex items-center justify-between ${
            notice.type === 'success' ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-red-50 text-red-800 border-red-200'
          }`}
        >
          <div className="flex items-center space-x-2">
            {notice.type === 'success' ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
            <span>{notice.message}</span>
          </div>
          <button onClick={() => setNotice(null)} className="text-slate-400 hover:text-slate-600">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {!engagements || engagements.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-slate-500 text-xs">
          No engagements yet. Create an engagement to start attaching client documents.
        </div>
      ) : (
        <>
          {/* Upload zone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              if (e.dataTransfer.files?.length) uploadFiles(e.dataTransfer.files);
            }}
            className={`rounded-xl border-2 border-dashed p-6 flex flex-col sm:flex-row items-center justify-between gap-4 transition ${
              dragOver ? 'border-blue-500 bg-blue-50' : 'border-slate-300 bg-white'
            }`}
          >
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center">
                <FolderOpen className="w-5 h-5" />
              </div>
              <div>
                <div className="text-sm font-bold text-slate-900">{selectedEng?.client.client_name}</div>
                <div className="text-xs text-slate-500">
                  Drop files here or choose files to attach documents for this client.
                </div>
              </div>
            </div>
            <label
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold text-white shadow-sm cursor-pointer ${
                uploading ? 'bg-slate-400' : 'bg-blue-600 hover:bg-blue-700'
              }`}
            >
              <FileUp className="w-4 h-4" />
              <span>{uploading ? 'Uploading...' : 'Upload Documents'}</span>
              <input
                ref={fileInput}
                type="file"
                multiple
                disabled={uploading}
                className="hidden"
                onChange={(e) => e.target.files && uploadFiles(e.target.files)}
              />
            </label>
          </div>

          {/* Search */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
            <div className="relative w-full sm:w-96">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                placeholder="Search documents by name, checklist ref, uploaded by..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-9 pr-3 py-1.5 text-xs rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
            <span className="text-xs text-slate-500">
              <strong>{filtered.length}</strong> document(s) for {selectedEng?.client.client_name}
            </span>
          </div>

          {/* Documents table */}
          <ScrollTable className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-clip">
            <table className="w-full text-xs text-left min-w-[860px]">
              <thead className="bg-slate-100 text-slate-700 font-semibold text-[11px]">
                <tr>
                  <th className="py-2.5 px-4">Document</th>
                  <th className="py-2.5 px-3">Attached From</th>
                  <th className="py-2.5 px-3">Engagement</th>
                  <th className="py-2.5 px-3">Uploaded By</th>
                  <th className="py-2.5 px-3">Date</th>
                  <th className="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {isLoading ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      Loading documents...
                    </td>
                  </tr>
                ) : filtered.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-500">
                      No documents attached for this client yet.
                    </td>
                  </tr>
                ) : (
                  filtered.map((d) => (
                    <tr key={d.key} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => setViewing(d)}
                          className="flex items-center gap-2 text-left text-slate-900 font-medium hover:text-blue-700 cursor-pointer"
                        >
                          {iconFor(d.file_name)}
                          <span className="truncate max-w-[280px]">{d.file_name}</span>
                        </button>
                        {d.file_size ? <div className="text-[11px] text-slate-400 ml-6">{formatBytes(d.file_size)}</div> : null}
                      </td>
                      <td className="py-3 px-3">
                        {d.source === 'Checklist' && d.working_id ? (
                          <Link
                            to={checklistPath(d.engagement_id, d.working_id)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 font-semibold hover:bg-blue-100"
                          >
                            Checklist Ref {d.reference}
                          </Link>
                        ) : (
                          <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold">Working Papers</span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-slate-600">{d.engagement_label || '—'}</td>
                      <td className="py-3 px-3 text-slate-700">{d.uploader?.name || '—'}</td>
                      <td className="py-3 px-3 text-slate-500 whitespace-nowrap">
                        {new Date(d.uploaded_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
                      </td>
                      <td className="py-3 px-3">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setViewing(d)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer"
                          >
                            <Eye className="w-3 h-3" /> Open
                          </button>
                          {!isPartner ? null : confirmDelete === d.key ? (
                            <>
                              <button
                                type="button"
                                onClick={() => deleteDoc(d)}
                                className="px-2 py-1 rounded bg-red-600 text-white font-semibold hover:bg-red-700 cursor-pointer"
                              >
                                Confirm
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDelete(null)}
                                className="px-2 py-1 rounded border border-slate-300 text-slate-600 cursor-pointer"
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDelete(d.key)}
                              className="p-1.5 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                              title="Delete document"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </ScrollTable>
        </>
      )}
      {viewing && (
        <AttachmentPreview
          name={viewing.file_name}
          mime={viewing.mime_type}
          sizeText={formatBytes(viewing.file_size)}
          load={async () => (await api.get(viewing.download_url.replace(/^\/api/, ''), { responseType: 'blob' })).data}
          onClose={() => setViewing(null)}
        />
      )}
    </div>
  );
};

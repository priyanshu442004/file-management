import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import api from '../services/api';
import { BookOpenCheck, Download, Eye, FileText, Loader2, X, AlertCircle } from 'lucide-react';

/**
 * Guided Audit Procedures: the Word files of a checklist row (or of one of its folders), shown as
 * they are. Users can only view or download them.
 */

type Doc = { file_id: number; name: string; file_size?: number | null; has_view: boolean };

const fmtSize = (n?: number | null) => (!n ? '' : n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const ext = (name: string) => (name.split('.').pop() || '').toUpperCase();

export const downloadLibraryFile = async (fileId: number, name: string) => {
  const blob = (await api.get(`/checklist-files/${fileId}/file?download=1`, { responseType: 'blob' })).data as Blob;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
};

/** Full-screen read-only viewer (the PDF rendering of the Word file). */
const DocViewer: React.FC<{ doc: Doc; onClose: () => void }> = ({ doc, onClose }) => {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let revoke: string | null = null;
    (async () => {
      try {
        const res = await api.get(`/checklist-files/${doc.file_id}/file?variant=view`, { responseType: 'blob' });
        const blob = new Blob([res.data], { type: 'application/pdf' });
        revoke = URL.createObjectURL(blob);
        setUrl(revoke);
      } catch {
        setError('This document could not be opened. You can still download it.');
      }
    })();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (revoke) URL.revokeObjectURL(revoke);
    };
  }, [doc.file_id, onClose]);

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={doc.name} className="fixed inset-0 z-[110] bg-slate-800 flex flex-col">
      <div className="shrink-0 flex items-center gap-3 px-4 py-2.5 bg-gradient-to-r from-blue-900 via-slate-900 to-indigo-900 text-white">
        <FileText className="w-5 h-5 text-blue-300 shrink-0" />
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-bold truncate" title={doc.name}>
            {doc.name.replace(/\.[^.]+$/, '')}
          </h3>
          <p className="text-[10px] text-blue-100/80">Guided Audit Procedure · view only</p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            await downloadLibraryFile(doc.file_id, doc.name).catch(() => setError('Download failed.'));
            setBusy(false);
          }}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white text-blue-800 text-xs font-bold hover:bg-blue-50 disabled:opacity-50 cursor-pointer"
        >
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />} Download {ext(doc.name)}
        </button>
        <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg text-white/70 hover:text-white hover:bg-white/10 cursor-pointer">
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="flex-1 min-h-0">
        {error ? (
          <div className="h-full flex flex-col items-center justify-center gap-3 text-sm text-slate-200">
            <AlertCircle className="w-8 h-8 text-amber-400" /> {error}
          </div>
        ) : !url ? (
          <div className="h-full flex items-center justify-center gap-2 text-sm text-slate-300">
            <Loader2 className="w-5 h-5 animate-spin" /> Opening document...
          </div>
        ) : (
          <iframe title={doc.name} src={`${url}#toolbar=1&view=FitH`} className="w-full h-full border-0 bg-white" />
        )}
      </div>
    </div>,
    document.body
  );
};

export const GuidedDocsDialog: React.FC<{
  workingId?: number;
  /** a statutory section's own documents (checklist page heading) */
  checklistItemId?: number;
  folderId: number | null;
  folderName?: string;
  onClose: () => void;
}> = ({ workingId, checklistItemId, folderId, folderName, onClose }) => {
  const [viewing, setViewing] = useState<Doc | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { data: docs, isLoading } = useQuery<Doc[]>({
    queryKey: ['guidedDocs', workingId, checklistItemId, folderId],
    queryFn: async () =>
      checklistItemId
        ? (await api.get(`/checklist-items/${checklistItemId}/guided-docs`)).data.data
        : (await api.get(`/working-items/${workingId}/guided-docs`, { params: folderId ? { folder: folderId } : {} })).data.data,
    staleTime: 5 * 60 * 1000,
  });

  useEffect(() => {
    if (viewing) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, viewing]);

  return createPortal(
    <>
      <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm" onMouseDown={onClose}>
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Guided Audit Procedures"
          onMouseDown={(e) => e.stopPropagation()}
          className="w-full max-w-2xl max-h-[calc(100vh-2rem)] flex flex-col bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden"
        >
          <div className="shrink-0 flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-200 bg-gradient-to-r from-slate-50 to-blue-50/60">
            <div className="flex items-start gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0 shadow-sm">
                <BookOpenCheck className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900">Guided Audit Procedures</h3>
                <p className="text-[11px] text-slate-500 truncate">{folderName ? `In ${folderName}` : 'Word documents for this checklist'} · view or download</p>
              </div>
            </div>
            <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-white cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
          {error && <div className="mx-5 mt-3 p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>}
          <div className="flex-1 min-h-0 overflow-y-auto p-3">
            {isLoading ? (
              <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500">
                <Loader2 className="w-4 h-4 animate-spin" /> Loading documents...
              </div>
            ) : !docs?.length ? (
              <div className="py-10 text-center text-xs text-slate-500">No guided procedures in this {folderId ? 'folder' : 'checklist'}.</div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {docs.map((d) => (
                  <li key={d.file_id} className="flex items-center gap-3 px-2 py-2.5 rounded-lg hover:bg-slate-50">
                    <div className="w-9 h-9 rounded-lg bg-blue-50 border border-blue-200 text-blue-700 flex flex-col items-center justify-center shrink-0">
                      <FileText className="w-4 h-4" />
                      <span className="text-[7px] font-bold leading-none mt-0.5">{ext(d.name)}</span>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-slate-900 truncate" title={d.name}>
                        {d.name.replace(/\.[^.]+$/, '')}
                      </p>
                      <p className="text-[10px] text-slate-400">{fmtSize(d.file_size)}</p>
                    </div>
                    <button
                      type="button"
                      disabled={!d.has_view}
                      title={d.has_view ? 'View' : 'No preview available — download to open'}
                      onClick={() => setViewing(d)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-blue-200 bg-blue-50 text-blue-700 text-[11px] font-semibold hover:bg-blue-100 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" /> View
                    </button>
                    <button
                      type="button"
                      disabled={busyId === d.file_id}
                      onClick={async () => {
                        setBusyId(d.file_id);
                        setError(null);
                        await downloadLibraryFile(d.file_id, d.name).catch(() => setError(`Could not download ${d.name}.`));
                        setBusyId(null);
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-[11px] font-semibold hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
                    >
                      {busyId === d.file_id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />} Download
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
      {viewing && <DocViewer doc={viewing} onClose={() => setViewing(null)} />}
    </>,
    document.body
  );
};

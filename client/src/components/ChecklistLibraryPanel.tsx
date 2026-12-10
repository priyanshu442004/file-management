import React, { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../services/api';
import { Library, Upload, Loader2, CheckCircle2, AlertCircle, FileSpreadsheet, FileText, Folder } from 'lucide-react';

type Section = { ref: string; title: string; standard?: string; folders: number; excel: number; docs: number; bytes: number };

/**
 * Statutory Audit checklist library (BGJC folder). Upload one or more library zips; each replaces the
 * sections it contains. Files are stored in the app's storage and opened from there.
 */
export const ChecklistLibraryPanel: React.FC = () => {
  const queryClient = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<{ name: string; pct: number }[]>([]);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const { data, isLoading } = useQuery<{ sections: Section[] }>({
    queryKey: ['statutoryLibrary'],
    queryFn: async () => (await api.get('/library/statutory')).data.data,
  });
  const sections = data?.sections || [];
  const totals = sections.reduce((t, s) => ({ excel: t.excel + s.excel, docs: t.docs + s.docs, folders: t.folders + s.folders }), { excel: 0, docs: 0, folders: 0 });

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setMsg(null);
    const list = Array.from(files);
    setProgress(list.map((f) => ({ name: f.name, pct: 0 })));
    const done: string[] = [];
    for (const f of list) {
      const fd = new FormData();
      fd.append('file', f);
      try {
        const res = await api.post('/library/statutory/import', fd, {
          timeout: 15 * 60 * 1000,
          onUploadProgress: (e) => e.total && setProgress((p) => p.map((x) => (x.name === f.name ? { ...x, pct: Math.round((e.loaded / e.total!) * 100) } : x))),
        });
        done.push(...(res.data.sections || []).map((s: any) => s.ref));
      } catch (err: any) {
        setMsg({ type: 'error', text: `${f.name}: ${err.response?.data?.error || err.message || 'upload failed'}` });
        break;
      } finally {
        setProgress((p) => p.filter((x) => x.name !== f.name));
      }
    }
    setProgress([]);
    if (done.length) setMsg((m) => m || { type: 'success', text: `Imported sections ${done.join(', ')}.` });
    queryClient.invalidateQueries({ queryKey: ['statutoryLibrary'] });
    queryClient.invalidateQueries({ queryKey: ['auditTypes'] });
  };

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-5 text-xs space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
            <Library className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-slate-900">Checklist Library — Statutory Financial Audit (Ind AS)</h2>
            <p className="text-slate-500 mt-0.5">
              Sections become checklists, Excel files their sub checklists (by folder), Word files their Guided Audit Procedures.
            </p>
          </div>
        </div>
        <div>
          <input ref={inputRef} type="file" accept=".zip" multiple className="hidden" data-testid="library-zip-input" onChange={(e) => { upload(e.target.files); e.target.value = ''; }} />
          <button
            type="button"
            disabled={progress.length > 0}
            onClick={() => inputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold disabled:opacity-50 cursor-pointer"
          >
            {progress.length ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />} Upload library zip
          </button>
        </div>
      </div>

      {progress.map((p) => (
        <div key={p.name} className="flex items-center gap-2 p-2 rounded-lg bg-indigo-50 border border-indigo-200">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-600" />
          <span className="font-semibold text-slate-700 truncate">{p.name}</span>
          <span className="ml-auto text-slate-500">{p.pct < 100 ? `Uploading ${p.pct}%` : 'Storing files...'}</span>
        </div>
      ))}
      {msg && (
        <div className={`p-2.5 rounded-lg border flex items-center gap-2 font-medium ${msg.type === 'success' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-red-50 border-red-200 text-red-800'}`}>
          {msg.type === 'success' ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />} {msg.text}
        </div>
      )}

      {isLoading ? (
        <p className="text-slate-500">Loading library...</p>
      ) : sections.length === 0 ? (
        <p className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-800">The library is empty: upload the library zip to use the Statutory Audit framework.</p>
      ) : (
        <div className="rounded-lg border border-slate-200 overflow-hidden">
          <table className="w-full text-left">
            <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-3 py-2 w-16">Ref</th>
                <th className="px-3 py-2">Checklist</th>
                <th className="px-3 py-2 text-center">Folders</th>
                <th className="px-3 py-2 text-center">Excel</th>
                <th className="px-3 py-2 text-center">Word</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sections.map((s) => (
                <tr key={s.ref}>
                  <td className="px-3 py-2 font-mono font-bold">{s.ref}</td>
                  <td className="px-3 py-2 font-semibold text-slate-800">{s.title}</td>
                  <td className="px-3 py-2 text-center"><Folder className="inline w-3 h-3 text-amber-600 mr-1" />{s.folders}</td>
                  <td className="px-3 py-2 text-center"><FileSpreadsheet className="inline w-3 h-3 text-emerald-600 mr-1" />{s.excel}</td>
                  <td className="px-3 py-2 text-center"><FileText className="inline w-3 h-3 text-blue-600 mr-1" />{s.docs}</td>
                </tr>
              ))}
              <tr className="bg-slate-50 font-bold">
                <td className="px-3 py-2" colSpan={2}>Total</td>
                <td className="px-3 py-2 text-center">{totals.folders}</td>
                <td className="px-3 py-2 text-center">{totals.excel}</td>
                <td className="px-3 py-2 text-center">{totals.docs}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

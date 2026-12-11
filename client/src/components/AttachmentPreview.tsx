import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, X, Loader2, AlertCircle, FileText, Maximize2, Minimize2 } from 'lucide-react';
import { saveBlob } from '../utils/docx';
import { sanitizeHtml } from './RichText';
import { parseCsv } from '../utils/sheet';

/**
 * Opens an attached file inside the app first (images, PDF, video / audio, text and CSV, Word,
 * Excel), with Download in the header. Files that cannot be shown offer the download only.
 */

type Kind = 'image' | 'pdf' | 'video' | 'audio' | 'text' | 'csv' | 'docx' | 'xlsx' | 'other';
const kindOf = (name: string, mime?: string | null): Kind => {
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'avif'].includes(ext) || mime?.startsWith('image/')) return 'image';
  if (ext === 'pdf' || mime === 'application/pdf') return 'pdf';
  if (['mp4', 'webm', 'mov', 'm4v', 'ogv'].includes(ext) || mime?.startsWith('video/')) return 'video';
  if (['mp3', 'wav', 'm4a', 'ogg', 'aac'].includes(ext) || mime?.startsWith('audio/')) return 'audio';
  if (['csv', 'tsv'].includes(ext)) return 'csv';
  if (['txt', 'log', 'json', 'xml', 'md'].includes(ext) || mime?.startsWith('text/')) return 'text';
  if (ext === 'docx') return 'docx';
  if (['xlsx', 'xlsm', 'xls'].includes(ext)) return 'xlsx';
  return 'other';
};

const Table: React.FC<{ rows: string[][] }> = ({ rows }) => (
  <div className="overflow-auto">
    <table className="border-collapse text-[12px] text-slate-900">
      <tbody>
        {rows.slice(0, 2000).map((r, i) => (
          <tr key={i} className={i === 0 ? 'bg-slate-100 font-semibold' : ''}>
            {r.map((c, j) => (
              <td key={j} className="border border-slate-300 px-1.5 py-0.5 align-top whitespace-pre-wrap max-w-[420px]">
                {c}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

export const AttachmentPreview: React.FC<{
  name: string;
  mime?: string | null;
  sizeText?: string;
  load: () => Promise<Blob>;
  onClose: () => void;
}> = ({ name, mime, sizeText, load, onClose }) => {
  const kind = kindOf(name, mime);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [content, setContent] = useState<React.ReactNode>(null);
  const [error, setError] = useState<string | null>(null);
  const [full, setFull] = useState(false);

  useEffect(() => {
    let alive = true;
    let objectUrl: string | null = null;
    (async () => {
      try {
        let b = await load();
        if (!alive) return;
        // PDFs and media need the right type for the browser viewer
        if (kind === 'pdf' && b.type !== 'application/pdf') b = new Blob([b], { type: 'application/pdf' });
        setBlob(b);
        if (['image', 'pdf', 'video', 'audio'].includes(kind)) {
          objectUrl = URL.createObjectURL(b);
          setUrl(objectUrl);
        } else if (kind === 'text') {
          const t = await b.text();
          setContent(<pre className="whitespace-pre-wrap break-words text-[12px] font-mono text-slate-800">{t.slice(0, 2_000_000)}</pre>);
        } else if (kind === 'csv') {
          setContent(<Table rows={parseCsv(await b.text())} />);
        } else if (kind === 'docx') {
          // @ts-ignore: the browser bundle has no type declarations
          const mod: any = await import('mammoth/mammoth.browser.js');
          const mammoth = mod.default || mod;
          const res = await mammoth.convertToHtml({ arrayBuffer: await b.arrayBuffer() });
          setContent(<div className="rich-text word-page" dangerouslySetInnerHTML={{ __html: sanitizeHtml(res.value || '') }} />);
        } else if (kind === 'xlsx') {
          const { workbookToSheets, DocumentSheet } = await import('./ExcelView');
          const sheets = await workbookToSheets(new File([b], name));
          const visible = sheets.filter((s: any) => !(s?.hide === 1 || s?.hide === '1'));
          setContent(
            <div className="space-y-6">
              {visible.map((s: any, i: number) => (
                <section key={s.id || i}>
                  {visible.length > 1 && <h3 className="text-sm font-bold text-slate-800 mb-2">{s.name || `Sheet ${i + 1}`}</h3>}
                  <DocumentSheet sheet={s} />
                </section>
              ))}
            </div>
          );
        }
      } catch (err: any) {
        if (alive) setError(err?.message || 'The file could not be opened.');
      }
    })();
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const download = async () => {
    try {
      saveBlob(blob || (await load()), name);
    } catch {
      setError('The file could not be downloaded.');
    }
  };

  const loading = !error && !url && !content && kind !== 'other';

  return createPortal(
    <div className={`fixed inset-0 z-[140] flex items-center justify-center bg-slate-900/70 backdrop-blur-sm ${full ? '' : 'p-3 sm:p-6'}`} onMouseDown={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={name}
        onMouseDown={(e) => e.stopPropagation()}
        className={`bg-white flex flex-col overflow-hidden shadow-2xl ${full ? 'w-full h-full' : 'w-full max-w-6xl h-full max-h-[92vh] rounded-2xl'}`}
      >
        <div className="shrink-0 flex items-center gap-3 px-4 py-2.5 border-b border-slate-200 bg-slate-50">
          <FileText className="w-4 h-4 text-blue-700 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="text-sm font-bold text-slate-900 truncate" title={name}>
              {name}
            </div>
            {sizeText && <div className="text-[10px] text-slate-500">{sizeText}</div>}
          </div>
          <button
            type="button"
            onClick={download}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Download
          </button>
          <button
            type="button"
            onClick={() => setFull((f) => !f)}
            title={full ? 'Exit full screen' : 'Full screen'}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-white cursor-pointer"
          >
            {full ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-white cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="flex-1 min-h-0 overflow-auto bg-slate-100">
          {error ? (
            <div className="h-full flex flex-col items-center justify-center gap-2 text-sm text-slate-600 p-6 text-center">
              <AlertCircle className="w-8 h-8 text-red-500" />
              {error}
              <span className="text-xs text-slate-500">You can still download the file.</span>
            </div>
          ) : loading ? (
            <div className="h-full flex items-center justify-center gap-2 text-sm text-slate-500">
              <Loader2 className="w-5 h-5 animate-spin text-blue-600" /> Opening {name}...
            </div>
          ) : kind === 'image' && url ? (
            <div className="min-h-full flex items-center justify-center p-4">
              <img src={url} alt={name} className="max-w-full max-h-[85vh] object-contain shadow bg-white" />
            </div>
          ) : kind === 'pdf' && url ? (
            <iframe title={name} src={url} className="w-full h-full bg-white" />
          ) : kind === 'video' && url ? (
            <div className="h-full flex items-center justify-center p-4 bg-black">
              <video src={url} controls className="max-w-full max-h-full" />
            </div>
          ) : kind === 'audio' && url ? (
            <div className="h-full flex items-center justify-center p-4">
              <audio src={url} controls />
            </div>
          ) : content ? (
            <div className="m-4 sm:mx-auto sm:my-6 max-w-[1000px] bg-white border border-slate-200 shadow-sm rounded px-6 sm:px-10 py-8">{content}</div>
          ) : (
            <div className="h-full flex flex-col items-center justify-center gap-2 text-sm text-slate-600 p-6 text-center">
              <FileText className="w-10 h-10 text-slate-300" />
              This type of file cannot be shown in the browser.
              <button type="button" onClick={download} className="mt-1 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold cursor-pointer">
                <Download className="w-3.5 h-3.5" /> Download {name}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};

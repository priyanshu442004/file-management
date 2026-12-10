import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Workbook } from '@fortune-sheet/react';
import '@fortune-sheet/react/dist/index.css';
import { transformExcelToFortune, transformFortuneToExcel } from '@corbe30/fortune-excel';
import * as feConstants from '@corbe30/fortune-excel/dist/common/constant';
import * as feEmf from '@corbe30/fortune-excel/dist/common/emf';
import api from '../services/api';
import { ConfirmDialog } from './ContextMenu';
import { Download, FileSpreadsheet, FileText, Loader2, Save, X, AlertCircle, ChevronDown, RotateCcw } from 'lucide-react';

/**
 * Excel view of a workbook point (Statutory Audit / BGJC library). Opens the engagement's saved copy,
 * or the library template until the first save. Works like Excel: toolbar, formula bar, right-click
 * menu, sheet tabs. Saved as gzipped sheet JSON (lossless for the app); Download exports .xlsx.
 */

type Props = {
  sub: any;
  canReview?: boolean;
  onClose: () => void;
  onSwitchToWord: () => void;
  onSaved: (res: { status_changed: boolean; status?: string }) => void;
  onToast: (type: 'success' | 'error', message: string) => void;
};

/*
 * fortune-excel looks up a data-validation operator in a table keyed by validation type, and the
 * table only covers number, text and date rules, under Fortune's own operator names. A workbook
 * with a dropdown, time or custom rule that carries an operator (common in Excel-saved files)
 * crashed the import ("reading 'between'"). Fill the table in once: every type gets an entry and
 * Excel's own operator names map to the same codes. Unsupported rules are then dropped after import.
 */
(() => {
  const m: any = (feConstants as any).DATA_VERIFICATION_TYPE2_MAP;
  if (!m || m.__patched) return;
  const excelNames: Record<string, string> = {
    between: 'bw', notBetween: 'nb', equal: 'eq', notEqual: 'ne', notEqualTo: 'ne',
    greaterThan: 'gt', moreThanThe: 'gt', lessThan: 'lt',
    greaterThanOrEqual: 'gte', greaterOrEqualTo: 'gte', lessThanOrEqual: 'lte', lessThanOrEqualTo: 'lte',
  };
  Object.assign(m.common, excelNames);
  Object.assign(m.date, { ...excelNames, ...m.date });
  for (const key of ['dropdown', 'checkbox', 'validity', 'text_content', 'undefined', 'null']) m[key] = { ...excelNames, ...(m[key] || {}) };
  Object.defineProperty(m, '__patched', { value: true });
})();
/*
 * Old workbooks embed EMF pictures (logos, scanned signatures). fortune-excel's EMF reader throws a
 * bare string on records it doesn't know ("4 e"), which failed the whole workbook. A picture that
 * can't be drawn now comes out blank and the sheet still opens.
 */
(() => {
  const emf: any = (feEmf as any).FromEMF;
  if (!emf || emf.__safe) return;
  const parse = emf.Parse;
  emf.Parse = function (buff: any, genv: any) {
    try {
      return parse.call(this, buff, genv);
    } catch (e) {
      console.warn('[ExcelView] skipped an EMF picture the reader could not draw', e);
    }
  };
  emf.__safe = true;
})();
const KNOWN_VALIDATION = new Set(['dropdown', 'checkbox', 'number', 'number_integer', 'number_decimal', 'text_content', 'text_length', 'date', 'validity']);
const cleanSheets = (sheets: any[]) => {
  for (const s of sheets) {
    const dv = s?.dataVerification;
    if (!dv) continue;
    for (const k of Object.keys(dv)) {
      const v = dv[k];
      if (!v || !KNOWN_VALIDATION.has(v.type) || (v.type !== 'dropdown' && v.type !== 'checkbox' && !v.type2)) delete dv[k];
    }
  }
  return sheets;
};

const gzip = async (text: string): Promise<Blob> => {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Response(stream).blob();
};
const gunzip = async (buf: ArrayBuffer): Promise<string> => {
  const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).text();
};

/** Saved form of the sheets: cell list instead of the full (mostly empty) matrix. */
const toStored = (sheets: any[]) =>
  sheets.map((sh) => {
    const { data, ...rest } = sh;
    if (!Array.isArray(data)) return rest;
    const celldata: any[] = [];
    data.forEach((row: any[], r: number) => row?.forEach((v: any, c: number) => v != null && celldata.push({ r, c, v })));
    return { ...rest, celldata };
  });

const saveBlob = (blob: Blob, name: string) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
};

const ExcelView: React.FC<Props> = ({ sub, onClose, onSwitchToWord, onSaved, onToast }) => {
  const ref = useRef<any>(null);
  const [sheets, setSheets] = useState<any[] | null>(null);
  const [key, setKey] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [source, setSource] = useState<'saved' | 'template' | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmClose, setConfirmClose] = useState<null | 'close' | 'word' | 'reset'>(null);
  const [dlOpen, setDlOpen] = useState(false);
  const loadedAt = useRef(0);
  const title = sub.description || 'Workbook';
  const fileBase = (sub.template?.name || title).replace(/\.[^.]+$/, '');

  const loadTemplate = useCallback(async () => {
    if (!sub.template) throw new Error('This point has no workbook template.');
    const variant = sub.template.has_view ? 'view' : 'original';
    const buf = (await api.get(`/checklist-files/${sub.template.file_id}/file?variant=${variant}`, { responseType: 'arraybuffer' })).data;
    const name = sub.template.has_view ? `${fileBase}.xlsx` : sub.template.name;
    let parsed: any[] = [];
    await transformExcelToFortune(new File([buf], name), (s: any[]) => (parsed = s), () => undefined, { current: null });
    return cleanSheets(parsed);
  }, [sub.template, fileBase]);

  const load = useCallback(
    async (forceTemplate = false) => {
      setSheets(null);
      setError(null);
      try {
        let data: any[] | null = null;
        if (!forceTemplate) {
          const res = await api.get(`/sub-items/${sub.sub_id}/workbook`, { responseType: 'arraybuffer', validateStatus: (s) => s === 200 || s === 204 });
          if (res.status === 200) {
            data = JSON.parse(await gunzip(res.data));
            setSource('saved');
          }
        }
        if (!data) {
          data = await loadTemplate();
          setSource('template');
        }
        if (!data.length) throw new Error('The workbook has no sheets.');
        // Exactly one sheet must be the active one
        if (!data.some((s) => s.status === 1 || s.status === '1')) data[0].status = 1;
        loadedAt.current = Date.now();
        setDirty(forceTemplate);
        setSheets(data);
        setKey((k) => k + 1);
      } catch (err: any) {
        console.error('[ExcelView] open failed', err);
        setError(err?.response?.status === 404 ? 'The workbook file was not found in storage.' : err?.message || 'Could not open the workbook.');
      }
    },
    [sub.sub_id, loadTemplate]
  );

  useEffect(() => {
    load();
  }, [load]);

  // Column widths and row heights from the file (the grid needs them applied after it mounts)
  useEffect(() => {
    if (!sheets) return;
    const t = setTimeout(() => {
      for (const sh of sheets) {
        try {
          if (sh.config?.columnlen) ref.current?.setColumnWidth(sh.config.columnlen, { id: sh.id });
          if (sh.config?.rowlen) ref.current?.setRowHeight(sh.config.rowlen, { id: sh.id });
        } catch {
          /* sheet not ready yet */
        }
      }
    }, 60);
    return () => clearTimeout(t);
  }, [sheets, key]);

  // Leaving the browser tab with unsaved work asks first
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const save = async () => {
    if (!ref.current) return;
    setSaving(true);
    try {
      const body = await gzip(JSON.stringify(toStored(ref.current.getAllSheets())));
      const res = (
        await api.put(`/sub-items/${sub.sub_id}/workbook`, body, { headers: { 'Content-Type': 'application/octet-stream' } })
      ).data;
      setDirty(false);
      setSource('saved');
      onSaved({ status_changed: !!res.status_changed, status: res.data?.status });
      onToast('success', res.status_changed ? 'Workbook saved — marked "Modified Since Reviewed".' : 'Workbook saved.');
    } catch (err: any) {
      onToast('error', err.response?.data?.error || 'Could not save the workbook.');
    } finally {
      setSaving(false);
    }
  };

  const downloadXlsx = async () => {
    setDlOpen(false);
    try {
      const blob = await transformFortuneToExcel(ref, 'xlsx' as any, false);
      saveBlob(blob, `${fileBase}.xlsx`);
    } catch {
      onToast('error', 'Could not create the Excel file.');
    }
  };
  const downloadOriginal = async () => {
    setDlOpen(false);
    if (!sub.template) return;
    try {
      const blob = (await api.get(`/checklist-files/${sub.template.file_id}/file?download=1`, { responseType: 'blob' })).data;
      saveBlob(blob, sub.template.name);
    } catch {
      onToast('error', 'Could not download the original file.');
    }
  };

  // Ctrl + S saves
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (!saving && sheets) save();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  const leave = (to: 'close' | 'word') => {
    if (dirty) setConfirmClose(to);
    else if (to === 'close') onClose();
    else onSwitchToWord();
  };

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-[90] bg-white flex flex-col overflow-hidden">
      {/* Title bar */}
      <div className="shrink-0 flex items-center gap-3 px-3 sm:px-4 py-2 bg-gradient-to-r from-emerald-800 via-emerald-900 to-slate-900 text-white">
        <FileSpreadsheet className="w-5 h-5 text-emerald-300 shrink-0" />
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-bold truncate" title={title}>
            {title}
          </h3>
          <p className="text-[10px] text-emerald-100/80 truncate">
            {source === 'saved'
              ? `Saved copy${sub.workbook_updated_at ? ` · last saved ${new Date(sub.workbook_updated_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}` : ''}`
              : source === 'template'
              ? 'Library template — your changes are kept for this engagement once you save'
              : 'Opening...'}
            {dirty && <span className="ml-2 font-semibold text-amber-300">● Unsaved changes</span>}
          </p>
        </div>

        {/* Word / Excel switch */}
        <div className="hidden sm:inline-flex items-center p-0.5 rounded-lg bg-white/10 text-[11px] font-semibold" role="tablist" aria-label="View">
          <button type="button" role="tab" aria-selected="false" onClick={() => leave('word')} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-white/80 hover:text-white cursor-pointer">
            <FileText className="w-3.5 h-3.5" /> Word view
          </button>
          <span role="tab" aria-selected="true" className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white text-emerald-800 shadow-sm">
            <FileSpreadsheet className="w-3.5 h-3.5" /> Excel view
          </span>
        </div>

        <div className="relative">
          <button
            type="button"
            disabled={!sheets}
            onClick={() => setDlOpen((o) => !o)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/30 text-xs font-semibold hover:bg-white/10 disabled:opacity-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Download <ChevronDown className="w-3 h-3" />
          </button>
          {dlOpen && (
            <>
              <div className="fixed inset-0 z-10" onClick={() => setDlOpen(false)} />
              <div className="absolute right-0 mt-1 z-20 w-64 bg-white text-slate-700 rounded-xl border border-slate-200 shadow-xl p-1.5 text-xs">
                <button type="button" onClick={downloadXlsx} className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-emerald-50 cursor-pointer">
                  <div className="font-semibold">Current workbook (.xlsx)</div>
                  <div className="text-[10px] text-slate-500">Everything on screen, including unsaved edits</div>
                </button>
                {sub.template && (
                  <button type="button" onClick={downloadOriginal} className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-emerald-50 cursor-pointer">
                    <div className="font-semibold truncate">Original template</div>
                    <div className="text-[10px] text-slate-500 truncate">{sub.template.name}</div>
                  </button>
                )}
              </div>
            </>
          )}
        </div>
        {source === 'saved' && sub.template && (
          <button
            type="button"
            title="Replace the saved copy with the original template (takes effect when you save)"
            onClick={() => setConfirmClose('reset')}
            className="hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/30 text-xs font-semibold hover:bg-white/10 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Template
          </button>
        )}
        <button
          type="button"
          disabled={!sheets || saving}
          onClick={save}
          title="Save (Ctrl + S)"
          className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-white text-emerald-800 text-xs font-bold hover:bg-emerald-50 disabled:opacity-50 cursor-pointer shadow-sm"
        >
          {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />} Save
        </button>
        <button type="button" onClick={() => leave('close')} aria-label="Close" className="p-1.5 rounded-lg text-white/70 hover:text-white hover:bg-white/10 cursor-pointer">
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Grid */}
      <div className="flex-1 min-h-0 relative">
        {error ? (
          <div className="h-full flex flex-col items-center justify-center gap-3 text-sm text-slate-600">
            <AlertCircle className="w-8 h-8 text-red-500" />
            <p>{error}</p>
            <button type="button" onClick={() => load()} className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold hover:bg-slate-50 cursor-pointer">
              Try again
            </button>
          </div>
        ) : !sheets ? (
          <div className="h-full flex items-center justify-center gap-2 text-sm text-slate-500">
            <Loader2 className="w-5 h-5 animate-spin text-emerald-600" /> Opening workbook...
          </div>
        ) : (
          <div className="absolute inset-0 excel-view">
            <Workbook
              key={key}
              ref={ref}
              data={sheets}
              lang="en"
              onChange={() => {
                // The grid reports a change while it lays itself out; only count real edits
                if (Date.now() - loadedAt.current > 1500) setDirty(true);
              }}
            />
          </div>
        )}
      </div>

      <ConfirmDialog
        open={confirmClose === 'close' || confirmClose === 'word'}
        title="Discard unsaved changes?"
        message="You have changes in this workbook that are not saved. Save first to keep them."
        confirmLabel="Discard changes"
        danger
        onCancel={() => setConfirmClose(null)}
        onConfirm={() => {
          const to = confirmClose;
          setConfirmClose(null);
          setDirty(false);
          if (to === 'close') onClose();
          else onSwitchToWord();
        }}
      />
      <ConfirmDialog
        open={confirmClose === 'reset'}
        title="Start again from the template?"
        message="The original template opens in place of the saved copy. Nothing is replaced until you press Save."
        confirmLabel="Open template"
        onCancel={() => setConfirmClose(null)}
        onConfirm={() => {
          setConfirmClose(null);
          load(true);
        }}
      />
    </div>,
    document.body
  );
};

export default ExcelView;

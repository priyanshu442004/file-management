import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Bold,
  Italic,
  Underline,
  Strikethrough,
  AlignLeft,
  AlignCenter,
  AlignRight,
  AlignJustify,
  List,
  ListOrdered,
  Indent,
  Outdent,
  Eraser,
  Highlighter,
  Baseline,
  Link2,
  Table as TableIcon,
  Minus,
  Undo2,
  Redo2,
  FileText,
  FileSpreadsheet,
  Upload,
  Download,
  X,
  Lock,
  Loader2,
  ChevronDown,
} from 'lucide-react';
import { sanitizeHtml, plainToHtml, looksLikeHtml, isBlankHtml } from './RichText';

/**
 * Word-style document editor (blue title bar, Home ribbon, white page on grey), used for
 * sub checklist points. Each field (Sub-Head, Audit Procedure, Procedures Performed...) is an
 * editable region on the page; the ribbon formats whichever region has the cursor.
 */

export const WORD_BLUE = '#2b579a';

export type WordField = {
  key: string;
  label: string;
  /** stored value (HTML or legacy plain text) */
  value: string;
  editable: boolean;
  placeholder?: string;
  /** a one-line plain-text field (e.g. Sub-Head) */
  singleLine?: boolean;
  lockedReason?: string;
  /** larger area: the main body of the page */
  main?: boolean;
};

export const toEditorHtml = (v: string) => (looksLikeHtml(v) ? sanitizeHtml(v) : plainToHtml(v || ''));
/** Editor HTML -> stored value: plain text stays plain, formatted text is kept as safe HTML. */
export const fromEditorHtml = (html: string) => {
  if (isBlankHtml(html)) return '';
  const clean = sanitizeHtml(html);
  return looksLikeHtml(clean) ? clean : (new DOMParser().parseFromString(clean, 'text/html').body.textContent || '').trim();
};

const FONTS = ['Calibri', 'Aptos', 'Arial', 'Cambria', 'Times New Roman', 'Georgia', 'Segoe UI', 'Verdana', 'Courier New'];
const SIZES: { label: string; size: string }[] = [
  { label: '9', size: '1' },
  { label: '10', size: '2' },
  { label: '11', size: '3' },
  { label: '14', size: '4' },
  { label: '18', size: '5' },
  { label: '24', size: '6' },
  { label: '36', size: '7' },
];
const TEXT_COLORS = ['#000000', '#c00000', '#ff0000', '#ffc000', '#00b050', '#0070c0', '#002060', '#7030a0'];
const FILL_COLORS = ['#ffff00', '#00ff00', '#00ffff', '#ff00ff', '#bdd7ee', '#f8cbad', '#d9d9d9', 'transparent'];
const STYLES: { label: string; block: string; cls: string }[] = [
  { label: 'Normal', block: 'P', cls: 'text-[12px]' },
  { label: 'Heading 1', block: 'H1', cls: 'text-[15px] font-bold text-[#1f3864]' },
  { label: 'Heading 2', block: 'H2', cls: 'text-[13px] font-bold text-[#1f3864]' },
  { label: 'Heading 3', block: 'H3', cls: 'text-[12px] font-bold text-[#2f5496]' },
];

const wordsIn = (html: string) => {
  const t = new DOMParser().parseFromString(html || '', 'text/html').body.textContent || '';
  return t.trim() ? t.trim().split(/\s+/).length : 0;
};

/** One editable region on the page. */
const Region: React.FC<{
  field: WordField;
  initialHtml: string;
  onFocusRegion: (el: HTMLDivElement) => void;
  onChange: (html: string) => void;
  registerEl: (el: HTMLDivElement | null) => void;
}> = ({ field, initialHtml, onFocusRegion, onChange, registerEl }) => {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.innerHTML = initialHtml;
    registerEl(ref.current);
    // initial content only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div
      ref={ref}
      role="textbox"
      aria-multiline="true"
      aria-label={field.label}
      contentEditable
      suppressContentEditableWarning
      data-placeholder={field.placeholder || `Type ${field.label.toLowerCase()} here...`}
      onFocus={() => ref.current && onFocusRegion(ref.current)}
      onInput={() => ref.current && onChange(ref.current.innerHTML)}
      onBlur={() => ref.current && onChange(ref.current.innerHTML)}
      onPaste={(e) => {
        const html = e.clipboardData.getData('text/html');
        const text = e.clipboardData.getData('text/plain');
        e.preventDefault();
        document.execCommand('insertHTML', false, html ? sanitizeHtml(html) : plainToHtml(text));
        ref.current && onChange(ref.current.innerHTML);
      }}
      className={`rich-text rich-editor focus:outline-none break-words ${field.main ? 'min-h-[220px]' : 'min-h-[48px]'}`}
    />
  );
};

export type WordEditorHandle = { values: Record<string, string> };

export const WordEditor: React.FC<{
  /** big title (the client) */
  title: string;
  /** smaller line under it (the point) */
  subtitle: string;
  badge?: string;
  fields: WordField[];
  /** current values as editor HTML, keyed by field */
  onChange: (values: Record<string, string>) => void;
  /** right side of the title bar (Save, Modified Since Reviewed...) */
  actions?: React.ReactNode;
  /** bottom bar: assertions, attachments, status */
  statusBar?: React.ReactNode;
  /** shows the Word | Excel switch; called when Excel is picked */
  onSwitchToExcel?: () => void;
  onClose: () => void;
  onImport?: (file: File) => Promise<string>;
  onDownload?: () => void;
  notice?: React.ReactNode;
  busy?: boolean;
  /** third line of the title bar (what this document is) */
  info?: React.ReactNode;
  /** shows "Unsaved changes" in the title bar */
  dirty?: boolean;
}> = ({ title, subtitle, badge, fields, onChange, actions, statusBar, onSwitchToExcel, onClose, onImport, onDownload, notice, busy, info, dirty }) => {
  const initial = useMemo(() => Object.fromEntries(fields.map((f) => [f.key, f.singleLine ? f.value || '' : toEditorHtml(f.value || '')])), []); // eslint-disable-line react-hooks/exhaustive-deps
  const valuesRef = useRef<Record<string, string>>({ ...initial });
  const [words, setWords] = useState(() => Object.values(initial).reduce((n, v) => n + wordsIn(v), 0));
  const activeRef = useRef<HTMLDivElement | null>(null);
  const rangeRef = useRef<Range | null>(null);
  const regionEls = useRef<Record<string, HTMLDivElement | null>>({});
  const fileRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const [tableOpen, setTableOpen] = useState(false);
  const [dlOpen, setDlOpen] = useState(false);
  const [hover, setHover] = useState<[number, number]>([0, 0]);
  const mainKey = (fields.find((f) => f.main && f.editable) || fields.find((f) => f.editable && !f.singleLine))?.key;

  const emit = (key: string, v: string) => {
    valuesRef.current = { ...valuesRef.current, [key]: v };
    setWords(Object.values(valuesRef.current).reduce((n, x) => n + wordsIn(x), 0));
    onChange(valuesRef.current);
  };

  // Track the selection inside the page so ribbon dropdowns (which take focus) format the right text
  useEffect(() => {
    const onSel = () => {
      const sel = window.getSelection();
      if (!sel || !sel.rangeCount) return;
      const node = sel.anchorNode;
      const region = Object.values(regionEls.current).find((el) => el && node && el.contains(node));
      if (region) {
        activeRef.current = region;
        rangeRef.current = sel.getRangeAt(0).cloneRange();
      }
    };
    document.addEventListener('selectionchange', onSel);
    return () => document.removeEventListener('selectionchange', onSel);
  }, []);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const target = () => activeRef.current || (mainKey ? regionEls.current[mainKey] : null) || null;
  const restore = () => {
    const el = target();
    if (!el) return null;
    if (document.activeElement !== el) el.focus();
    const r = rangeRef.current;
    if (r && el.contains(r.startContainer)) {
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(r);
    }
    return el;
  };
  const exec = (cmd: string, value?: string) => {
    const el = restore();
    if (!el) return;
    document.execCommand('styleWithCSS', false, cmd === 'fontSize' || cmd === 'formatBlock' ? 'false' : 'true');
    document.execCommand(cmd, false, value);
    const key = Object.keys(regionEls.current).find((k) => regionEls.current[k] === el);
    if (key) emit(key, el.innerHTML);
  };

  const insertTable = (rows: number, cols: number) => {
    setTableOpen(false);
    const cell = '<td><br></td>';
    const html = `<table><tbody>${Array.from({ length: rows }, () => `<tr>${cell.repeat(cols)}</tr>`).join('')}</tbody></table><p><br></p>`;
    exec('insertHTML', html);
  };

  const doImport = async (file: File) => {
    if (!onImport) return;
    setImporting(true);
    try {
      const html = await onImport(file);
      const key = mainKey;
      const el = key ? regionEls.current[key] : null;
      if (!key || !el) return;
      const merged = isBlankHtml(el.innerHTML) ? html : `${el.innerHTML}${html}`;
      el.innerHTML = merged;
      emit(key, merged);
    } finally {
      setImporting(false);
    }
  };

  const Btn: React.FC<{ title: string; onClick: () => void; children: React.ReactNode; disabled?: boolean }> = ({ title, onClick, children, disabled }) => (
    <button
      type="button"
      title={title}
      aria-label={title}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className="p-1 rounded text-slate-700 hover:bg-[#dbe5f1] disabled:opacity-40 cursor-pointer"
    >
      {children}
    </button>
  );
  const Group: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
    <div className="flex flex-col justify-between px-2 border-r border-slate-200 last:border-r-0">
      <div className="flex flex-col gap-0.5">{children}</div>
      <div className="text-[10px] text-slate-500 text-center mt-0.5 select-none">{label}</div>
    </div>
  );
  const Swatches: React.FC<{ title: string; icon: React.ReactNode; colors: string[]; cmd: string }> = ({ title, icon, colors, cmd }) => (
    <details className="relative">
      <summary title={title} aria-label={title} onMouseDown={(e) => e.preventDefault()} className="list-none p-1 rounded text-slate-700 hover:bg-[#dbe5f1] cursor-pointer">
        {icon}
      </summary>
      <div className="absolute z-30 mt-1 p-1.5 bg-white border border-slate-200 rounded shadow-lg grid grid-cols-4 gap-1 w-28">
        {colors.map((c) => (
          <button
            key={c}
            type="button"
            title={c === 'transparent' ? 'No colour' : c}
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => {
              exec(cmd, c);
              (e.currentTarget.closest('details') as HTMLDetailsElement).open = false;
            }}
            className="w-5 h-5 rounded-sm border border-slate-300 cursor-pointer"
            style={{ background: c === 'transparent' ? 'repeating-linear-gradient(45deg,#fff,#fff 3px,#e2e8f0 3px,#e2e8f0 6px)' : c }}
          />
        ))}
      </div>
    </details>
  );
  const anyEditable = fields.some((f) => f.editable);

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={subtitle} className="fixed inset-0 z-[90] flex flex-col overflow-hidden bg-[#e7e9ee]">
      {/* Title bar: same layout as the statutory Word / Excel view (ExcelView.tsx) */}
      <div className="shrink-0 flex items-center gap-3 px-3 sm:px-4 py-2 text-white" style={{ background: WORD_BLUE }}>
        <FileText className="w-5 h-5 text-blue-100 shrink-0" />
        <div className="min-w-0 flex-1">
          <h3 className="text-[15px] font-bold leading-tight truncate" title={title}>
            {title}
          </h3>
          <h4 className="text-[11px] font-semibold text-white/85 truncate" title={subtitle}>
            {badge && <span className="font-mono mr-1.5">{badge}</span>}
            {subtitle}
          </h4>
          <p className="text-[10px] truncate text-blue-100/80">
            {info ?? 'Word document'}
            {dirty && <span className="ml-2 font-semibold text-amber-300">● Unsaved changes</span>}
          </p>
        </div>
        {onSwitchToExcel && (
          <div className="hidden sm:inline-flex items-center p-0.5 rounded-lg bg-white/10 text-[11px] font-semibold" role="tablist" aria-label="View">
            <button type="button" role="tab" aria-selected className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white text-[#2b579a] shadow-sm cursor-default">
              <FileText className="w-3.5 h-3.5" /> Word view
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={false}
              onClick={onSwitchToExcel}
              title="Turn this into an Excel workbook"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-white/80 hover:text-white cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" /> Excel view
            </button>
          </div>
        )}
        {onImport && (
          <>
            <input
              ref={fileRef}
              type="file"
              accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) doImport(f);
              }}
            />
            <button
              type="button"
              disabled={importing || !anyEditable}
              onClick={() => fileRef.current?.click()}
              title="Import the text of a Word (.docx) file into this document"
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/30 text-xs font-semibold hover:bg-white/10 disabled:opacity-50 cursor-pointer"
            >
              {importing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />} Import
            </button>
          </>
        )}
        {onDownload && (
          <div className="relative">
            <button
              type="button"
              onClick={() => setDlOpen((o) => !o)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/30 text-xs font-semibold hover:bg-white/10 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> Download <ChevronDown className="w-3 h-3" />
            </button>
            {dlOpen && (
              <>
                <div className="fixed inset-0 z-10" onClick={() => setDlOpen(false)} />
                <div className="absolute right-0 mt-1 z-20 w-64 bg-white text-slate-700 rounded-xl border border-slate-200 shadow-xl p-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setDlOpen(false);
                      onDownload();
                    }}
                    className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-blue-50 cursor-pointer"
                  >
                    <div className="font-semibold">Word document (.docx)</div>
                    <div className="text-[10px] text-slate-500">Everything on the page, including unsaved edits</div>
                  </button>
                </div>
              </>
            )}
          </div>
        )}
        {actions}
        <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg text-white/70 hover:text-white hover:bg-white/10 cursor-pointer">
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Home ribbon */}
      <div className="shrink-0 bg-[#f3f3f3] border-b border-slate-300">
        <div className="flex items-center gap-4 px-3 pt-1 text-[11px]">
          <span className="font-semibold text-[#2b579a] border-b-2 border-[#2b579a] pb-0.5">Home</span>
          <span className="text-slate-500">{anyEditable ? 'Click into a section of the page, then format it' : 'Read only'}</span>
        </div>
        <div className={`flex flex-wrap items-stretch gap-y-1 px-1 py-1 ${anyEditable ? '' : 'opacity-50 pointer-events-none'}`}>
          <Group label="Undo">
            <div className="flex items-center gap-0.5">
              <Btn title="Undo (Ctrl+Z)" onClick={() => exec('undo')}>
                <Undo2 className="w-4 h-4" />
              </Btn>
              <Btn title="Redo (Ctrl+Y)" onClick={() => exec('redo')}>
                <Redo2 className="w-4 h-4" />
              </Btn>
            </div>
          </Group>
          <Group label="Font">
            <div className="flex items-center gap-0.5">
              <select
                aria-label="Font"
                defaultValue=""
                onChange={(e) => {
                  if (e.target.value) exec('fontName', e.target.value);
                  e.target.value = '';
                }}
                className="text-[11px] py-0.5 px-1 border border-slate-300 bg-white w-28 cursor-pointer"
              >
                <option value="">Calibri (Body)</option>
                {FONTS.map((f) => (
                  <option key={f} value={f} style={{ fontFamily: f }}>
                    {f}
                  </option>
                ))}
              </select>
              <select
                aria-label="Font size"
                defaultValue=""
                onChange={(e) => {
                  if (e.target.value) exec('fontSize', e.target.value);
                  e.target.value = '';
                }}
                className="text-[11px] py-0.5 px-1 border border-slate-300 bg-white w-12 cursor-pointer"
              >
                <option value="">11</option>
                {SIZES.map((s) => (
                  <option key={s.size} value={s.size}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center gap-0.5">
              <Btn title="Bold (Ctrl+B)" onClick={() => exec('bold')}>
                <Bold className="w-4 h-4" />
              </Btn>
              <Btn title="Italic (Ctrl+I)" onClick={() => exec('italic')}>
                <Italic className="w-4 h-4" />
              </Btn>
              <Btn title="Underline (Ctrl+U)" onClick={() => exec('underline')}>
                <Underline className="w-4 h-4" />
              </Btn>
              <Btn title="Strikethrough" onClick={() => exec('strikeThrough')}>
                <Strikethrough className="w-4 h-4" />
              </Btn>
              <Swatches title="Text highlight colour" icon={<Highlighter className="w-4 h-4 text-amber-500" />} colors={FILL_COLORS} cmd="hiliteColor" />
              <Swatches title="Font colour" icon={<Baseline className="w-4 h-4 text-red-600" />} colors={TEXT_COLORS} cmd="foreColor" />
              <Btn title="Clear formatting" onClick={() => exec('removeFormat')}>
                <Eraser className="w-4 h-4" />
              </Btn>
            </div>
          </Group>
          <Group label="Paragraph">
            <div className="flex items-center gap-0.5">
              <Btn title="Bullets" onClick={() => exec('insertUnorderedList')}>
                <List className="w-4 h-4" />
              </Btn>
              <Btn title="Numbering" onClick={() => exec('insertOrderedList')}>
                <ListOrdered className="w-4 h-4" />
              </Btn>
              <Btn title="Decrease indent" onClick={() => exec('outdent')}>
                <Outdent className="w-4 h-4" />
              </Btn>
              <Btn title="Increase indent" onClick={() => exec('indent')}>
                <Indent className="w-4 h-4" />
              </Btn>
            </div>
            <div className="flex items-center gap-0.5">
              <Btn title="Align left" onClick={() => exec('justifyLeft')}>
                <AlignLeft className="w-4 h-4" />
              </Btn>
              <Btn title="Center" onClick={() => exec('justifyCenter')}>
                <AlignCenter className="w-4 h-4" />
              </Btn>
              <Btn title="Align right" onClick={() => exec('justifyRight')}>
                <AlignRight className="w-4 h-4" />
              </Btn>
              <Btn title="Justify" onClick={() => exec('justifyFull')}>
                <AlignJustify className="w-4 h-4" />
              </Btn>
            </div>
          </Group>
          <Group label="Styles">
            <div className="grid grid-cols-2 gap-0.5">
              {STYLES.map((st) => (
                <button
                  key={st.block}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => exec('formatBlock', st.block)}
                  className={`px-2 py-0.5 border border-slate-200 bg-white hover:border-[#2b579a] text-left cursor-pointer leading-tight ${st.cls}`}
                >
                  {st.label}
                </button>
              ))}
            </div>
          </Group>
          <Group label="Insert">
            <div className="flex items-center gap-0.5 relative">
              <Btn title="Table" onClick={() => setTableOpen((o) => !o)}>
                <TableIcon className="w-4 h-4" />
              </Btn>
              <Btn title="Horizontal line" onClick={() => exec('insertHorizontalRule')}>
                <Minus className="w-4 h-4" />
              </Btn>
              <Btn
                title="Link"
                onClick={() => {
                  const url = window.prompt('Link address (https://...)');
                  if (url && /^(https?:\/\/|mailto:|\/)/i.test(url.trim())) exec('createLink', url.trim());
                }}
              >
                <Link2 className="w-4 h-4" />
              </Btn>
              {tableOpen && (
                <>
                  <div className="fixed inset-0 z-20" onClick={() => setTableOpen(false)} />
                  <div className="absolute left-0 top-7 z-30 p-2 bg-white border border-slate-300 shadow-lg" onMouseLeave={() => setHover([0, 0])}>
                    <div className="text-[10px] text-slate-600 mb-1">{hover[0] ? `${hover[0]} × ${hover[1]} table` : 'Insert table'}</div>
                    <div className="grid grid-cols-8 gap-0.5">
                      {Array.from({ length: 48 }, (_, i) => {
                        const r = Math.floor(i / 8) + 1;
                        const c = (i % 8) + 1;
                        const on = r <= hover[0] && c <= hover[1];
                        return (
                          <button
                            key={i}
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onMouseEnter={() => setHover([r, c])}
                            onClick={() => insertTable(r, c)}
                            className={`w-3.5 h-3.5 border cursor-pointer ${on ? 'bg-[#dbe5f1] border-[#2b579a]' : 'bg-white border-slate-300'}`}
                          />
                        );
                      })}
                    </div>
                  </div>
                </>
              )}
            </div>
          </Group>
        </div>
      </div>

      {notice}

      {/* Page */}
      <div className="flex-1 min-h-0 overflow-auto">
        <div className="word-page mx-auto my-6 w-[calc(100%-24px)] max-w-[1100px] min-h-[calc(100%-48px)] bg-white shadow-md border border-slate-300 px-8 py-7">
          <div className="border-b border-slate-200 pb-3 mb-5">
            <h2 className="text-lg font-bold text-slate-900 break-words">{subtitle}</h2>
            <p className="text-xs text-slate-500">{anyEditable ? 'Word document · click into a section to type and format' : 'Read-only document'}</p>
          </div>
          {fields.map((f) => (
            <section key={f.key} className="mb-6 last:mb-0">
              <h4 className="flex items-center justify-between gap-2 text-[11px] font-bold uppercase tracking-wider text-[#2b579a] border-b border-[#bdd7ee] pb-0.5 mb-2 select-none">
                {f.label}
                {!f.editable && (
                  <span className="inline-flex items-center gap-1 normal-case tracking-normal font-semibold text-slate-400" title={f.lockedReason}>
                    <Lock className="w-3 h-3" /> {f.lockedReason || 'Read only'}
                  </span>
                )}
              </h4>
              <div className="word-field">
                {f.singleLine ? (
                  f.editable ? (
                    <input
                      defaultValue={f.value || ''}
                      placeholder={f.placeholder}
                      maxLength={500}
                      onChange={(e) => emit(f.key, e.target.value)}
                      className="w-full text-[14pt] font-semibold text-[#1f3864] bg-transparent focus:outline-none placeholder:text-slate-300 placeholder:font-normal placeholder:italic"
                    />
                  ) : (
                    <div className="text-[14pt] font-semibold text-[#1f3864]">{f.value || <span className="text-slate-300 italic font-normal">—</span>}</div>
                  )
                ) : f.editable ? (
                  <Region
                    field={f}
                    initialHtml={initial[f.key]}
                    onFocusRegion={(el) => (activeRef.current = el)}
                    onChange={(html) => emit(f.key, html)}
                    registerEl={(el) => (regionEls.current[f.key] = el)}
                  />
                ) : (
                  <div className="rich-text break-words" dangerouslySetInnerHTML={{ __html: initial[f.key] || '<span style="color:#cbd5e1">—</span>' }} />
                )}
              </div>
            </section>
          ))}
        </div>
      </div>

      {/* Status bar: compact dropdowns */}
      <div className="shrink-0 flex flex-wrap items-center gap-2 px-3 py-1.5 text-[11px] text-white" style={{ background: WORD_BLUE }}>
        <span className="text-blue-100/90">
          {words} {words === 1 ? 'word' : 'words'}
        </span>
        {busy && (
          <span className="inline-flex items-center gap-1 text-blue-100">
            <Loader2 className="w-3 h-3 animate-spin" /> Saving...
          </span>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-1.5">{statusBar}</div>
      </div>
    </div>,
    document.body
  );
};

/** A small dropdown for the Word status bar (opens upwards). */
export const BarDropdown: React.FC<{
  label: React.ReactNode;
  title?: string;
  width?: number;
  children: (close: () => void) => React.ReactNode;
}> = ({ label, title, width = 300, children }) => {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const [pos, setPos] = useState<{ left: number; bottom: number } | null>(null);
  useEffect(() => {
    if (!open || !btn.current) return;
    const r = btn.current.getBoundingClientRect();
    setPos({ left: Math.max(8, Math.min(r.right - width, window.innerWidth - width - 8)), bottom: window.innerHeight - r.top + 6 });
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, width]);
  return (
    <>
      <button
        ref={btn}
        type="button"
        title={title}
        onClick={() => setOpen((o) => !o)}
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded border text-[11px] font-semibold cursor-pointer ${
          open ? 'bg-white text-[#2b579a] border-white' : 'border-white/30 hover:bg-white/10'
        }`}
      >
        {label}
      </button>
      {open &&
        pos &&
        createPortal(
          <>
            <div className="fixed inset-0 z-[95]" onClick={() => setOpen(false)} />
            <div
              style={{ left: pos.left, bottom: pos.bottom, width }}
              className="fixed z-[96] max-h-[60vh] overflow-y-auto bg-white text-slate-800 rounded-lg border border-slate-200 shadow-2xl p-2.5 text-xs"
            >
              {children(() => setOpen(false))}
            </div>
          </>,
          document.body
        )}
    </>
  );
};

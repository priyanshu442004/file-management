import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import {
  Bold,
  Italic,
  Underline,
  Strikethrough,
  AlignLeft,
  AlignCenter,
  AlignRight,
  List,
  ListOrdered,
  Indent,
  Outdent,
  Eraser,
  Highlighter,
  Baseline,
  AArrowUp,
  AArrowDown,
  Link2,
  AlignJustify,
  Palette,
  IndianRupee,
  Percent,
} from 'lucide-react';

/**
 * Formatted text for observations and queries. Values are stored as a small, whitelisted
 * subset of HTML; older plain-text values are still shown as text (with clickable links).
 */

const ALLOWED_TAGS = new Set([
  'B', 'STRONG', 'I', 'EM', 'U', 'S', 'STRIKE', 'BR', 'P', 'DIV', 'SPAN', 'UL', 'OL', 'LI', 'A', 'FONT', 'SUB', 'SUP', 'BLOCKQUOTE',
  // Word-style documents: headings, tables, rules
  'H1', 'H2', 'H3', 'H4', 'HR', 'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'TD', 'TH',
]);
const DROP_TAGS = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'LINK', 'META', 'SVG', 'MATH', 'TEMPLATE', 'FORM', 'INPUT', 'BUTTON', 'TEXTAREA', 'SELECT', 'IMG', 'VIDEO', 'AUDIO']);
const FONT_FAMILIES = ['Aptos', 'Calibri', 'Arial', 'Segoe UI', 'Times New Roman', 'Georgia', 'Courier New', 'Verdana'];
const SAFE_COLOR = /^(#[0-9a-f]{3,8}|rgba?\(\s*[\d.\s,%]+\)|[a-z]{3,20})$/i;
const SAFE_STYLE: Record<string, RegExp> = {
  color: SAFE_COLOR,
  'background-color': SAFE_COLOR,
  'font-size': /^(\d{1,2}(\.\d)?(px|pt|em|rem|%)|x-small|small|medium|large|x-large|xx-large|xxx-large)$/i,
  'font-weight': /^(bold|normal|[1-9]00)$/i,
  'font-style': /^(italic|normal)$/i,
  'text-decoration': /^[a-z\s-]{1,40}$/i,
  'text-decoration-line': /^[a-z\s-]{1,40}$/i,
  'text-align': /^(left|right|center|justify)$/i,
  'font-family': /^[\w\s,"'-]{1,80}$/,
  'margin-left': /^\d{1,3}px$/,
  'padding-left': /^\d{1,3}px$/,
};
SAFE_STYLE['border'] = /^[\w\s#.(),%-]{1,60}$/;
SAFE_STYLE['width'] = /^\d{1,4}(px|%)$/;
SAFE_STYLE['vertical-align'] = /^(top|middle|bottom)$/i;
const URL_IN_TEXT = /(https?:\/\/[^\s<>"')\]]+)/g;

export const looksLikeHtml = (v: string) => /<\/?(b|strong|i|em|u|s|br|p|div|span|ul|ol|li|a|font|h[1-4]|hr|table|tr|td|th)\b[^>]*>/i.test(v || '');

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/** Turns a legacy plain-text value into editor HTML. */
export const plainToHtml = (v: string) => escapeHtml(v || '').replace(/\r?\n/g, '<br>');

const cleanStyle = (style: string): string =>
  style
    .split(';')
    .map((d) => d.split(':'))
    .filter((p) => p.length === 2)
    .map(([k, v]) => [k.trim().toLowerCase(), v.trim()])
    .filter(([k, v]) => SAFE_STYLE[k]?.test(v) && !/url\s*\(|expression|javascript:/i.test(v))
    .map(([k, v]) => `${k}: ${v}`)
    .join('; ');

const safeHref = (href: string): string | null => {
  const h = (href || '').trim();
  if (/^(https?:\/\/|mailto:)/i.test(h) || /^\/(?!\/)/.test(h)) return h;
  return null;
};

/** Whitelist sanitizer: unknown tags are unwrapped, dangerous ones dropped, attributes filtered. */
export const sanitizeHtml = (html: string, linkify = false): string => {
  const doc = new DOMParser().parseFromString(`<div>${html || ''}</div>`, 'text/html');
  const root = doc.body.firstElementChild as HTMLElement;

  const walk = (node: Node, insideLink: boolean) => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE) {
        const text = child.textContent || '';
        if (linkify && !insideLink && URL_IN_TEXT.test(text)) {
          URL_IN_TEXT.lastIndex = 0;
          const frag = doc.createDocumentFragment();
          for (const part of text.split(URL_IN_TEXT)) {
            if (/^https?:\/\//.test(part)) {
              const a = doc.createElement('a');
              a.setAttribute('href', part);
              a.textContent = part;
              frag.appendChild(a);
            } else if (part) frag.appendChild(doc.createTextNode(part));
          }
          child.replaceWith(frag);
        }
        URL_IN_TEXT.lastIndex = 0;
        continue;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) {
        child.remove();
        continue;
      }
      const el = child as HTMLElement;
      if (DROP_TAGS.has(el.tagName)) {
        el.remove();
        continue;
      }
      if (!ALLOWED_TAGS.has(el.tagName)) {
        walk(el, insideLink);
        el.replaceWith(...Array.from(el.childNodes));
        continue;
      }
      for (const attr of Array.from(el.attributes)) {
        const name = attr.name.toLowerCase();
        if (name === 'style') {
          const s = cleanStyle(attr.value);
          if (s) el.setAttribute('style', s);
          else el.removeAttribute('style');
        } else if (el.tagName === 'A' && name === 'href') {
          const h = safeHref(attr.value);
          if (h) el.setAttribute('href', h);
          else el.removeAttribute('href');
        } else if (el.tagName === 'FONT' && name === 'color' && SAFE_COLOR.test(attr.value)) {
          /* keep */
        } else if (el.tagName === 'FONT' && name === 'size' && /^[1-7]$/.test(attr.value)) {
          /* keep */
        } else if (el.tagName === 'FONT' && name === 'face' && /^[\w\s,"'-]{1,80}$/.test(attr.value)) {
          /* keep */
        } else if ((el.tagName === 'TD' || el.tagName === 'TH') && (name === 'colspan' || name === 'rowspan') && /^\d{1,2}$/.test(attr.value)) {
          /* keep */
        } else {
          el.removeAttribute(attr.name);
        }
      }
      if (el.tagName === 'A') {
        el.setAttribute('target', '_blank');
        el.setAttribute('rel', 'noopener noreferrer');
      }
      walk(el, insideLink || el.tagName === 'A');
    }
  };
  walk(root, false);
  return root.innerHTML;
};

/** Visible text of a stored value (for titles, subtitles and logs). */
export const htmlToText = (v: string): string =>
  looksLikeHtml(v)
    ? (new DOMParser().parseFromString((v || '').replace(/<br\s*\/?>/gi, ' ').replace(/<\/(p|div|li)>/gi, ' '), 'text/html').body.textContent || '')
        .replace(/\s+/g, ' ')
        .trim()
    : v || '';

/** True when the value has no visible text (e.g. "<br>" left by an emptied editor). */
export const isBlankHtml = (html: string) => !new DOMParser().parseFromString(html || '', 'text/html').body.textContent?.trim();

/** Read-only display of a stored value (formatted HTML or legacy plain text). */
export const RichTextView: React.FC<{ value: string; className?: string }> = ({ value, className }) => {
  const navigate = useNavigate();
  const html = looksLikeHtml(value) ? sanitizeHtml(value, true) : sanitizeHtml(plainToHtml(value), true);
  return (
    <div
      className={`rich-text break-words ${className || ''}`}
      onClick={(e) => {
        const a = (e.target as HTMLElement).closest('a');
        if (!a) return;
        e.stopPropagation();
        try {
          const u = new URL(a.getAttribute('href') || '', window.location.origin);
          if (u.origin === window.location.origin) {
            e.preventDefault();
            navigate(u.pathname + u.search + u.hash);
          }
        } catch {
          /* ignore */
        }
      }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
};

const TEXT_COLORS = ['#0f172a', '#dc2626', '#ea580c', '#ca8a04', '#16a34a', '#2563eb', '#7c3aed', '#db2777'];
const FILL_COLORS = ['#fef08a', '#bbf7d0', '#bfdbfe', '#fecaca', '#fed7aa', '#e9d5ff', '#e2e8f0', 'transparent'];
/** Excel-like cell style presets (Styles group). */
const CELL_STYLES: { name: string; bg?: string; fg?: string; bold?: boolean; italic?: boolean; size?: string }[] = [
  { name: 'Normal' },
  { name: 'Good', bg: '#c6efce', fg: '#006100' },
  { name: 'Bad', bg: '#ffc7ce', fg: '#9c0006' },
  { name: 'Neutral', bg: '#ffeb9c', fg: '#9c5700' },
  { name: 'Note', bg: '#ffffcc', fg: '#334155', italic: true },
  { name: 'Warning', fg: '#dc2626', bold: true },
  { name: 'Heading', fg: '#1f3864', bold: true, size: '4' },
  { name: 'Title', fg: '#0f172a', bold: true, size: '5' },
];
const SIZES: { label: string; size: string }[] = [
  { label: '9', size: '1' },
  { label: '10', size: '2' },
  { label: '11', size: '3' },
  { label: '14', size: '4' },
  { label: '18', size: '5' },
  { label: '24', size: '6' },
];

/** Ribbon group (Excel-style): controls on top, the group name underneath. */
const Group: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="flex flex-col justify-between px-2 first:pl-1 border-r border-slate-200 last:border-r-0 min-w-0">
    <div className="space-y-1">{children}</div>
    <div className="text-[10px] text-slate-500 text-center mt-1 select-none">{label}</div>
  </div>
);
const Row: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="flex items-center gap-0.5">{children}</div>;

/** Formatting toolbar (Excel-style shortcuts) over a content-editable area. */
export const RichTextEditor: React.FC<{
  initialHtml: string;
  placeholder?: string;
  onChange: (html: string) => void;
  onSubmit?: () => void;
  autoFocus?: boolean;
  /** Excel-style ribbon (Font / Alignment / Number / Styles groups) instead of the compact toolbar */
  ribbon?: boolean;
  minHeight?: number;
  /** Fill the parent's height: the text area takes the remaining space and scrolls inside itself */
  fill?: boolean;
  /** Right-click in the text opens the same formatting options as the toolbar, at the cursor */
  contextMenu?: boolean;
}> = ({ initialHtml, placeholder, onChange, onSubmit, autoFocus, ribbon, minHeight, fill, contextMenu }) => {
  const ref = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const sizeRef = useRef(3);
  const rangeRef = useRef<Range | null>(null);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(''), 2500);
    return () => clearTimeout(t);
  }, [notice]);

  // Remember the selection so toolbar dropdowns (which take focus) still format the right text
  const saveRange = () => {
    const sel = window.getSelection();
    if (sel && sel.rangeCount && ref.current?.contains(sel.anchorNode)) rangeRef.current = sel.getRangeAt(0).cloneRange();
  };
  const restoreRange = () => {
    const el = ref.current;
    if (!el) return;
    if (document.activeElement !== el) el.focus();
    const r = rangeRef.current;
    if (r && el.contains(r.startContainer)) {
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(r);
    }
  };

  useEffect(() => {
    if (!ref.current) return;
    ref.current.innerHTML = sanitizeHtml(initialHtml);
    if (autoFocus) {
      ref.current.focus();
      const range = document.createRange();
      range.selectNodeContents(ref.current);
      range.collapse(false);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    }
    // initial content only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Close the right-click menu on outside click, Escape, scroll or resize; keep it on screen
  useLayoutEffect(() => {
    if (!menuAt) return;
    const m = menuRef.current;
    if (m) {
      const r = m.getBoundingClientRect();
      const x = Math.max(8, Math.min(menuAt.x, window.innerWidth - r.width - 8));
      const y = menuAt.y + r.height + 8 > window.innerHeight ? Math.max(8, menuAt.y - r.height) : menuAt.y;
      m.style.left = `${x}px`;
      m.style.top = `${y}px`;
    }
    const close = () => setMenuAt(null);
    const onDown = (e: MouseEvent) => !menuRef.current?.contains(e.target as Node) && close();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
      }
    };
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', close);
    ref.current?.addEventListener('scroll', close);
    const el = ref.current;
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', close);
      el?.removeEventListener('scroll', close);
    };
  }, [menuAt]);

  const emit = () => ref.current && onChange(ref.current.innerHTML);
  const exec = (cmd: string, value?: string) => {
    restoreRange();
    document.execCommand('styleWithCSS', false, cmd === 'fontSize' ? 'false' : 'true');
    document.execCommand(cmd, false, value);
    saveRange();
    emit();
  };

  /** Number group: reformats the selected number in place (Indian digit grouping). */
  const formatNumber = (kind: 'general' | 'comma' | 'currency' | 'percent' | 'more' | 'less') => {
    restoreRange();
    const raw = (window.getSelection()?.toString() || '').trim();
    const n = Number(raw.replace(/[₹,%\s]/g, '').replace(/^Rs\.?/i, ''));
    if (!raw || Number.isNaN(n)) {
      setNotice('Select a number in the text first');
      return;
    }
    const decimals = (raw.replace(/[^\d.]/g, '').split('.')[1] || '').length;
    const isCur = /₹|^Rs/i.test(raw);
    const isPct = raw.includes('%');
    const fmt = (d: number) => n.toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d });
    let out = raw;
    if (kind === 'general') out = String(n);
    else if (kind === 'comma') out = fmt(2);
    else if (kind === 'currency') out = `₹${fmt(2)}`;
    else if (kind === 'percent') out = `${fmt(decimals)}%`;
    else {
      const d = Math.max(0, Math.min(6, decimals + (kind === 'more' ? 1 : -1)));
      out = `${isCur ? '₹' : ''}${fmt(d)}${isPct ? '%' : ''}`;
    }
    exec('insertText', out);
  };

  /** Styles group: Excel-like cell style presets applied to the selection. */
  const applyCellStyle = (name: string) => {
    const st = CELL_STYLES.find((c) => c.name === name);
    if (!st) return;
    exec('removeFormat');
    if (st.bg) exec('hiliteColor', st.bg);
    if (st.fg) exec('foreColor', st.fg);
    if (st.bold) exec('bold');
    if (st.italic) exec('italic');
    if (st.size) {
      sizeRef.current = Number(st.size);
      exec('fontSize', st.size);
    }
  };
  const step = (delta: number) => {
    sizeRef.current = Math.min(7, Math.max(1, sizeRef.current + delta));
    exec('fontSize', String(sizeRef.current));
  };

  const Btn: React.FC<{ title: string; onClick: () => void; children: React.ReactNode }> = ({ title, onClick, children }) => (
    <button
      type="button"
      title={title}
      aria-label={title}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className="p-1.5 rounded-md text-slate-700 hover:bg-white hover:shadow-sm cursor-pointer"
    >
      {children}
    </button>
  );
  const Sep = () => <span className="w-px h-5 bg-slate-300 mx-0.5" />;
  const ColorMenu: React.FC<{ title: string; icon: React.ReactNode; colors: string[]; cmd: string }> = ({ title, icon, colors, cmd }) => (
    <details className="relative">
      <summary
        title={title}
        aria-label={title}
        onMouseDown={(e) => e.preventDefault()}
        className="list-none p-1.5 rounded-md text-slate-700 hover:bg-white hover:shadow-sm cursor-pointer"
      >
        {icon}
      </summary>
      <div className="absolute z-10 mt-1 p-1.5 bg-white border border-slate-200 rounded-lg shadow-lg grid grid-cols-4 gap-1 w-28">
        {colors.map((c) => (
          <button
            key={c}
            type="button"
            title={c === 'transparent' ? 'No fill' : c}
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => {
              exec(cmd, c);
              (e.currentTarget.closest('details') as HTMLDetailsElement).open = false;
            }}
            className="w-5 h-5 rounded border border-slate-300 cursor-pointer"
            style={{ background: c === 'transparent' ? 'repeating-linear-gradient(45deg,#fff,#fff 3px,#e2e8f0 3px,#e2e8f0 6px)' : c }}
          />
        ))}
      </div>
    </details>
  );

  const compactToolbar = (
    <>
        <select
          title="Font"
          aria-label="Font"
          defaultValue=""
          onChange={(e) => {
            if (e.target.value) exec('fontName', e.target.value);
            e.target.value = '';
          }}
          className="text-[11px] py-1 px-1.5 rounded-md border border-slate-300 bg-white w-28 cursor-pointer"
        >
          <option value="">Font</option>
          {FONT_FAMILIES.map((f) => (
            <option key={f} value={f} style={{ fontFamily: f }}>
              {f}
            </option>
          ))}
        </select>
        <select
          title="Font size"
          aria-label="Font size"
          defaultValue=""
          onChange={(e) => {
            if (e.target.value) {
              sizeRef.current = Number(e.target.value);
              exec('fontSize', e.target.value);
            }
            e.target.value = '';
          }}
          className="text-[11px] py-1 px-1.5 rounded-md border border-slate-300 bg-white w-14 cursor-pointer"
        >
          <option value="">Size</option>
          {SIZES.map((s) => (
            <option key={s.size} value={s.size}>
              {s.label}
            </option>
          ))}
        </select>
        <Btn title="Increase font size" onClick={() => step(1)}>
          <AArrowUp className="w-4 h-4" />
        </Btn>
        <Btn title="Decrease font size" onClick={() => step(-1)}>
          <AArrowDown className="w-4 h-4" />
        </Btn>
        <Sep />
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
        <ColorMenu title="Fill colour" icon={<Highlighter className="w-4 h-4" />} colors={FILL_COLORS} cmd="hiliteColor" />
        <ColorMenu title="Font colour" icon={<Baseline className="w-4 h-4" />} colors={TEXT_COLORS} cmd="foreColor" />
        <Sep />
        <Btn title="Align left" onClick={() => exec('justifyLeft')}>
          <AlignLeft className="w-4 h-4" />
        </Btn>
        <Btn title="Center" onClick={() => exec('justifyCenter')}>
          <AlignCenter className="w-4 h-4" />
        </Btn>
        <Btn title="Align right" onClick={() => exec('justifyRight')}>
          <AlignRight className="w-4 h-4" />
        </Btn>
        <Btn title="Decrease indent" onClick={() => exec('outdent')}>
          <Outdent className="w-4 h-4" />
        </Btn>
        <Btn title="Increase indent" onClick={() => exec('indent')}>
          <Indent className="w-4 h-4" />
        </Btn>
        <Sep />
        <Btn title="Bulleted list" onClick={() => exec('insertUnorderedList')}>
          <List className="w-4 h-4" />
        </Btn>
        <Btn title="Numbered list" onClick={() => exec('insertOrderedList')}>
          <ListOrdered className="w-4 h-4" />
        </Btn>
        <Btn
          title="Insert link"
          onClick={() => {
            const url = window.prompt('Link address (https://...)');
            if (url && safeHref(url)) exec('createLink', url);
          }}
        >
          <Link2 className="w-4 h-4" />
        </Btn>
        <Btn title="Clear formatting" onClick={() => exec('removeFormat')}>
          <Eraser className="w-4 h-4" />
        </Btn>
    </>
  );

  const ribbonGroups = (
    <>
      <Group label="Font">
        <Row>
        <select
          title="Font"
          aria-label="Font"
          defaultValue=""
          onMouseDown={saveRange}
          onChange={(e) => {
            if (e.target.value) exec('fontName', e.target.value);
            e.target.value = '';
          }}
          className="text-[11px] py-1 px-1.5 rounded border border-slate-300 bg-white w-32 cursor-pointer"
        >
          <option value="">Aptos (Body)</option>
          {FONT_FAMILIES.map((f) => (
            <option key={f} value={f} style={{ fontFamily: f }}>
              {f}
            </option>
          ))}
        </select>
          <select
            title="Font size"
            aria-label="Font size"
            defaultValue=""
            onMouseDown={saveRange}
            onChange={(e) => {
              if (e.target.value) {
                sizeRef.current = Number(e.target.value);
                exec('fontSize', e.target.value);
              }
              e.target.value = '';
            }}
            className="text-[11px] py-1 px-1 rounded border border-slate-300 bg-white w-14 cursor-pointer"
          >
            <option value="">11</option>
            {SIZES.map((s) => (
              <option key={s.size} value={s.size}>
                {s.label}
              </option>
            ))}
          </select>
          <Btn title="Increase font size" onClick={() => step(1)}>
            <AArrowUp className="w-4 h-4" />
          </Btn>
          <Btn title="Decrease font size" onClick={() => step(-1)}>
            <AArrowDown className="w-4 h-4" />
          </Btn>
        </Row>
        <Row>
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
          <Sep />
          <ColorMenu title="Fill colour" icon={<Highlighter className="w-4 h-4 text-amber-500" />} colors={FILL_COLORS} cmd="hiliteColor" />
          <ColorMenu title="Font colour" icon={<Baseline className="w-4 h-4 text-red-600" />} colors={TEXT_COLORS} cmd="foreColor" />
        </Row>
      </Group>

      <Group label="Alignment">
        <Row>
          <Btn title="Bulleted list" onClick={() => exec('insertUnorderedList')}>
            <List className="w-4 h-4" />
          </Btn>
          <Btn title="Numbered list" onClick={() => exec('insertOrderedList')}>
            <ListOrdered className="w-4 h-4" />
          </Btn>
          <Sep />
          <Btn title="Decrease indent" onClick={() => exec('outdent')}>
            <Outdent className="w-4 h-4" />
          </Btn>
          <Btn title="Increase indent" onClick={() => exec('indent')}>
            <Indent className="w-4 h-4" />
          </Btn>
        </Row>
        <Row>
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
        </Row>
      </Group>

      <Group label="Number">
        <Row>
          <select
            title="Number format (select a number in the text first)"
            aria-label="Number format"
            defaultValue=""
            onMouseDown={saveRange}
            onChange={(e) => {
              const v = e.target.value as any;
              e.target.value = '';
              if (v) formatNumber(v);
            }}
            className="text-[11px] py-1 px-1.5 rounded border border-slate-300 bg-white w-32 cursor-pointer"
          >
            <option value="">General</option>
            <option value="general">Plain number</option>
            <option value="comma">Number (1,23,456.00)</option>
            <option value="currency">Currency (₹)</option>
            <option value="percent">Percentage (%)</option>
          </select>
        </Row>
        <Row>
          <Btn title="Currency (₹)" onClick={() => formatNumber('currency')}>
            <IndianRupee className="w-4 h-4" />
          </Btn>
          <Btn title="Percent style" onClick={() => formatNumber('percent')}>
            <Percent className="w-4 h-4" />
          </Btn>
          <Btn title="Comma style" onClick={() => formatNumber('comma')}>
            <span className="text-sm font-bold leading-4 px-0.5">,</span>
          </Btn>
          <Btn title="Increase decimal" onClick={() => formatNumber('more')}>
            <span className="text-[10px] font-semibold leading-4">.0→.00</span>
          </Btn>
          <Btn title="Decrease decimal" onClick={() => formatNumber('less')}>
            <span className="text-[10px] font-semibold leading-4">.00→.0</span>
          </Btn>
        </Row>
      </Group>

      <Group label="Styles">
        <Row>
          <details className="relative">
            <summary
              title="Cell styles"
              onMouseDown={(e) => {
                e.preventDefault();
                saveRange();
              }}
              className="list-none inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 bg-white text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <Palette className="w-3.5 h-3.5 text-indigo-600" /> Cell Styles
            </summary>
            <div className="absolute right-0 z-20 mt-1 p-2 bg-white border border-slate-200 rounded-lg shadow-lg grid grid-cols-2 gap-1.5 w-56">
              {CELL_STYLES.map((c) => (
                <button
                  key={c.name}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => {
                    applyCellStyle(c.name);
                    (e.currentTarget.closest('details') as HTMLDetailsElement).open = false;
                  }}
                  className="px-2 py-1.5 rounded border border-slate-200 text-[11px] text-left cursor-pointer hover:ring-2 hover:ring-blue-300"
                  style={{ background: c.bg || '#fff', color: c.fg || '#0f172a', fontWeight: c.bold ? 700 : 400, fontStyle: c.italic ? 'italic' : 'normal' }}
                >
                  {c.name}
                </button>
              ))}
            </div>
          </details>
        </Row>
        <Row>
          <Btn
            title="Insert link"
            onClick={() => {
              saveRange();
              const url = window.prompt('Link address (https://...)');
              if (url && safeHref(url)) exec('createLink', url);
            }}
          >
            <Link2 className="w-4 h-4" />
          </Btn>
          <Btn title="Clear formatting" onClick={() => exec('removeFormat')}>
            <Eraser className="w-4 h-4" />
          </Btn>
        </Row>
      </Group>
      {notice && <div className="w-full text-[10px] font-semibold text-amber-700 px-1">{notice}</div>}
    </>
  );
  const ribbonToolbar = (
    <div className="flex flex-wrap items-stretch gap-y-2 px-1.5 pt-1.5 pb-1 border-b border-slate-200 bg-gradient-to-b from-white to-slate-50 rounded-t-xl">{ribbonGroups}</div>
  );

  return (
    <div
      className={`rounded-xl border border-slate-300 focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-500/30 bg-white ${
        fill ? 'h-full min-h-0 flex flex-col' : ''
      }`}
    >
      {ribbon ? (
        ribbonToolbar
      ) : (
        <div className="flex flex-wrap items-center gap-0.5 px-1.5 py-1 border-b border-slate-200 bg-slate-50 rounded-t-xl">{compactToolbar}</div>
      )}
      <div
        ref={ref}
        role="textbox"
        aria-multiline="true"
        contentEditable
        suppressContentEditableWarning
        data-placeholder={placeholder}
        onInput={() => {
          saveRange();
          emit();
        }}
        onKeyUp={saveRange}
        onMouseUp={saveRange}
        onBlur={() => {
          saveRange();
          emit();
        }}
        onContextMenu={
          contextMenu
            ? (e) => {
                e.preventDefault();
                saveRange();
                setMenuAt({ x: e.clientX, y: e.clientY });
              }
            : undefined
        }
        onPaste={(e) => {
          // Keep pasted formatting, but only the safe subset
          const html = e.clipboardData.getData('text/html');
          const text = e.clipboardData.getData('text/plain');
          e.preventDefault();
          document.execCommand('insertHTML', false, html ? sanitizeHtml(html) : plainToHtml(text));
          emit();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            emit();
            onSubmit?.();
          }
        }}
        style={minHeight ? { minHeight } : undefined}
        className={`rich-text rich-editor overflow-y-auto p-3 text-sm leading-relaxed focus:outline-none ${
          fill ? 'flex-1 min-h-[120px]' : 'min-h-[160px] max-h-[60vh]'
        }`}
      />
      {menuAt &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            aria-label="Formatting"
            style={{ left: menuAt.x, top: menuAt.y }}
            onContextMenu={(e) => e.preventDefault()}
            className="fixed z-[120] max-w-[calc(100vw-16px)] flex flex-wrap items-stretch gap-y-2 px-1.5 pt-1.5 pb-1 bg-gradient-to-b from-white to-slate-50 border border-slate-200 rounded-xl shadow-2xl"
          >
            {ribbon ? ribbonGroups : <div className="flex flex-wrap items-center gap-0.5">{compactToolbar}</div>}
          </div>,
          document.body
        )}
    </div>
  );
};

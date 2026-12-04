import React, { useEffect, useRef } from 'react';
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
} from 'lucide-react';

/**
 * Formatted text for observations and queries. Values are stored as a small, whitelisted
 * subset of HTML; older plain-text values are still shown as text (with clickable links).
 */

const ALLOWED_TAGS = new Set(['B', 'STRONG', 'I', 'EM', 'U', 'S', 'STRIKE', 'BR', 'P', 'DIV', 'SPAN', 'UL', 'OL', 'LI', 'A', 'FONT', 'SUB', 'SUP', 'BLOCKQUOTE']);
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
const URL_IN_TEXT = /(https?:\/\/[^\s<>"')\]]+)/g;

export const looksLikeHtml = (v: string) => /<\/?(b|strong|i|em|u|s|br|p|div|span|ul|ol|li|a|font)\b[^>]*>/i.test(v || '');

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
const SIZES: { label: string; size: string }[] = [
  { label: '9', size: '1' },
  { label: '10', size: '2' },
  { label: '11', size: '3' },
  { label: '14', size: '4' },
  { label: '18', size: '5' },
  { label: '24', size: '6' },
];

/** Formatting toolbar (Excel-style shortcuts) over a content-editable area. */
export const RichTextEditor: React.FC<{
  initialHtml: string;
  placeholder?: string;
  onChange: (html: string) => void;
  onSubmit?: () => void;
  autoFocus?: boolean;
}> = ({ initialHtml, placeholder, onChange, onSubmit, autoFocus }) => {
  const ref = useRef<HTMLDivElement>(null);
  const sizeRef = useRef(3);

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

  const emit = () => ref.current && onChange(ref.current.innerHTML);
  const exec = (cmd: string, value?: string) => {
    ref.current?.focus();
    document.execCommand('styleWithCSS', false, cmd === 'fontSize' ? 'false' : 'true');
    document.execCommand(cmd, false, value);
    emit();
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

  return (
    <div className="rounded-xl border border-slate-300 focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-500/30 bg-white">
      <div className="flex flex-wrap items-center gap-0.5 px-1.5 py-1 border-b border-slate-200 bg-slate-50 rounded-t-xl">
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
      </div>
      <div
        ref={ref}
        role="textbox"
        aria-multiline="true"
        contentEditable
        suppressContentEditableWarning
        data-placeholder={placeholder}
        onInput={emit}
        onBlur={emit}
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
        className="rich-text rich-editor min-h-[160px] max-h-[50vh] overflow-y-auto p-3 text-sm leading-relaxed focus:outline-none"
      />
    </div>
  );
};

/**
 * Word (.docx) import and export for the document editor.
 * Both libraries are loaded on demand so they don't weigh on the first page load.
 */
import { sanitizeHtml } from '../components/RichText';

export const saveBlob = (blob: Blob, name: string) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
};

export const safeFileName = (s: string) =>
  (s || 'document').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'document';

/** .docx -> safe editor HTML (headings, lists, tables, bold / italic / underline, links). */
export const importDocx = async (file: File): Promise<string> => {
  // @ts-ignore: the browser bundle has no type declarations
  const mod: any = await import('mammoth/mammoth.browser.js');
  const mammoth = mod.default || mod;
  const res = await mammoth.convertToHtml(
    { arrayBuffer: await file.arrayBuffer() },
    {
      styleMap: ["u => u", "strike => s"],
      // Pictures cannot be kept in the text (attach the file instead)
      convertImage: mammoth.images.imgElement(() => Promise.resolve({ src: '' })),
    }
  );
  return sanitizeHtml(res.value || '');
};

type Section = { heading?: string; html: string };

const SIZE_PT: Record<string, number> = { '1': 9, '2': 10, '3': 11, '4': 14, '5': 18, '6': 24, '7': 36 };
const hex = (c?: string | null): string | undefined => {
  if (!c) return undefined;
  const v = c.trim();
  if (/^#[0-9a-f]{6}$/i.test(v)) return v.slice(1);
  if (/^#[0-9a-f]{3}$/i.test(v)) return v.slice(1).split('').map((x) => x + x).join('');
  const m = v.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
  if (m) return [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('');
  return undefined;
};
const ptOf = (fs?: string | null): number | undefined => {
  if (!fs) return undefined;
  const m = fs.match(/^([\d.]+)(px|pt)$/);
  if (!m) return undefined;
  return m[2] === 'pt' ? Number(m[1]) : Math.round(Number(m[1]) * 0.75);
};

/**
 * Builds a .docx from editor HTML. Covers what the editor produces: paragraphs, headings, bold,
 * italic, underline, strike, colours, highlight, font size and family, alignment, lists, links,
 * tables and horizontal rules.
 */
export const exportDocx = async (opts: { title: string; subtitle?: string; sections: Section[]; fileName: string }) => {
  const d: any = await import('docx');
  const { Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType, Table, TableRow, TableCell, WidthType, ExternalHyperlink, BorderStyle, ShadingType } = d;

  type Fmt = { bold?: boolean; italics?: boolean; underline?: boolean; strike?: boolean; color?: string; shade?: string; size?: number; font?: string };
  const alignOf = (el: HTMLElement): any => {
    const a = (el.style?.textAlign || el.getAttribute('align') || '').toLowerCase();
    return a === 'center' ? AlignmentType.CENTER : a === 'right' ? AlignmentType.RIGHT : a === 'justify' ? AlignmentType.JUSTIFIED : undefined;
  };

  const runsOf = (node: Node, fmt: Fmt): any[] => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = (node.textContent || '').replace(/\s+/g, ' ');
      if (!text) return [];
      return [
        new TextRun({
          text,
          bold: fmt.bold,
          italics: fmt.italics,
          underline: fmt.underline ? {} : undefined,
          strike: fmt.strike,
          color: fmt.color,
          size: fmt.size ? fmt.size * 2 : undefined,
          font: fmt.font,
          shading: fmt.shade ? { type: ShadingType.CLEAR, color: 'auto', fill: fmt.shade } : undefined,
        }),
      ];
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return [];
    const el = node as HTMLElement;
    const tag = el.tagName;
    if (tag === 'BR') return [new TextRun({ text: '', break: 1 })];
    const f: Fmt = { ...fmt };
    if (tag === 'B' || tag === 'STRONG' || /^(bold|[6-9]00)$/.test(el.style?.fontWeight || '')) f.bold = true;
    if (tag === 'I' || tag === 'EM' || el.style?.fontStyle === 'italic') f.italics = true;
    if (tag === 'U' || /underline/.test(el.style?.textDecoration || el.style?.textDecorationLine || '')) f.underline = true;
    if (tag === 'S' || tag === 'STRIKE' || /line-through/.test(el.style?.textDecoration || el.style?.textDecorationLine || '')) f.strike = true;
    const color = hex(el.style?.color || el.getAttribute('color'));
    if (color) f.color = color;
    const bg = hex(el.style?.backgroundColor);
    if (bg && bg !== 'ffffff') f.shade = bg;
    const size = ptOf(el.style?.fontSize) || (tag === 'FONT' && el.getAttribute('size') ? SIZE_PT[el.getAttribute('size')!] : undefined);
    if (size) f.size = size;
    const face = (el.style?.fontFamily || el.getAttribute('face') || '').split(',')[0].replace(/["']/g, '').trim();
    if (face) f.font = face;
    const kids = Array.from(el.childNodes).flatMap((c) => runsOf(c, f));
    if (tag === 'A') {
      const href = el.getAttribute('href') || '';
      if (/^https?:\/\//i.test(href)) {
        return [new ExternalHyperlink({ link: href, children: kids.length ? kids : [new TextRun({ text: href, style: 'Hyperlink' })] })];
      }
    }
    return kids;
  };

  const BLOCK = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'UL', 'OL', 'LI', 'TABLE', 'BLOCKQUOTE', 'HR']);
  const HEAD: Record<string, any> = { H1: HeadingLevel.HEADING_1, H2: HeadingLevel.HEADING_2, H3: HeadingLevel.HEADING_3, H4: HeadingLevel.HEADING_4 };

  /** Block-level children -> docx paragraphs / tables. Inline runs between blocks form a paragraph. */
  const blocksOf = (parent: Node, ctx: { list?: { ordered: boolean; level: number; n: { v: number } } } = {}): any[] => {
    const out: any[] = [];
    let inline: Node[] = [];
    const flush = (el?: HTMLElement) => {
      const runs = inline.flatMap((n) => runsOf(n, {}));
      inline = [];
      if (runs.length) out.push(new Paragraph({ children: runs, alignment: el ? alignOf(el) : undefined, spacing: { after: 120 } }));
    };
    for (const child of Array.from(parent.childNodes)) {
      const el = child as HTMLElement;
      if (child.nodeType !== Node.ELEMENT_NODE || !BLOCK.has(el.tagName)) {
        inline.push(child);
        continue;
      }
      flush(parent as HTMLElement);
      const tag = el.tagName;
      if (HEAD[tag]) {
        out.push(new Paragraph({ heading: HEAD[tag], children: runsOf(el, {}), alignment: alignOf(el) }));
      } else if (tag === 'HR') {
        out.push(new Paragraph({ border: { bottom: { color: '999999', space: 1, style: BorderStyle.SINGLE, size: 6 } }, children: [] }));
      } else if (tag === 'UL' || tag === 'OL') {
        const level = ctx.list ? ctx.list.level + 1 : 0;
        const list = { ordered: tag === 'OL', level, n: { v: 0 } };
        for (const li of Array.from(el.children)) {
          if (li.tagName !== 'LI') continue;
          list.n.v += 1;
          const nested = Array.from(li.childNodes).filter((n) => n.nodeType === Node.ELEMENT_NODE && ['UL', 'OL'].includes((n as HTMLElement).tagName));
          const own = Array.from(li.childNodes).filter((n) => !nested.includes(n));
          const runs = own.flatMap((n) => runsOf(n, {}));
          out.push(
            list.ordered
              ? new Paragraph({ children: [new TextRun({ text: `${list.n.v}. ` }), ...runs], indent: { left: 360 * (level + 1), hanging: 260 } })
              : new Paragraph({ children: runs, bullet: { level } })
          );
          for (const n of nested) out.push(...blocksOf({ childNodes: [n] } as any, { list }));
        }
      } else if (tag === 'TABLE') {
        const rows = Array.from(el.querySelectorAll(':scope > tr, :scope > thead > tr, :scope > tbody > tr, :scope > tfoot > tr'));
        if (rows.length) {
          out.push(
            new Table({
              width: { size: 100, type: WidthType.PERCENTAGE },
              rows: rows.map(
                (tr) =>
                  new TableRow({
                    children: Array.from(tr.children)
                      .filter((c) => c.tagName === 'TD' || c.tagName === 'TH')
                      .map((c) => {
                        const cell = c as HTMLTableCellElement;
                        const fill = hex(cell.style?.backgroundColor);
                        const paras = blocksOf(cell);
                        return new TableCell({
                          columnSpan: cell.colSpan > 1 ? cell.colSpan : undefined,
                          rowSpan: cell.rowSpan > 1 ? cell.rowSpan : undefined,
                          shading: fill ? { type: ShadingType.CLEAR, color: 'auto', fill } : undefined,
                          children: paras.length ? paras : [new Paragraph({ children: [] })],
                        });
                      }),
                  })
              ),
            })
          );
          out.push(new Paragraph({ children: [] }));
        }
      } else {
        // P, DIV, BLOCKQUOTE, stray LI: may hold further blocks
        const hasBlocks = Array.from(el.childNodes).some((n) => n.nodeType === Node.ELEMENT_NODE && BLOCK.has((n as HTMLElement).tagName));
        if (hasBlocks) out.push(...blocksOf(el, ctx));
        else {
          const runs = runsOf(el, {});
          out.push(
            new Paragraph({
              children: runs,
              alignment: alignOf(el),
              indent: tag === 'BLOCKQUOTE' ? { left: 720 } : undefined,
              spacing: { after: 120 },
            })
          );
        }
      }
    }
    flush(parent as HTMLElement);
    return out;
  };

  const htmlBlocks = (html: string) => {
    const doc = new DOMParser().parseFromString(`<div>${sanitizeHtml(html || '')}</div>`, 'text/html');
    return blocksOf(doc.body.firstElementChild!);
  };

  const children: any[] = [new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun({ text: opts.title })] })];
  if (opts.subtitle) children.push(new Paragraph({ children: [new TextRun({ text: opts.subtitle, color: '475569', size: 24 })], spacing: { after: 240 } }));
  for (const s of opts.sections) {
    if (s.heading) children.push(new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun({ text: s.heading })] }));
    const blocks = htmlBlocks(s.html);
    children.push(...(blocks.length ? blocks : [new Paragraph({ children: [new TextRun({ text: '—', color: '94A3B8' })] })]));
  }

  const docx = new Document({
    creator: 'AuditFlow',
    title: opts.title,
    styles: { default: { document: { run: { font: 'Calibri', size: 22 } } } },
    sections: [{ properties: {}, children }],
  });
  saveBlob(await Packer.toBlob(docx), `${safeFileName(opts.fileName)}.docx`);
};

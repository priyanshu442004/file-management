/**
 * One-time data change (Agasax pointers, 11 Dec 2026, point 8): staff typed the sub-head, the audit
 * procedure and the procedures performed into one "Audit Procedure" box. This splits such text into
 * the new Sub-Head, Audit Procedure and Procedures Performed fields. The original text is kept in
 * legacy_description (points that already have it are skipped), so the change can be undone with
 *   UPDATE sub_checklist_items SET description = legacy_description, sub_head = NULL,
 *          procedure_performed = NULL, legacy_description = NULL WHERE legacy_description IS NOT NULL;
 *
 *   npx tsx scripts/split-procedure-text.ts          # dry run: prints what would change
 *   npx tsx scripts/split-procedure-text.ts --apply  # writes the changes
 */
import { prisma } from '../src/lib/prisma';

const VOID = new Set(['br', 'hr', 'img', 'wbr']);
type Tok = { t: 'open' | 'close' | 'void' | 'text'; name?: string; raw: string };

const tokenize = (html: string): Tok[] => {
  const out: Tok[] = [];
  const re = /<\/?([a-zA-Z][a-zA-Z0-9]*)\b[^>]*?\/?>|[^<]+|</g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const raw = m[0];
    if (m[1]) {
      const name = m[1].toLowerCase();
      if (raw.startsWith('</')) out.push({ t: 'close', name, raw });
      else if (VOID.has(name) || raw.endsWith('/>')) out.push({ t: 'void', name, raw });
      else out.push({ t: 'open', name, raw });
    } else out.push({ t: 'text', raw });
  }
  return out;
};

/** Closes unclosed tags and drops stray closing tags. */
const balance = (toks: Tok[]): string => {
  const stack: string[] = [];
  let out = '';
  for (const k of toks) {
    if (k.t === 'open') {
      stack.push(k.name!);
      out += k.raw;
    } else if (k.t === 'close') {
      const i = stack.lastIndexOf(k.name!);
      if (i === -1) continue;
      while (stack.length > i) out += `</${stack.pop()}>`;
    } else out += k.raw;
  }
  while (stack.length) out += `</${stack.pop()}>`;
  return out;
};

const decode = (s: string) =>
  s.replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;/gi, "'");
const textOf = (html: string) => decode(html.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(div|p|li)>/gi, '\n').replace(/<[^>]*>/g, ''));
const plain = (html: string) => textOf(html).replace(/\s+/g, ' ').trim();

/** Removes empty blocks and blank lines at both ends. */
const trimHtml = (html: string): string => {
  let h = html.replace(/\r/g, '').replace(/\n{2,}/g, '\n').trim();
  const emptyBlock = /^(\s|&nbsp;|<br\s*\/?>|<(div|p|span|b|strong)[^>]*>(\s|&nbsp;|<br\s*\/?>)*<\/\2>)+/i;
  const emptyBlockEnd = /(\s|&nbsp;|<br\s*\/?>|<(div|p|span|b|strong)[^>]*>(\s|&nbsp;|<br\s*\/?>)*<\/\2>)+$/i;
  let prev = '';
  while (prev !== h) {
    prev = h;
    h = h.replace(emptyBlock, '').replace(emptyBlockEnd, '').trim();
  }
  return h;
};

// Label lines like "Procedures Performed :", "PROCEDURE PERFORMED", "Procedure Preformed:"
// A label either starts its line or ends with a colon, so "no additional procedures performed, as..." stays text
const PERF_WORD = String.raw`procedures?\s*(?:performed|preformed|perofrmed|perfomed)`;
const PERFORMED = new RegExp(String.raw`^\s*${PERF_WORD}\s*:?|${PERF_WORD}\s*:`, 'i');
const AUDIT = /^\s*audit\s*procedures?\s*:?|audit\s*procedures?\s*:/i;

/**
 * Position in the token list where a label starts, as [token index, char offset inside that text token].
 * Labels are matched in text tokens (a label is never split by a tag in the data).
 */
const findLabel = (toks: Tok[], re: RegExp, from = 0): { i: number; at: number; len: number } | null => {
  for (let i = from; i < toks.length; i++) {
    if (toks[i].t !== 'text') continue;
    const m = re.exec(decode(toks[i].raw));
    if (m) {
      // map the match back onto the raw (entity-encoded) text
      const raw = toks[i].raw;
      const pre = decode(raw).slice(0, m.index);
      let rawAt = 0;
      while (decode(raw.slice(0, rawAt)).length < pre.length && rawAt < raw.length) rawAt++;
      let rawEnd = rawAt;
      while (decode(raw.slice(rawAt, rawEnd)).length < m[0].length && rawEnd < raw.length) rawEnd++;
      return { i, at: rawAt, len: rawEnd - rawAt };
    }
  }
  return null;
};

/** Splits the tokens around a label: [before, after] with the label text removed. */
const cut = (toks: Tok[], hit: { i: number; at: number; len: number }): [Tok[], Tok[]] => {
  const t = toks[hit.i].raw;
  const before = [...toks.slice(0, hit.i), { t: 'text', raw: t.slice(0, hit.at) } as Tok];
  // Re-open the tags that were open at the cut so the second part keeps its formatting
  const stack: Tok[] = [];
  for (const k of toks.slice(0, hit.i)) {
    if (k.t === 'open') stack.push(k);
    else if (k.t === 'close') {
      const j = stack.map((s) => s.name).lastIndexOf(k.name!);
      if (j >= 0) stack.splice(j);
    }
  }
  const rest = t.slice(hit.at + hit.len).replace(/^(\s|&nbsp;|:)+/, '');
  const after = [...stack.filter((s) => !['div', 'p'].includes(s.name!)), { t: 'text', raw: rest } as Tok, ...toks.slice(hit.i + 1)];
  return [before, after];
};

export const splitDescription = (desc: string) => {
  const toks = tokenize(desc);
  const perfHit = findLabel(toks, PERFORMED);
  const auditHit = findLabel(toks, AUDIT);
  if (!perfHit && !auditHit) return null;

  let head = '';
  let procToks: Tok[] = toks;
  let performed = '';
  if (perfHit && (!auditHit || auditHit.i > perfHit.i || (auditHit.i === perfHit.i && auditHit.at >= perfHit.at))) {
    const [b, a] = cut(toks, perfHit);
    procToks = b;
    performed = trimHtml(balance(a));
  } else if (perfHit) {
    const [b, a] = cut(toks, perfHit);
    procToks = b;
    performed = trimHtml(balance(a));
  }
  const auditInProc = findLabel(procToks, AUDIT);
  if (auditInProc) {
    const [h, p] = cut(procToks, auditInProc);
    const headHtml = trimHtml(balance(h));
    const headText = plain(headHtml);
    // Only a short title becomes the Sub-Head; anything longer stays part of the procedure
    if (headText.length <= 150 && !/\n\s*\S/.test(textOf(headHtml).trim())) {
      head = headText;
      procToks = p;
    } else if (!headText) {
      procToks = p;
    }
  }
  let procedure = trimHtml(balance(procToks));
  if (!head) {
    // A bold first line followed by more text is the Sub-Head ("<b>Interest on borrowing</b><div>...")
    const m = procedure.match(/^<(b|strong)>([\s\S]*?)<\/\1>|^<span style="font-weight:\s*bold;?">([\s\S]*?)<\/span>/i);
    if (m) {
      const t = plain(m[2] ?? m[3] ?? '');
      const rest = trimHtml(procedure.slice(m[0].length));
      if (t && t.length <= 150 && plain(rest)) {
        head = t;
        procedure = rest;
      }
    }
  }
  if (!plain(procedure)) return null; // nothing would be left as the audit procedure
  if (!head && !performed) return null;
  return { sub_head: head || null, description: procedure, procedure_performed: performed || null };
};

(async () => {
  const apply = process.argv.includes('--apply');
  // The dry run reads only the old columns, so it works before the new ones exist
  const rows: { sub_id: number; working_id: number; description: string; sub_head?: string | null }[] = apply
    ? await prisma.subChecklistItem.findMany({
        where: { item_kind: 'point', legacy_description: null, procedure_performed: null },
        select: { sub_id: true, working_id: true, description: true, sub_head: true },
      })
    : await prisma.$queryRawUnsafe(`SELECT sub_id, working_id, description FROM sub_checklist_items WHERE item_kind = 'point' ORDER BY sub_id`);
  let n = 0;
  for (const r of rows) {
    if (r.sub_head) continue;
    const s = splitDescription(r.description);
    if (!s) continue;
    n++;
    console.log(`\n#${r.sub_id} (checklist ${r.working_id})`);
    console.log('  SUB-HEAD :', s.sub_head);
    console.log('  PROCEDURE:', plain(s.description).slice(0, 200));
    console.log('  PERFORMED:', s.procedure_performed ? plain(s.procedure_performed).slice(0, 200) : null);
    if (apply) {
      await prisma.subChecklistItem.update({
        where: { sub_id: r.sub_id },
        data: { ...s, legacy_description: r.description },
      });
    }
  }
  console.log(`\n${n} of ${rows.length} points ${apply ? 'split' : 'would be split (dry run)'}.`);
  await prisma.$disconnect();
})();

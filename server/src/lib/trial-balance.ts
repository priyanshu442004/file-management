/**
 * Trial balance -> checklist matching (client feedback, 16 Dec 2026).
 *
 * Every TB line carries a "Group" (Inventories, Trade receivables, PPE, ...). A group is linked to
 * the checklist row of the same area ("Inventory", "Trade Receivables", "Fixed Assets"), and its
 * lines are shown on that row's lead schedule ("C10.01 LS- Inventory", "Lead Schedule - ...").
 *
 * Matching is by words, after common accounting names are mapped to the checklist's wording, so
 * "Inventories" finds "Inventory", "Employee benefits expense" finds "Payroll" and a group called
 * "XYZ ABC" finds a checklist called "ABC". The team confirms or changes every link before import.
 */

const STOP = new Set(['and', 'of', 'the', 'to', 'for', 'from', 'on', 'in', 'by', 'than', 'other', 'financial', 'net', 'total', 'a', 'an', 'with', 'as', 'at', 'its']);
/** Words that decide the area on their own (a tax asset is tested under taxation, not other assets). */
const WEIGHT: Record<string, number> = { taxation: 3 };
const QUALIFIERS = new Set(['current', 'noncurrent']);

/** Accounting names -> the words the checklist rows use. Longest phrases first. */
const SYNONYMS: [RegExp, string][] = [
  [/\bbank balances?\b.*\bcash\b.*|\bcash (and|&) cash equivalents?\b|\bcash (and|&) bank\b|\bbank balances?\b/g, ' cash bank '],
  [/\bproperty,? plant (and|&) equipments?\b|\bppe\b|\bright[- ]of[- ]use( assets?)?\b|\brou\b|\bintangible assets?\b|\bia\b|\bcapital work[- ]in[- ]progress\b|\bcwip\b/g, ' fixed asset '],
  [/\bdepreciation( (and|&) amorti[sz]ation)?\b|\bamorti[sz]ation\b/g, ' fixed asset '],
  [/\bemployee benefits?\b|\bsalar(y|ies)( (and|&) wages)?\b|\bstaff costs?\b/g, ' payroll '],
  [/\bcost of (materials?|raw materials?) consumed\b|\bcogs\b|\bcost of goods sold\b|\bpurchases? of stock[- ]in[- ]trade\b|\bchanges? in inventor(y|ies)\b/g, ' purchase '],
  [/\bother equity\b|\breserves? (and|&) surplus\b|\boci\b|\bother comprehensive income\b|\bretained earnings\b/g, ' reserve surplus '],
  [/\bequity share capital\b|\bshare capital\b/g, ' share capital '],
  [/\brevenue from operations\b|\bsales\b|\bturnover\b/g, ' revenue '],
  [/\bfinance costs?\b|\binterest expenses?\b/g, ' finance cost '],
  [/\bdeferred tax\b|\bcurrent tax\b|\bincome tax\b|\btax(es)?\b/g, ' taxation '],
  [/\blease liabilit(y|ies)\b/g, ' lease liability '],
  [/\bexp\b/g, ' expense '],
];

const singular = (w: string) =>
  w.length > 4 && w.endsWith('ies') ? `${w.slice(0, -3)}y` : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w;

/** Lower-case words of a name, with qualifiers (current / non-current) kept apart. */
export const nameWords = (raw: string): { words: string[]; qualifiers: string[] } => {
  let s = ` ${String(raw || '').toLowerCase()} `
    .replace(/&/g, ' and ')
    .replace(/\bnon[\s-]*current\b|\blong[\s-]*term\b|\blt\b|\bncl?\b/g, ' noncurrent ')
    .replace(/\bshort[\s-]*term\b|\bst\b/g, ' current ')
    .replace(/\bl\s*(&|and)?\s*a\b/g, ' loan advance ')
    .replace(/[()[\]{}.,/\\:;'"`]+/g, ' ');
  for (const [re, to] of SYNONYMS) s = s.replace(re, to);
  const all = s
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map(singular);
  return {
    words: Array.from(new Set(all.filter((w) => !STOP.has(w) && !QUALIFIERS.has(w)))),
    qualifiers: Array.from(new Set(all.filter((w) => QUALIFIERS.has(w)))),
  };
};

/** 0..1+ : how well a TB group fits a checklist name (word overlap, then current / non-current). */
export const matchScore = (group: string, name: string): number => {
  const g = nameWords(group);
  const c = nameWords(name);
  if (!g.words.length || !c.words.length) return 0;
  const weight = (ws: string[]) => ws.reduce((n, w) => n + (WEIGHT[w] || 1), 0);
  const common = weight(g.words.filter((w) => c.words.includes(w)));
  if (!common) return 0;
  let score = (2 * common) / (weight(g.words) + weight(c.words));
  // "Other assets (Non-Current)" belongs with "Other Non Current Assets", not "Other Current Assets"
  if (g.qualifiers.length && c.qualifiers.length) score += g.qualifiers.some((q) => c.qualifiers.includes(q)) ? 0.2 : -0.3;
  return score;
};

export const MATCH_THRESHOLD = 0.5;

/** +0.2 when both say current (or both non-current), -0.3 when they disagree, 0 otherwise. */
const qualifierFit = (a: string, b: string) => {
  const qa = nameWords(a).qualifiers;
  const qb = nameWords(b).qualifiers;
  if (!qa.length || !qb.length) return 0;
  return qa.some((q) => qb.includes(q)) ? 0.2 : -0.3;
};

/** The best checklist row for a group, or null when nothing fits well enough. */
export const bestMatch = <T extends { title: string }>(group: string, rows: T[]): { row: T; score: number } | null => {
  let best: { row: T; score: number } | null = null;
  for (const row of rows) {
    const score = matchScore(group, row.title);
    if (score > (best?.score ?? 0)) best = { row, score };
  }
  return best && best.score >= MATCH_THRESHOLD ? best : null;
};

/** "C10.01 LS- Inventory" -> "LS- Inventory"; "C 2.01 OSP-Reserves" -> "OSP-Reserves". */
export const withoutRef = (name: string) =>
  String(name || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/^\s*[A-Z]{1,2}\s?\d+(\.\d+)*[a-z]?\s*[-–:.]?\s*/, '')
    .trim();

/** A lead schedule: "Lead Schedule ...", "Lead Sheet ...", "LS- ...", "LS - ...". */
export const isLeadSchedule = (name: string) => /^(lead\s*(?:schedules?|sheets?)|ls)\b/i.test(withoutRef(name));

/** What a lead schedule covers: "LS- Trade Rec" -> "Trade Rec". */
export const leadTopic = (name: string) => withoutRef(name).replace(/^(lead\s*(?:schedules?|sheets?)|ls)\b\s*[-–:]?\s*/i, '');

/** Title of a checklist row for matching: its own title, else the first line of the procedure. */
export const rowTitle = (customTitle: string | null | undefined, procedure: string) =>
  (customTitle || String(procedure || '').split(/\r?\n|:\s/)[0] || '').replace(/\s+/g, ' ').trim().slice(0, 160);

/** For a checklist row with several lead schedules, the one whose topic fits the line best. */
export const pickLeadSchedule = <T extends { description: string }>(leads: T[], group: string, subGroup?: string | null): T | null => {
  if (!leads.length) return null;
  if (leads.length === 1) return leads[0];
  let best = leads[0];
  let bestScore = -1;
  for (const l of leads) {
    const topic = leadTopic(l.description);
    // Words first; with no words in common, current / non-current still decides (LT vs ST schedules)
    const s = Math.max(matchScore(group, topic), subGroup ? matchScore(subGroup, topic) * 0.9 : 0) || qualifierFit(group, topic);
    if (s > bestScore) {
      best = l;
      bestScore = s;
    }
  }
  return best;
};

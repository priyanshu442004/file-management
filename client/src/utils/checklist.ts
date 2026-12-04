import { statusDisplay } from '@shared/types';

/**
 * Mirrors the server's parseProcedurePoints: a master procedure is a heading followed by
 * numbered points ((i), (ii), ...). The points become the locked rows of the sub checklist,
 * so list views only need the heading.
 */
const clean = (s: string) => {
  let v = s.replace(/\s+/g, ' ').trim();
  v = v.replace(/^[,;:.\-\s]+/, '').replace(/[,;.\s]+$/, '').trim();
  if (v.length > 0) v = v.charAt(0).toUpperCase() + v.slice(1);
  return v;
};

/** Heading of a procedure, or '' when the procedure has no heading part. */
export const procedureHeading = (procedure: string): string => {
  const text = (procedure || '').replace(/\r/g, '').trim();
  const parts = text.split(/\(\s*(?:i|ii|iii|iv|v|vi|vii|viii|ix|x|xi|xii)\s*\)/gi);
  if (parts.length > 1) return clean(parts[0]).replace(/:$/, '').replace(/:\s*/, ': ').trim().replace(/:$/, '');
  const colonIdx = text.indexOf(':');
  if (colonIdx > 0 && colonIdx < 70) return clean(text.slice(0, colonIdx));
  return '';
};

/** What the parent checklist shows for a row: the heading, or the whole text when there is none. */
export const procedureTitle = (procedure: string): string => procedureHeading(procedure) || clean(procedure || '');

export const STATUS_STYLE: Record<string, { pill: string; dot: string }> = {
  'Not Started': { pill: 'bg-slate-100 text-slate-700 border-slate-300', dot: 'bg-slate-400' },
  Started: { pill: 'bg-amber-100 text-amber-800 border-amber-300', dot: 'bg-amber-500' },
  'In Progress': { pill: 'bg-blue-100 text-blue-800 border-blue-300', dot: 'bg-blue-600' },
  Pending: { pill: 'bg-purple-100 text-purple-800 border-purple-300', dot: 'bg-purple-600' },
  Completed: { pill: 'bg-emerald-100 text-emerald-800 border-emerald-300', dot: 'bg-emerald-600' },
  'Modified Since Reviewed': { pill: 'bg-orange-100 text-orange-800 border-orange-300', dot: 'bg-orange-500' },
};

/** Display name of a stored status: 'Pending' is shown as "Reviewed", 'In Progress' as "Save as Draft". */
export const statusLabel = (s: string) => statusDisplay(s);

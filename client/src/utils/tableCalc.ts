/** Calculated columns of the checklist tables: "{c4}-{c5}", "({a}+{b})/ABS({c})". Read only, worked out on screen. */
type Cells = Record<string, any>;
type Col = { key: string; calc?: string; kind?: string };

export const toNumber = (v: unknown): number | null => {
  const s = String(v ?? '').trim();
  if (!s) return null;
  if (/^\d{4}-\d\d-\d\d$/.test(s)) return Date.parse(`${s}T00:00:00Z`) / 86_400_000; // dates count in days
  const neg = /^\(.*\)$/.test(s);
  const n = Number(s.replace(/[(),₹%\s]/g, ''));
  return Number.isFinite(n) ? (neg ? -n : n) : null;
};

/** + - * / ( ) ABS and numbers only. Returns null for anything else, and when dividing by zero. */
const evaluate = (src: string): number | null => {
  const tokens = src.toUpperCase().match(/ABS|\d+(?:\.\d+)?(?:E[+-]?\d+)?|[()+\-*/]|\S/g) || [];
  let i = 0;
  const factor = (): number => {
    const t = tokens[i++];
    if (t === '-') return -factor();
    if (t === '+') return factor();
    if (t === 'ABS' || t === '(') {
      if (t === 'ABS' && tokens[i++] !== '(') throw new Error('syntax');
      const v = sum();
      if (tokens[i++] !== ')') throw new Error('syntax');
      return t === 'ABS' ? Math.abs(v) : v;
    }
    const n = Number(t);
    if (t === undefined || !Number.isFinite(n)) throw new Error('syntax');
    return n;
  };
  const product = (): number => {
    let v = factor();
    while (tokens[i] === '*' || tokens[i] === '/') {
      const op = tokens[i++];
      const w = factor();
      if (op === '/' && w === 0) throw new Error('zero');
      v = op === '*' ? v * w : v / w;
    }
    return v;
  };
  const sum = (): number => {
    let v = product();
    while (tokens[i] === '+' || tokens[i] === '-') v = tokens[i++] === '+' ? v + product() : v - product();
    return v;
  };
  try {
    const v = sum();
    return i === tokens.length && Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
};

/** Value of a column in a row: typed, or worked out. Blank when none of the figures it needs is there. */
export const numberOf = (cols: Map<string, Col>, cells: Cells, key: string, depth = 0): number | null => {
  const col = cols.get(key);
  if (!col?.calc) return toNumber(cells[key]?.t);
  if (depth > 6) return null;
  let any = false;
  const src = col.calc.replace(/\{(\w+)\}/g, (_, k) => {
    const n = numberOf(cols, cells, k, depth + 1);
    if (n !== null) any = true;
    return `(${(n ?? 0).toFixed(8)})`;
  });
  return any ? evaluate(src) : null;
};

const fmt = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
export const showNumber = (n: number | null | undefined): string => {
  if (n === null || n === undefined) return '';
  const v = Math.abs(n) < 0.005 ? 0 : n;
  return v < 0 ? `(${fmt.format(-v)})` : fmt.format(v);
};
export const showCalc = (col: { calc?: string; pct?: boolean }, n: number | null): string =>
  n === null ? '' : col.pct ? `${fmt.format(/\*\s*100\b/.test(col.calc || '') ? n : n * 100)}%` : showNumber(n);

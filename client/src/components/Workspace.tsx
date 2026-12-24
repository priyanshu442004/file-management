import React, { useState } from 'react';
import { ArrowRight, GripVertical, LayoutGrid, List, MoreHorizontal, Search } from 'lucide-react';

/**
 * The checklist workspace (client feedback, 24 Dec 2026): a panel at the left lists the level above,
 * the cards at the right are the items inside the one that is chosen.
 */

const VIEW_KEY = 'auditflow_checklist_view';
export type ViewMode = 'cards' | 'table';
export const useViewMode = () => {
  const [mode, setMode] = useState<ViewMode>(() => (localStorage.getItem(VIEW_KEY) === 'table' ? 'table' : 'cards'));
  return [
    mode,
    (m: ViewMode) => {
      try {
        localStorage.setItem(VIEW_KEY, m);
      } catch {
        /* storage blocked: the choice lasts until the page closes */
      }
      setMode(m);
    },
  ] as const;
};

export const ViewToggle: React.FC<{ mode: ViewMode; onChange: (m: ViewMode) => void }> = ({ mode, onChange }) => (
  <div role="group" aria-label="View" className="inline-flex rounded-xl border border-slate-300 bg-white p-0.5">
    {(
      [
        ['cards', 'Cards', LayoutGrid],
        ['table', 'Table', List],
      ] as const
    ).map(([k, label, Icon]) => (
      <button
        key={k}
        type="button"
        aria-pressed={mode === k}
        onClick={() => onChange(k)}
        className={`inline-flex h-8 items-center gap-1.5 rounded-[10px] px-3 text-[13px] font-medium transition-colors cursor-pointer ${mode === k ? 'bg-sheet-600 text-white' : 'text-slate-600 hover:text-slate-900'}`}
      >
        <Icon className="h-4 w-4" /> {label}
      </button>
    ))}
  </div>
);

/** Panel at the left, content at the right. On a small screen the panel becomes a drop-down above the content. */
export const Workspace: React.FC<{ panel: React.ReactNode; small: React.ReactNode; children: React.ReactNode }> = ({ panel, small, children }) => (
  <div className="lg:grid lg:grid-cols-[290px_minmax(0,1fr)] lg:items-start lg:gap-6">
    <aside className="sticky top-0 hidden h-[calc(100vh-6.5rem)] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white lg:flex">{panel}</aside>
    <div className="mb-4 lg:hidden">{small}</div>
    <div className="min-w-0 space-y-4">{children}</div>
  </div>
);

export const PanelHeader: React.FC<{ title: string; subtitle?: React.ReactNode; action?: React.ReactNode; children?: React.ReactNode }> = ({ title, subtitle, action, children }) => (
  <div className="shrink-0 space-y-3 border-b border-slate-100 p-4">
    <div className="flex items-start gap-2">
      <div className="min-w-0 flex-1">
        <h2 className="text-[16px] font-semibold text-slate-900">{title}</h2>
        {subtitle && <div className="mt-0.5 text-[13px] text-slate-500">{subtitle}</div>}
      </div>
      {action}
    </div>
    {children}
  </div>
);

export const PanelSearch: React.FC<{ value: string; onChange: (v: string) => void; placeholder: string }> = ({ value, onChange, placeholder }) => (
  <div className="relative">
    <Search className="absolute left-3 top-3 h-4 w-4 text-slate-400" />
    <input
      type="search"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      aria-label={placeholder}
      className="h-10 w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-[13px] focus:border-sheet-500 focus:outline-none focus:ring-2 focus:ring-sheet-100"
    />
  </div>
);

type PanelItemProps = {
  active: boolean;
  title: string;
  /** short reference shown in the chip, or an icon */
  chip: React.ReactNode;
  meta?: React.ReactNode;
  /** 0 to 100 */
  progress?: number;
  dim?: boolean;
  className?: string;
  grip?: React.ReactNode;
  onOpen: () => void;
} & Omit<React.HTMLAttributes<HTMLDivElement>, 'title' | 'onClick'>;
export const PanelItem: React.FC<PanelItemProps> = ({ active, title, chip, meta, progress, dim, className = '', grip, onOpen, ...rest }) => (
  <div
    {...rest}
    className={`group/item relative flex items-start rounded-xl border transition-colors ${active ? 'border-sheet-300 bg-sheet-50' : 'border-transparent hover:bg-slate-50'} ${dim ? 'opacity-55' : ''} ${className}`}
  >
    {grip && <span className="absolute left-0 top-3.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover/item:opacity-100">{grip}</span>}
    <button type="button" onClick={onOpen} aria-current={active ? 'true' : undefined} className="flex min-w-0 flex-1 items-start gap-3 rounded-xl p-3 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-sheet-400 cursor-pointer">
      <span className={`flex h-9 min-w-9 max-w-[4.5rem] shrink-0 items-center justify-center rounded-lg px-1.5 text-[12px] font-semibold transition-colors ${active ? 'bg-sheet-600 text-white' : 'bg-slate-100 text-slate-600'}`}>{chip}</span>
      <span className="min-w-0 flex-1">
        <span className={`line-clamp-2 text-[14px] font-medium leading-snug ${active ? 'text-sheet-800' : 'text-slate-800'}`} title={title}>
          {title}
        </span>
        {meta && <span className="mt-0.5 block text-[12px] text-slate-500">{meta}</span>}
        {progress !== undefined && (
          <span className="mt-1.5 block h-1 overflow-hidden rounded-full bg-slate-200">
            <span className="block h-full rounded-full bg-sheet-600 transition-[width] duration-300" style={{ width: `${progress}%` }} />
          </span>
        )}
      </span>
    </button>
  </div>
);

/** Colours of the icon chips, by the kind of item. */
export const CHIP = {
  table: 'bg-sheet-50 text-sheet-600',
  list: 'bg-sheet-50 text-sheet-600',
  excel: 'bg-emerald-50 text-emerald-700',
  folder: 'bg-amber-50 text-amber-600',
  point: 'bg-indigo-50 text-indigo-600',
};

type ItemCardProps = {
  icon: React.ComponentType<{ className?: string }>;
  chip: string;
  refText?: React.ReactNode;
  title: React.ReactNode;
  meta?: React.ReactNode;
  status?: React.ReactNode;
  footer?: React.ReactNode;
  actionLabel: string;
  selected: boolean;
  selectLabel: string;
  highlight?: boolean;
  dim?: boolean;
  className?: string;
  grip?: React.ReactNode;
  onOpen: () => void;
  onSelect: () => void;
  onMenu: (e: React.MouseEvent) => void;
} & Omit<React.HTMLAttributes<HTMLElement>, 'title' | 'onSelect'>;

/** One checklist / sub checklist. Right-click (or the three dots) gives the same menu as before. */
export const ItemCard: React.FC<ItemCardProps> = ({ icon: Icon, chip, refText, title, meta, status, footer, actionLabel, selected, selectLabel, highlight, dim, className = '', grip, onOpen, onSelect, onMenu, ...rest }) => {
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  return (
    <article
      {...rest}
      onClick={onOpen}
      onContextMenu={onMenu}
      className={`group relative flex min-h-[188px] flex-col rounded-2xl border bg-white p-4 transition-[transform,box-shadow,border-color] duration-200 motion-safe:hover:-translate-y-0.5 hover:border-sheet-400 hover:shadow-lg hover:shadow-slate-900/5 cursor-pointer ${
        selected ? 'border-sheet-500 bg-sheet-50/60' : highlight ? 'border-yellow-400 bg-yellow-50' : 'border-slate-200'
      } ${dim ? 'border-dashed opacity-60' : ''} ${className}`}
    >
      <div className="flex items-center gap-3">
        <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${chip}`}>
          <Icon className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">{refText && <div className="truncate text-[13px] font-semibold text-slate-500">{refText}</div>}</div>
        <div className="flex items-center gap-0.5" onClick={stop}>
          {grip}
          <input type="checkbox" checked={selected} onChange={onSelect} aria-label={selectLabel} className="mx-1 h-4 w-4 accent-[#0070C0] cursor-pointer" />
          <button type="button" onClick={onMenu} aria-label="More actions" title="More actions" className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-800 cursor-pointer">
            <MoreHorizontal className="h-4 w-4" />
          </button>
        </div>
      </div>
      <div className="mt-3 flex-1">
        <div className="text-[15px] font-semibold leading-snug text-slate-900">{title}</div>
        {meta && <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-slate-500">{meta}</div>}
        {footer && (
          // Only its buttons act on their own; anywhere else the card opens
          <div className="mt-2.5" onClick={(e) => (e.target as HTMLElement).closest('button, a, input, select') && e.stopPropagation()}>
            {footer}
          </div>
        )}
      </div>
      <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-slate-100 pt-3">
        <div className="min-w-0" onClick={stop}>
          {status}
        </div>
        <button type="button" className="inline-flex shrink-0 items-center gap-1 text-[13px] font-semibold text-sheet-700 cursor-pointer">
          {actionLabel} <ArrowRight className="h-4 w-4 transition-transform motion-safe:group-hover:translate-x-1" />
        </button>
      </div>
    </article>
  );
};

export const CardGrid: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="cards-in grid grid-cols-[repeat(auto-fill,minmax(min(100%,300px),1fr))] gap-4">{children}</div>;

export const Grip: React.FC<{ label: string; onPointerDown: (e: React.PointerEvent) => void; onPrev?: () => void; onNext?: () => void }> = ({ label, onPointerDown, onPrev, onNext }) => (
  <button
    type="button"
    title="Drag to move (or use the arrow keys)"
    aria-label={label}
    style={{ touchAction: 'none' }}
    onClick={(e) => e.stopPropagation()}
    onPointerDown={onPointerDown}
    onKeyDown={(e) => {
      const back = e.key === 'ArrowUp' || e.key === 'ArrowLeft';
      const forward = e.key === 'ArrowDown' || e.key === 'ArrowRight';
      if (!back && !forward) return;
      e.preventDefault();
      e.stopPropagation();
      (back ? onPrev : onNext)?.();
    }}
    className="inline-flex h-7 w-5 items-center justify-center rounded text-slate-300 hover:text-slate-700 focus:outline-none focus-visible:text-slate-700 focus-visible:ring-2 focus-visible:ring-sheet-400 cursor-grab active:cursor-grabbing"
  >
    <GripVertical className="h-4 w-4" />
  </button>
);

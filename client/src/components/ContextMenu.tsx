import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { Loader2 } from 'lucide-react';

// ---------------------------------------------------------------------------
// Clipboard for checklist rows and sub checklist points. Kept in localStorage so a copy made on
// one page (or in another tab) can be pasted in a different checklist or engagement.
// ---------------------------------------------------------------------------
export type ClipItem = {
  kind: 'checklist' | 'point';
  mode: 'copy' | 'cut';
  id: number; // working_id for a checklist, sub_id for a point
  /** several rows copied / cut together (in screen order); id is the first of them */
  ids?: number[];
  label: string;
  engagementId: number;
  workingId?: number;
  isFolder?: boolean;
};

const KEY = 'auditflow_clipboard';
const EVT = 'auditflow-clipboard';
const read = (): ClipItem | null => {
  try {
    return JSON.parse(localStorage.getItem(KEY) || 'null');
  } catch {
    return null;
  }
};
let snapshot = read();
const notify = () => {
  snapshot = read();
  window.dispatchEvent(new Event(EVT));
};
window.addEventListener('storage', (e) => e.key === KEY && notify());

export const clipboard = {
  set(item: ClipItem | null) {
    if (item) localStorage.setItem(KEY, JSON.stringify(item));
    else localStorage.removeItem(KEY);
    notify();
  },
  get: () => snapshot,
};

export const useClipboard = (): ClipItem | null =>
  useSyncExternalStore(
    (cb) => {
      window.addEventListener(EVT, cb);
      return () => window.removeEventListener(EVT, cb);
    },
    () => snapshot
  );

// ---------------------------------------------------------------------------
// Right-click menu
// ---------------------------------------------------------------------------
export type MenuItem =
  | { divider: true }
  | {
      divider?: false;
      label: string;
      icon?: React.ComponentType<{ className?: string }>;
      hint?: string; // shown on the right (e.g. what will be pasted)
      disabled?: boolean;
      disabledReason?: string;
      danger?: boolean;
      onSelect: () => void;
    };

export type MenuState = { x: number; y: number; title?: string; items: MenuItem[] } | null;

export const ContextMenu: React.FC<{ menu: MenuState; onClose: () => void; busy?: boolean }> = ({ menu, onClose, busy }) => {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const [active, setActive] = useState(-1);

  useLayoutEffect(() => {
    if (!menu || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    setPos({
      left: Math.max(8, Math.min(menu.x, window.innerWidth - r.width - 8)),
      top: Math.max(8, Math.min(menu.y, window.innerHeight - r.height - 8)),
    });
    setActive(-1);
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const enabled = menu.items.map((it, i) => (!it.divider && !it.disabled ? i : -1)).filter((i) => i >= 0);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        setActive((cur) => {
          const at = enabled.indexOf(cur);
          const next = e.key === 'ArrowDown' ? (at + 1) % enabled.length : (at - 1 + enabled.length) % enabled.length;
          return enabled[next] ?? -1;
        });
      } else if (e.key === 'Enter') {
        setActive((cur) => {
          const it = menu.items[cur];
          if (it && !it.divider && !it.disabled) {
            onClose();
            it.onSelect();
          }
          return cur;
        });
      }
    };
    const close = () => onClose();
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    document.addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', close);
      document.removeEventListener('scroll', close, true);
    };
  }, [menu, onClose]);

  if (!menu) return null;
  return createPortal(
    <>
      <div
        className="fixed inset-0 z-[120]"
        onMouseDown={onClose}
        onContextMenu={(e) => {
          e.preventDefault();
          onClose();
        }}
      />
      <div
        ref={ref}
        role="menu"
        style={{ left: pos?.left ?? menu.x, top: pos?.top ?? menu.y, visibility: pos ? 'visible' : 'hidden' }}
        className="fixed z-[121] min-w-[220px] max-w-[320px] bg-white rounded-xl border border-slate-200 shadow-2xl py-1.5 text-xs select-none"
      >
        {menu.title && (
          <div className="px-3 pt-1 pb-1.5 mb-1 border-b border-slate-100 text-[10px] font-semibold uppercase tracking-wider text-slate-400 truncate" title={menu.title}>
            {menu.title}
          </div>
        )}
        {menu.items.map((it, i) =>
          it.divider ? (
            <div key={i} className="my-1 border-t border-slate-100" />
          ) : (
            <button
              key={i}
              type="button"
              role="menuitem"
              disabled={it.disabled || busy}
              title={it.disabled ? it.disabledReason : undefined}
              onMouseEnter={() => setActive(i)}
              onClick={() => {
                onClose();
                it.onSelect();
              }}
              className={`w-full flex items-center gap-2.5 px-3 py-1.5 text-left transition ${
                it.disabled
                  ? 'text-slate-300 cursor-not-allowed'
                  : it.danger
                  ? `text-red-700 cursor-pointer ${active === i ? 'bg-red-50' : ''}`
                  : `text-slate-700 cursor-pointer ${active === i ? 'bg-blue-50 text-blue-800' : ''}`
              }`}
            >
              {it.icon ? <it.icon className="w-3.5 h-3.5 shrink-0" /> : <span className="w-3.5" />}
              <span className="flex-1 font-medium">{it.label}</span>
              {it.hint && <span className="text-[10px] text-slate-400 truncate max-w-[120px]">{it.hint}</span>}
            </button>
          )
        )}
        {busy && (
          <div className="flex items-center gap-2 px-3 py-1.5 text-[11px] text-slate-500">
            <Loader2 className="w-3 h-3 animate-spin" /> Working...
          </div>
        )}
      </div>
    </>,
    document.body
  );
};

/** Small confirmation dialog (no browser confirm(), which blocks the page). */
export const ConfirmDialog: React.FC<{
  open: boolean;
  title: string;
  message: React.ReactNode;
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}> = ({ open, title, message, confirmLabel, danger, busy, onCancel, onConfirm }) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onCancel]);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-[130] flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm" onMouseDown={onCancel}>
      <div
        role="alertdialog"
        aria-modal="true"
        onMouseDown={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden text-xs"
      >
        <div className="px-5 pt-5 pb-3">
          <h3 className="text-sm font-bold text-slate-900">{title}</h3>
          <div className="mt-2 text-slate-600 leading-relaxed">{message}</div>
        </div>
        <div className="flex justify-end gap-2 px-5 py-3 border-t border-slate-200 bg-slate-50">
          <button type="button" onClick={onCancel} className="px-4 py-2 rounded-lg border border-slate-300 bg-white font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer">
            Cancel
          </button>
          <button
            type="button"
            autoFocus
            disabled={busy}
            onClick={onConfirm}
            className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-white font-semibold disabled:opacity-50 cursor-pointer ${
              danger ? 'bg-red-600 hover:bg-red-700' : 'bg-blue-600 hover:bg-blue-700'
            }`}
          >
            {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />} {confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

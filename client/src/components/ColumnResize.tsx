import React, { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Excel-style column resizing: drag the line between two headings, double-click it to go back to
 * the normal width. Widths are remembered in this browser, per table.
 */

const read = (key: string): Record<string, number> => {
  try {
    const v = JSON.parse(localStorage.getItem(key) || '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
};

/** Sizes by name, saved in the browser a moment after the last change. */
export const useStoredSizes = (key: string) => {
  const [sizes, setSizes] = useState<Record<string, number>>(() => read(key));
  const loaded = useRef(key);
  useEffect(() => {
    if (loaded.current === key) return;
    loaded.current = key;
    setSizes(read(key));
  }, [key]);
  const setSize = useCallback(
    (name: string, px: number | null) =>
      setSizes((s) => {
        const next = { ...s };
        if (px === null) delete next[name];
        else next[name] = Math.round(px);
        try {
          localStorage.setItem(key, JSON.stringify(next));
        } catch {
          /* storage full or blocked: the size still applies until the page closes */
        }
        return next;
      }),
    [key]
  );
  return [sizes, setSize] as const;
};

export const ColResizer: React.FC<{
  width: number;
  label: string;
  onResize: (px: number | null) => void;
  min?: number;
  max?: number;
}> = ({ width, label, onResize, min = 90, max = 900 }) => {
  const start = useRef<{ x: number; w: number } | null>(null);
  const [active, setActive] = useState(false);
  const clamp = (n: number) => Math.min(max, Math.max(min, n));
  return (
    <span
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize ${label}`}
      aria-valuenow={width}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      title="Drag to resize. Double-click to reset."
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { x: e.clientX, w: width };
        setActive(true);
      }}
      onPointerMove={(e) => start.current && onResize(clamp(start.current.w + e.clientX - start.current.x))}
      onPointerUp={() => {
        start.current = null;
        setActive(false);
      }}
      onPointerCancel={() => {
        start.current = null;
        setActive(false);
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onResize(null);
      }}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        onResize(clamp(width + (e.key === 'ArrowRight' ? 16 : -16)));
      }}
      style={{ touchAction: 'none' }}
      className="group/rs absolute top-0 -right-[5px] z-10 h-full w-[10px] cursor-col-resize select-none focus:outline-none"
    >
      <span className={`mx-auto block h-full w-[2px] transition-colors ${active ? 'bg-blue-600' : 'bg-transparent group-hover/rs:bg-blue-500 group-focus-visible/rs:bg-blue-500'}`} />
    </span>
  );
};

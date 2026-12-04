import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';

/**
 * Horizontal-scroll wrapper for wide tables. The native scrollbar is hidden and replaced by
 * a synced bar that sticks to the bottom of the visible area, so users can scroll sideways
 * without first scrolling to the end of a long table.
 *
 * Sticky positioning needs every ancestor up to the page scroller to avoid `overflow: hidden`
 * (use `overflow-clip` for rounded cards instead).
 */
export const ScrollTable: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className = '' }) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const [contentWidth, setContentWidth] = useState(0);
  const [overflowing, setOverflowing] = useState(false);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => {
      setContentWidth(el.scrollWidth);
      setOverflowing(el.scrollWidth > el.clientWidth + 1);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  // Keep the bar in step when the table scrolls another way (trackpad, shift + wheel, focus)
  useEffect(() => {
    if (overflowing && barRef.current && scrollRef.current) barRef.current.scrollLeft = scrollRef.current.scrollLeft;
  }, [overflowing, contentWidth]);

  // Copy the position across; only when it differs, so the two scroll events can't loop
  const follow = (from: HTMLDivElement | null, to: HTMLDivElement | null) => {
    if (from && to && Math.abs(to.scrollLeft - from.scrollLeft) >= 1) to.scrollLeft = from.scrollLeft;
  };

  return (
    <div className={className}>
      <div ref={scrollRef} className="overflow-x-auto no-scrollbar" onScroll={() => follow(scrollRef.current, barRef.current)}>
        {children}
      </div>
      {overflowing && (
        <div
          ref={barRef}
          onScroll={() => follow(barRef.current, scrollRef.current)}
          className="sticky-scrollbar sticky bottom-0 z-20 h-[14px] overflow-x-auto overflow-y-hidden bg-slate-100/95 border-t border-slate-200"
          aria-hidden="true"
        >
          <div style={{ width: contentWidth, height: 1 }} />
        </div>
      )}
    </div>
  );
};

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';

/**
 * Horizontal-scroll wrapper for wide tables. The native scrollbar is hidden and replaced by
 * a synced bar that sticks to the bottom of the visible area, so users can scroll sideways
 * without first scrolling to the end of a long table.
 *
 * Sticky positioning needs every ancestor up to the page scroller to avoid `overflow: hidden`
 * (use `overflow-clip` for rounded cards instead).
 */
/** Nearest ancestor that scrolls vertically (the page's <main>, a modal body, ...). */
const scrollParentOf = (el: HTMLElement | null): HTMLElement | Window => {
  for (let p = el?.parentElement; p; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight) return p;
  }
  return window;
};

export const ScrollTable: React.FC<{ children: React.ReactNode; className?: string; stickyHeader?: boolean }> = ({
  children,
  className = '',
  stickyHeader = true,
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const [contentWidth, setContentWidth] = useState(0);
  const [overflowing, setOverflowing] = useState(false);

  // Sticky header. `position: sticky` cannot work here (the horizontal scroller is the sticky
  // container), so the <thead> is moved down with a transform while the table scrolls past the top.
  useEffect(() => {
    if (!stickyHeader) return;
    const host = scrollRef.current;
    if (!host) return;
    let scroller: HTMLElement | Window = scrollParentOf(host);
    let frame = 0;
    const place = () => {
      frame = 0;
      const table = host.querySelector('table');
      const head = table?.querySelector(':scope > thead') as HTMLElement | null;
      if (!table || !head) return;
      const top = scroller instanceof Window ? 0 : scroller.getBoundingClientRect().top;
      const t = table.getBoundingClientRect();
      const shift = Math.max(0, Math.min(top - t.top, t.height - head.offsetHeight * 2));
      head.style.transform = shift > 0 ? `translateY(${shift}px)` : '';
      head.style.position = 'relative';
      head.style.zIndex = shift > 0 ? '15' : '';
      head.style.boxShadow = shift > 0 ? '0 2px 4px -2px rgba(15,23,42,0.25)' : '';
      // A transparent header would let the rows show through while it floats
      if (shift > 0 && !head.dataset.bgChecked) {
        head.dataset.bgChecked = '1';
        const bg = getComputedStyle(head).backgroundColor;
        if (!bg || bg === 'transparent' || bg === 'rgba(0, 0, 0, 0)') head.style.backgroundColor = '#fff';
      }
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(place);
    };
    const attach = () => {
      scroller.removeEventListener('scroll', onScroll);
      scroller = scrollParentOf(host);
      scroller.addEventListener('scroll', onScroll, { passive: true });
      onScroll();
    };
    attach();
    // The scroll parent can change once content loads (a short page becomes scrollable)
    const ro = new ResizeObserver(attach);
    ro.observe(host);
    return () => {
      ro.disconnect();
      scroller.removeEventListener('scroll', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [stickyHeader]);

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

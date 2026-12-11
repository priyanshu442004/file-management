import React, { useLayoutEffect, useRef, useState } from 'react';

/**
 * Long names are cut to a few lines with "View more" / "View less" (clicks on the toggle don't
 * open the row). The toggle only appears when the text really overflows.
 */
export const ClampText: React.FC<{ lines?: number; className?: string; children: React.ReactNode }> = ({ lines = 3, className = '', children }) => {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [overflows, setOverflows] = useState(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      if (open) return;
      setOverflows(el.scrollHeight > el.clientHeight + 2);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open, children]);

  return (
    <div className={className}>
      <div
        ref={ref}
        style={open ? undefined : { display: '-webkit-box', WebkitLineClamp: lines, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}
      >
        {children}
      </div>
      {(overflows || open) && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setOpen((o) => !o);
          }}
          className="mt-0.5 text-[10px] font-semibold text-blue-700 hover:text-blue-900 hover:underline cursor-pointer"
        >
          {open ? 'View less' : 'View more'}
        </button>
      )}
    </div>
  );
};

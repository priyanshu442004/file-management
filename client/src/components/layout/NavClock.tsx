import React, { useSyncExternalStore } from 'react';

const TIME_ZONE = 'Asia/Kolkata';

// One shared 1-second ticker for every clock on the page
const ticker = {
  subscribe(cb: () => void) {
    const id = setInterval(cb, 1000);
    return () => clearInterval(id);
  },
  get: () => Math.floor(Date.now() / 1000),
};

const partsFmt = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
  timeZone: TIME_ZONE,
});
const timeFmt = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true, timeZone: TIME_ZONE });
const dateFmt = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', timeZone: TIME_ZONE });

/** Small analog dial with the digital time and date (IST), for the navbar. */
export const NavClock: React.FC = () => {
  const sec = useSyncExternalStore(ticker.subscribe, ticker.get);
  const now = new Date(sec * 1000);
  const parts = partsFmt.formatToParts(now);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const h = get('hour');
  const m = get('minute');
  const s = get('second');

  const hand = (deg: number, len: number, w: number, color: string) => (
    <line
      x1="50"
      y1="50"
      x2="50"
      y2={50 - len}
      stroke={color}
      strokeWidth={w}
      strokeLinecap="round"
      transform={`rotate(${deg} 50 50)`}
    />
  );

  return (
    <div
      className="hidden md:flex items-center gap-2 pl-1.5 pr-3 py-1 rounded-full bg-slate-50 border border-slate-200"
      title={`${dateFmt.format(now)}, ${timeFmt.format(now)} IST`}
    >
      <svg viewBox="0 0 100 100" className="w-7 h-7 shrink-0" aria-hidden>
        <circle cx="50" cy="50" r="46" fill="#fff" stroke="#0f172a" strokeWidth="5" />
        {Array.from({ length: 12 }, (_, i) => (
          <line
            key={i}
            x1="50"
            y1="10"
            x2="50"
            y2={i % 3 === 0 ? 19 : 15}
            stroke="#0f172a"
            strokeOpacity={i % 3 === 0 ? 0.85 : 0.35}
            strokeWidth={i % 3 === 0 ? 5 : 3}
            strokeLinecap="round"
            transform={`rotate(${i * 30} 50 50)`}
          />
        ))}
        {hand((h % 12) * 30 + m * 0.5, 22, 7, '#0f172a')}
        {hand(m * 6 + s * 0.1, 32, 5, '#0f172a')}
        {hand(s * 6, 35, 3, '#2563eb')}
        <circle cx="50" cy="50" r="6" fill="#2563eb" />
      </svg>
      <div className="leading-tight">
        <div className="text-xs font-bold text-slate-800 tabular-nums" aria-live="off">
          {timeFmt.format(now).toUpperCase()}
        </div>
        <div className="text-[10px] text-slate-500 font-medium">{dateFmt.format(now)}</div>
      </div>
    </div>
  );
};

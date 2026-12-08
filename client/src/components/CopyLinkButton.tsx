import React, { useState } from 'react';
import { Link2, Check } from 'lucide-react';
import { absoluteUrl, copyText } from '../utils/links';

/** Row-level "Copy Link" button. Copies an absolute link to the given in-app path. */
export const CopyLinkButton: React.FC<{ path: string; label?: string; compact?: boolean; iconOnly?: boolean }> = ({
  path,
  label = 'Copy Link',
  compact,
  iconOnly,
}) => {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');

  return (
    <button
      type="button"
      onClick={async (e) => {
        e.stopPropagation();
        const ok = await copyText(absoluteUrl(path));
        setState(ok ? 'copied' : 'failed');
        setTimeout(() => setState('idle'), 1800);
      }}
      title={state === 'copied' ? 'Copied!' : `Copy link: ${absoluteUrl(path)}`}
      aria-label={iconOnly ? label : undefined}
      className={`inline-flex items-center justify-center space-x-1 rounded-lg border font-semibold transition cursor-pointer whitespace-nowrap ${
        iconOnly ? 'p-1.5' : compact ? 'px-2 py-1 text-[10px]' : 'px-2.5 py-1.5 text-[11px]'
      } ${
        state === 'copied'
          ? 'bg-emerald-50 border-emerald-300 text-emerald-700'
          : state === 'failed'
          ? 'bg-red-50 border-red-300 text-red-700'
          : 'bg-white border-slate-300 text-slate-700 hover:bg-blue-50 hover:border-blue-300 hover:text-blue-700'
      }`}
    >
      {state === 'copied' ? <Check className={iconOnly ? 'w-3.5 h-3.5' : 'w-3 h-3'} /> : <Link2 className={iconOnly ? 'w-3.5 h-3.5' : 'w-3 h-3'} />}
      {!iconOnly && <span>{state === 'copied' ? 'Copied!' : state === 'failed' ? 'Copy failed' : label}</span>}
    </button>
  );
};

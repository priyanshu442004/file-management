import React, { useState } from 'react';

/** URL of a client's uploaded logo, from either the API's profile_pic_url or the raw storage key. */
export const clientLogoUrl = (c?: { profile_pic_url?: string | null; profile_pic_key?: string | null } | null): string | null =>
  c?.profile_pic_url || (c?.profile_pic_key ? `/uploads/${c.profile_pic_key}` : null);

const SIZES = {
  sm: 'w-9 h-9 rounded-lg text-sm',
  md: 'w-11 h-11 rounded-xl text-sm',
  lg: 'w-12 h-12 rounded-xl text-base',
} as const;

/**
 * Client logo, shown whole: the image is fitted inside a white tile (object-contain) instead of being
 * cropped to fill it, so wide or tall logos stay readable. Falls back to the client's initial.
 */
export const ClientLogo: React.FC<{
  client?: { client_name?: string; profile_pic_url?: string | null; profile_pic_key?: string | null } | null;
  src?: string | null;
  size?: keyof typeof SIZES;
  className?: string;
}> = ({ client, src, size = 'md', className = '' }) => {
  const url = src !== undefined ? src : clientLogoUrl(client);
  const [broken, setBroken] = useState(false);
  const box = SIZES[size];
  if (url && !broken) {
    return (
      <span className={`${box} bg-white border border-slate-200 flex items-center justify-center overflow-hidden shrink-0 ${className}`}>
        <img src={url} alt={client?.client_name || 'Client logo'} onError={() => setBroken(true)} className="max-w-[92%] max-h-[92%] object-contain" />
      </span>
    );
  }
  return (
    <span className={`${box} bg-gradient-to-br from-blue-500 to-indigo-600 text-white flex items-center justify-center font-bold shadow shrink-0 ${className}`}>
      {(client?.client_name || '?').charAt(0).toUpperCase()}
    </span>
  );
};

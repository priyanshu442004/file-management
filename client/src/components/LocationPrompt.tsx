import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { MapPin, Loader2 } from 'lucide-react';
import api from '../services/api';
import { ASK_LOCATION_KEY } from '../context/AuthContext';

const done = () => sessionStorage.removeItem(ASK_LOCATION_KEY);
const send = (body: object) => api.post('/auth/location', body).catch(() => undefined); // the IP address is already on record

const position = () =>
  new Promise<GeolocationPosition>((resolve, reject) =>
    navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: false, timeout: 15000, maximumAge: 5 * 60 * 1000 })
  );

/**
 * After signing in, the user is asked to share the location. The browser's own question follows only
 * after "Share location", so people know why it is asked. Without it the IP address is used.
 */
export const LocationPrompt: React.FC = () => {
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);

  const share = async () => {
    setBusy(true);
    try {
      const { coords } = await position();
      await send({ latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy });
    } catch {
      await send({ denied: true });
    } finally {
      done();
      setBusy(false);
      setAsk(false);
    }
  };
  const skip = () => {
    done();
    setAsk(false);
    send({ denied: true });
  };

  useEffect(() => {
    if (sessionStorage.getItem(ASK_LOCATION_KEY) !== '1') return;
    let gone = false;
    (async () => {
      let state: string = 'geolocation' in navigator ? 'prompt' : 'denied';
      try {
        if (state === 'prompt' && navigator.permissions) state = (await navigator.permissions.query({ name: 'geolocation' as PermissionName })).state;
      } catch {
        /* the browser cannot tell: ask */
      }
      if (gone) return;
      if (state === 'granted') share();
      else if (state === 'denied') skip();
      else setAsk(true);
    })();
    return () => {
      gone = true;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!ask) return null;
  return createPortal(
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-900/40 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="loc-title" className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
        <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-sheet-50 text-sheet-600">
          <MapPin className="h-5 w-5" />
        </span>
        <h2 id="loc-title" className="mt-4 text-[17px] font-semibold text-slate-900">
          Share your location for this sign-in
        </h2>
        <p className="mt-1.5 text-[14px] leading-relaxed text-slate-600">
          It is recorded in the audit trail with your sign-in and your work in this session. Only admins and partners can see it. If you do not share it, your IP address is used to find an approximate place.
        </p>
        {busy && <p className="mt-3 text-[13px] text-slate-500">Choose “Allow” in the browser’s question.</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={skip} disabled={busy} className="h-10 rounded-xl border border-slate-300 px-4 text-[13px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer">
            Not now
          </button>
          <button type="button" autoFocus onClick={share} disabled={busy} className="inline-flex h-10 items-center gap-2 rounded-xl bg-sheet-600 px-4 text-[13px] font-semibold text-white hover:bg-sheet-700 disabled:opacity-70 cursor-pointer">
            {busy && <Loader2 className="h-4 w-4 animate-spin" />} Share location
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

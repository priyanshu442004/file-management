import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

/*
 * Why the app used to go blank: pages load on demand (React.lazy). After every deploy the old page
 * files are gone from the server, so a tab that was opened before the deploy fails to load the next
 * page it visits. Nothing caught that error, React unmounted the whole app and the screen stayed
 * white until a manual reload. The same happened for any error thrown while drawing a page.
 *
 * Now: a failed page load reloads the page once by itself (which fetches the new files), and any
 * other error shows a small message with a "Reload" button inside the layout, instead of a white page.
 */

const RELOAD_KEY = 'auditflow_chunk_reload_at';

export const isChunkLoadError = (err: any): boolean => {
  const msg = String(err?.message || err || '');
  return (
    err?.name === 'ChunkLoadError' ||
    /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Loading chunk [\w-]+ failed|Unable to preload CSS/i.test(msg)
  );
};

let reloading = false;
/** True while the page is on its way out: nothing should report an error any more. */
export const isReloading = () => reloading;

/** Reloads the page once per minute at most (never loops if the files really are missing). */
export const reloadForNewVersion = (): boolean => {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) || 0);
    if (Date.now() - last < 60_000) return false;
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    return false; // storage is blocked: reloading could loop, so the message is shown instead
  }
  reloading = true;
  window.location.reload();
  return true;
};

type Props = { children: React.ReactNode; resetKey?: string; fullScreen?: boolean };
type State = { error: any };

export class ErrorBoundary extends React.Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: any): State {
    return { error };
  }

  componentDidCatch(error: any) {
    console.error('[AuditFlow] page error', error);
    if (isChunkLoadError(error)) reloadForNewVersion();
  }

  componentDidUpdate(prev: Props) {
    // Moving to another page clears the error
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const update = isChunkLoadError(error);
    if (update && isReloading())
      return (
        <div className={`${this.props.fullScreen ? 'min-h-screen' : 'py-20'} flex items-center justify-center gap-2 p-6 text-sm text-slate-500`}>
          <span className="w-4 h-4 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" /> Updating to the latest version
        </div>
      );
    return (
      <div className={`${this.props.fullScreen ? 'min-h-screen' : 'py-20'} flex items-center justify-center p-6`}>
        <div className="max-w-md w-full bg-white rounded-2xl border border-slate-200 shadow-sm p-6 text-center space-y-3">
          <div className="mx-auto w-11 h-11 rounded-full bg-amber-50 border border-amber-200 flex items-center justify-center">
            <AlertTriangle className="w-5 h-5 text-amber-600" />
          </div>
          <h2 className="text-base font-bold text-slate-900">{update ? 'A new version of the app is available' : 'This page could not be shown'}</h2>
          <p className="text-xs text-slate-600">
            {update ? 'Reload to continue with the latest version. Nothing you saved is lost.' : 'Something went wrong while opening this page. Reloading usually fixes it.'}
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Reload
          </button>
        </div>
      </div>
    );
  }
}

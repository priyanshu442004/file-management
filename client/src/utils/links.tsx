import React from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../services/api';

export const REDIRECT_KEY = 'auditflow_redirect_after_login';

/** Path of a checklist row's sub-checklist page; optionally pointing at one sub-checklist row. */
export const checklistPath = (engagementId: number, workingId: number, subId?: number) =>
  `/engagements/${engagementId}/checklist/${workingId}${subId ? `?point=${subId}` : ''}`;

export const absoluteUrl = (path: string) => `${window.location.origin}${path}`;

/** Copies text to the clipboard, with a fallback for browsers/contexts without the async API. */
export const copyText = async (text: string): Promise<boolean> => {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
};

const URL_REGEX = /(https?:\/\/[^\s<>"')\]]+)/g;

/**
 * Renders text with any URLs turned into clickable links.
 * Links that point to this app open in-app (no page reload) so copied checklist links
 * pasted into remarks take the user straight to that checklist.
 */
export const LinkifiedText: React.FC<{ text: string; className?: string }> = ({ text, className }) => {
  const navigate = useNavigate();
  const parts = (text || '').split(URL_REGEX);

  return (
    <span className={className}>
      {parts.map((part, i) => {
        if (!part.match(/^https?:\/\//)) return <React.Fragment key={i}>{part}</React.Fragment>;
        let internalPath: string | null = null;
        try {
          const u = new URL(part);
          if (u.origin === window.location.origin) internalPath = u.pathname + u.search + u.hash;
        } catch {
          /* not a valid URL */
        }
        const label = internalPath && internalPath.includes('/checklist/') ? 'Open linked checklist ↗' : part;
        return (
          <a
            key={i}
            href={part}
            target={internalPath ? undefined : '_blank'}
            rel="noreferrer"
            title={part}
            onClick={(e) => {
              e.stopPropagation();
              if (internalPath) {
                e.preventDefault();
                navigate(internalPath);
              }
            }}
            className="text-blue-700 underline decoration-blue-300 hover:text-blue-900 break-all font-medium"
          >
            {label}
          </a>
        );
      })}
    </span>
  );
};

/** Opens a file served by an authenticated API endpoint in a new tab. */
export const openProtectedFile = async (apiPath: string, fileName: string) => {
  const win = window.open('', '_blank');
  try {
    const res = await api.get(apiPath.replace(/^\/api/, ''), { responseType: 'blob' });
    const blobUrl = URL.createObjectURL(res.data);
    if (win) {
      win.location.href = blobUrl;
    } else {
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = fileName;
      a.click();
    }
    setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
  } catch (e) {
    if (win) win.close();
    throw e;
  }
};

export const formatBytes = (n?: number | null) => {
  if (!n) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
};

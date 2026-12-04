import nodemailer from 'nodemailer';

/**
 * Outgoing mail over SMTP. Defaults match Microsoft 365 (smtp.office365.com, port 587, STARTTLS).
 * Set SMTP_USER and SMTP_PASS (the dedicated mailbox) to switch sending on; optional overrides:
 * SMTP_HOST, SMTP_PORT, SMTP_FROM, APP_URL. Without credentials every send is skipped and logged,
 * so nothing else in the app fails while the mailbox is not configured yet.
 */
const host = process.env.SMTP_HOST || 'smtp.office365.com';
const port = Number(process.env.SMTP_PORT || 587);
const user = process.env.SMTP_USER || '';
const pass = process.env.SMTP_PASS || '';
const from = process.env.SMTP_FROM || user;

export const APP_URL = (process.env.APP_URL || 'https://filemanagement.agasax.tech').replace(/\/$/, '');
export const mailConfigured = (): boolean => Boolean(user && pass);

let transporter: nodemailer.Transporter | null = null;
const getTransporter = () => {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host,
      port,
      secure: port === 465, // 587 = STARTTLS upgrade
      requireTLS: port !== 465,
      auth: { user, pass },
      tls: { minVersion: 'TLSv1.2' },
    });
  }
  return transporter;
};

export type MailResult = { sent: boolean; skipped?: string; error?: string };

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/** Wraps plain paragraphs in a simple branded layout. Lines are escaped; pass links via `cta`. */
export const renderMail = (title: string, lines: string[], cta?: { label: string; url: string }) => `
<div style="font-family:Segoe UI,Arial,sans-serif;max-width:560px;margin:auto;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden">
  <div style="background:#1e3a8a;color:#fff;padding:14px 20px;font-weight:700">${escapeHtml(title)}</div>
  <div style="padding:18px 20px;color:#0f172a;font-size:14px;line-height:1.6">
    ${lines.map((l) => `<p style="margin:0 0 10px">${escapeHtml(l)}</p>`).join('')}
    ${cta ? `<p style="margin:16px 0 0"><a href="${encodeURI(cta.url)}" style="background:#2563eb;color:#fff;padding:9px 16px;border-radius:8px;text-decoration:none;font-weight:600">${escapeHtml(cta.label)}</a></p>` : ''}
  </div>
  <div style="padding:10px 20px;background:#f8fafc;color:#64748b;font-size:11px">Agarwal &amp; Saxena — Audit Engagement Management System. This is an automated message.</div>
</div>`;

export const sendMail = async (to: string | string[], subject: string, html: string): Promise<MailResult> => {
  const recipients = (Array.isArray(to) ? to : [to]).map((t) => (t || '').trim()).filter((t) => /.+@.+\..+/.test(t));
  if (recipients.length === 0) return { sent: false, skipped: 'no valid recipient' };
  if (!mailConfigured()) {
    console.warn(`[mail] SMTP not configured; skipped "${subject}" to ${recipients.length} recipient(s).`);
    return { sent: false, skipped: 'SMTP_USER / SMTP_PASS not set' };
  }
  try {
    await getTransporter().sendMail({ from, to: recipients, subject, html });
    return { sent: true };
  } catch (err: any) {
    console.error(`[mail] Sending "${subject}" failed: ${err.message}`);
    return { sent: false, error: err.message };
  }
};

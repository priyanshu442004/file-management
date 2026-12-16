import axios from 'axios';
import { put as blobPut } from '@vercel/blob/client';
import api from '../services/api';

// Any file type; large files go straight to storage (see requestSubItemUploadToken on the server)
export const MAX_ATTACHMENT_BYTES = 500 * 1024 * 1024;

/** Where an uploaded file belongs inside a point: one cell of a table entry. */
export type CellTarget = { table_row_id: number; cell_key: string };

/** Uploads one file to a sub checklist point (or one table cell of it); returns the saved attachment. */
export const uploadAttachment = async (subId: number, f: File, onProgress: (pct: number) => void, cell?: CellTarget): Promise<any> => {
  const ticket = (
    await api.post(`/sub-items/${subId}/attachments/token`, { file_name: f.name, size: f.size, mime_type: f.type || null })
  ).data;
  const register = async () =>
    (
      await api.post(`/sub-items/${subId}/attachments/register`, {
        pathname: ticket.pathname,
        file_name: f.name,
        mime_type: f.type || null,
        ...(cell || {}),
      })
    ).data?.data;
  if (ticket.mode === 'spaces') {
    // Straight to DigitalOcean Spaces with a presigned URL (no app auth header on this request)
    await axios.put(ticket.url, f, {
      headers: { 'Content-Type': ticket.contentType },
      onUploadProgress: (e) => e.total && onProgress(Math.round((e.loaded / e.total) * 100)),
    });
    return register();
  }
  if (ticket.mode === 'direct') {
    await blobPut(ticket.pathname, f, {
      access: 'private',
      token: ticket.token,
      contentType: f.type || 'application/octet-stream',
      multipart: f.size > 8 * 1024 * 1024,
      onUploadProgress: (e) => onProgress(Math.round(e.percentage)),
    });
    return register();
  }
  const fd = new FormData();
  if (cell) {
    fd.append('table_row_id', String(cell.table_row_id));
    fd.append('cell_key', cell.cell_key);
  }
  fd.append('file', f);
  return (
    await api.post(`/sub-items/${subId}/attachments`, fd, {
      onUploadProgress: (e) => e.total && onProgress(Math.round((e.loaded / e.total) * 100)),
    })
  ).data?.data;
};

export const formatSize = (n?: number | null) =>
  !n ? '' : n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;

export const fetchAttachmentBlob = async (id: number) =>
  (await api.get(`/sub-items/attachments/${id}/file`, { responseType: 'blob' })).data as Blob;

export const isExcelName = (name: string) => /\.(xlsx|xlsm|xls|csv)$/i.test(name || '');
export const isWordName = (name: string) => /\.docx$/i.test(name || '');

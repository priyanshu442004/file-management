import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { getStore } from '@netlify/blobs';
import { put as vercelPut, get as vercelGet, del as vercelDel } from '@vercel/blob';
import { SPACES_ENABLED, putObject, getObject, deleteObject, streamToBuffer } from '../lib/storage';

const IS_VERCEL = Boolean(process.env.VERCEL);

export const IS_SERVERLESS = Boolean(
  process.env.NETLIFY || process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME
);

export const UPLOAD_DIR = IS_SERVERLESS
  ? '/tmp/auditflow-uploads'
  : path.resolve(__dirname, '../../storage/uploads');

if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

const buildStorageKey = (originalname: string): string => {
  const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
  const ext = path.extname(originalname);
  const basename = path.basename(originalname, ext).replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${basename}-${uniqueSuffix}${ext}`;
};

// Files go to object storage (DigitalOcean Spaces / Blob) from memory; only local dev writes to disk
const storage = IS_SERVERLESS || SPACES_ENABLED
  ? multer.memoryStorage()
  : multer.diskStorage({
      destination: (_req, _file, cb) => {
        cb(null, UPLOAD_DIR);
      },
      filename: (_req, file, cb) => {
        cb(null, buildStorageKey(file.originalname));
      },
    });

export const upload = multer({
  storage,
  limits: {
    fileSize: 50 * 1024 * 1024, // 50MB max locally; Netlify synchronous function body cap is ~4.5MB binary
  },
});

const BLOB_STORE_NAME = 'auditflow-uploads';

/**
 * Persists an uploaded Multer file to Netlify Blobs in serverless mode,
 * or returns the already-saved disk storage key in local mode.
 */
export async function persistUploadedFile(file: Express.Multer.File): Promise<string> {
  if (SPACES_ENABLED) {
    const key = buildStorageKey(file.originalname);
    await putObject(key, file.buffer, file.mimetype);
    return key;
  }
  if (!IS_SERVERLESS) {
    return file.filename;
  }

  const key = buildStorageKey(file.originalname);
  if (IS_VERCEL) {
    await vercelPut(key, file.buffer, {
      access: 'private',
      addRandomSuffix: false,
      contentType: file.mimetype || 'application/octet-stream',
    });
    return key;
  }
  const store = getStore(BLOB_STORE_NAME);
  const arrayBuffer = file.buffer.buffer.slice(
    file.buffer.byteOffset,
    file.buffer.byteOffset + file.buffer.byteLength
  ) as ArrayBuffer;

  await store.set(key, arrayBuffer, {
    metadata: {
      originalName: file.originalname,
      mimeType: file.mimetype || 'application/octet-stream',
    },
  });
  return key;
}

/**
 * Reads an uploaded file buffer from Netlify Blobs (serverless) or local disk.
 */
export async function readUploadedFile(
  storageKey: string
): Promise<{ buffer: Buffer; mimeType?: string } | null> {
  if (SPACES_ENABLED) {
    const obj = await getObject(storageKey);
    if (!obj) return null;
    return { buffer: await streamToBuffer(obj.stream), mimeType: obj.contentType };
  }
  if (!IS_SERVERLESS) {
    const filePath = path.join(UPLOAD_DIR, storageKey);
    if (!fs.existsSync(filePath)) return null;
    return { buffer: fs.readFileSync(filePath) };
  }

  if (IS_VERCEL) {
    const result = await vercelGet(storageKey, { access: 'private' });
    if (!result || !result.stream) return null;
    const buffer = Buffer.from(await new Response(result.stream as any).arrayBuffer());
    return { buffer, mimeType: result.blob?.contentType };
  }

  const store = getStore(BLOB_STORE_NAME);
  const entry = await store.getWithMetadata(storageKey, { type: 'arrayBuffer' });
  if (!entry || !entry.data) return null;
  return {
    buffer: Buffer.from(entry.data),
    mimeType: entry.metadata?.mimeType as string | undefined,
  };
}

/**
 * Deletes an uploaded file from Netlify Blobs (serverless) or local disk.
 */
export async function removeUploadedFile(storageKey: string): Promise<void> {
  if (SPACES_ENABLED) {
    await deleteObject(storageKey);
    return;
  }
  if (!IS_SERVERLESS) {
    const filePath = path.join(UPLOAD_DIR, storageKey);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
    return;
  }

  if (IS_VERCEL) {
    await vercelDel(storageKey);
    return;
  }

  const store = getStore(BLOB_STORE_NAME);
  await store.delete(storageKey);
}

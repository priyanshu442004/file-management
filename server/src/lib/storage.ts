import { Readable } from 'stream';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  DeleteObjectCommand,
  CopyObjectCommand,
} from '@aws-sdk/client-s3';
import fs from 'fs';
import path from 'path';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { get as vercelGet, head as vercelHead, del as vercelDel } from '@vercel/blob';

/**
 * Object storage for uploaded files.
 *
 * DigitalOcean Spaces (S3-compatible) is used whenever SPACES_BUCKET, SPACES_KEY and SPACES_SECRET
 * are set. Files uploaded before the move to DigitalOcean may still live only in Vercel Blob, so
 * when BLOB_READ_WRITE_TOKEN is also set, reads fall back to Blob for keys Spaces doesn't have.
 */

const SPACES_BUCKET = process.env.SPACES_BUCKET || '';
const SPACES_REGION = process.env.SPACES_REGION || 'blr1';
const SPACES_ENDPOINT = process.env.SPACES_ENDPOINT || `https://${SPACES_REGION}.digitaloceanspaces.com`;

export const SPACES_ENABLED = Boolean(SPACES_BUCKET && process.env.SPACES_KEY && process.env.SPACES_SECRET);
const BLOB_FALLBACK = Boolean(process.env.BLOB_READ_WRITE_TOKEN);

let client: S3Client | null = null;
const s3 = (): S3Client => {
  if (!client) {
    client = new S3Client({
      region: 'us-east-1', // Spaces ignores this; the endpoint picks the region
      endpoint: SPACES_ENDPOINT,
      forcePathStyle: false,
      credentials: { accessKeyId: process.env.SPACES_KEY!, secretAccessKey: process.env.SPACES_SECRET! },
    });
  }
  return client;
};

const isNotFound = (err: any) => err?.name === 'NotFound' || err?.name === 'NoSuchKey' || err?.$metadata?.httpStatusCode === 404;

export type StoredObject = { stream: Readable; size?: number; contentType?: string };

export async function putObject(key: string, body: Buffer, contentType?: string): Promise<void> {
  await s3().send(
    new PutObjectCommand({
      Bucket: SPACES_BUCKET,
      Key: key,
      Body: body,
      ContentType: contentType || 'application/octet-stream',
      ACL: 'private',
    })
  );
}

/** Presigned PUT so the browser can upload large files straight to Spaces. */
export async function presignUpload(key: string, contentType: string, expiresIn = 3600): Promise<string> {
  return getSignedUrl(
    s3(),
    new PutObjectCommand({ Bucket: SPACES_BUCKET, Key: key, ContentType: contentType }),
    { expiresIn }
  );
}

export async function headObject(key: string): Promise<{ size: number; contentType?: string } | null> {
  try {
    const r = await s3().send(new HeadObjectCommand({ Bucket: SPACES_BUCKET, Key: key }));
    return { size: Number(r.ContentLength || 0), contentType: r.ContentType };
  } catch (err) {
    if (!isNotFound(err)) throw err;
  }
  if (BLOB_FALLBACK) {
    const b = await vercelHead(key).catch(() => null);
    if (b) return { size: b.size, contentType: b.contentType };
  }
  return null;
}

export async function getObject(key: string): Promise<StoredObject | null> {
  try {
    const r = await s3().send(new GetObjectCommand({ Bucket: SPACES_BUCKET, Key: key }));
    return { stream: r.Body as Readable, size: r.ContentLength, contentType: r.ContentType };
  } catch (err) {
    if (!isNotFound(err)) throw err;
  }
  if (BLOB_FALLBACK) {
    const b = await vercelGet(key, { access: 'private' }).catch(() => null);
    if (b && b.stream) {
      return { stream: Readable.fromWeb(b.stream as any), size: b.blob?.size, contentType: b.blob?.contentType };
    }
  }
  return null;
}

export async function deleteObject(key: string): Promise<void> {
  await s3().send(new DeleteObjectCommand({ Bucket: SPACES_BUCKET, Key: key }));
  if (BLOB_FALLBACK) await vercelDel(key).catch(() => undefined);
}

export const streamToBuffer = async (stream: Readable): Promise<Buffer> => {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks);
};

// ---------------------------------------------------------------------------
// Keyed object store used by the checklist library and saved workbooks: Spaces in production,
// a local folder in development (so the dev server works without Spaces keys).
// ---------------------------------------------------------------------------

const LOCAL_OBJECT_DIR = path.resolve(__dirname, '../../storage/objects');
const localPath = (key: string) => {
  const p = path.resolve(LOCAL_OBJECT_DIR, key);
  if (!p.startsWith(LOCAL_OBJECT_DIR)) throw new Error('Invalid storage key.');
  return p;
};

export async function storePut(key: string, body: Buffer, contentType?: string): Promise<void> {
  if (SPACES_ENABLED) return putObject(key, body, contentType);
  const p = localPath(key);
  await fs.promises.mkdir(path.dirname(p), { recursive: true });
  await fs.promises.writeFile(p, body);
}

export async function storeGet(key: string): Promise<StoredObject | null> {
  if (SPACES_ENABLED) return getObject(key);
  const p = localPath(key);
  if (!fs.existsSync(p)) return null;
  return { stream: fs.createReadStream(p), size: fs.statSync(p).size };
}

export async function storeDelete(key: string): Promise<void> {
  if (SPACES_ENABLED) return deleteObject(key);
  await fs.promises.rm(localPath(key), { force: true });
}

/** Server-side copy (no download / upload through the app). */
export async function storeCopy(fromKey: string, toKey: string): Promise<void> {
  if (SPACES_ENABLED) {
    await s3().send(
      new CopyObjectCommand({
        Bucket: SPACES_BUCKET,
        Key: toKey,
        CopySource: `${SPACES_BUCKET}/${encodeURI(fromKey)}`,
        ACL: 'private',
      })
    );
    return;
  }
  const to = localPath(toKey);
  await fs.promises.mkdir(path.dirname(to), { recursive: true });
  await fs.promises.copyFile(localPath(fromKey), to);
}

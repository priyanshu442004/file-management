/**
 * One-time copy of every uploaded file from Vercel Blob to DigitalOcean Spaces, under the same key,
 * so database rows (storage_key, /uploads/<key> urls) keep working unchanged.
 *
 * Needs: BLOB_READ_WRITE_TOKEN, SPACES_BUCKET, SPACES_KEY, SPACES_SECRET, SPACES_REGION
 * Run:   npx tsx scripts/migrate-blob-to-spaces.ts   (from the server folder; safe to re-run)
 */
import { list, get } from '@vercel/blob';
import { Readable } from 'stream';
import { S3Client, HeadObjectCommand } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';

const bucket = process.env.SPACES_BUCKET!;
const region = process.env.SPACES_REGION || 'blr1';
if (!process.env.BLOB_READ_WRITE_TOKEN || !bucket || !process.env.SPACES_KEY || !process.env.SPACES_SECRET) {
  console.error('Set BLOB_READ_WRITE_TOKEN, SPACES_BUCKET, SPACES_KEY and SPACES_SECRET first.');
  process.exit(1);
}
const s3 = new S3Client({
  region: 'us-east-1',
  endpoint: process.env.SPACES_ENDPOINT || `https://${region}.digitaloceanspaces.com`,
  credentials: { accessKeyId: process.env.SPACES_KEY!, secretAccessKey: process.env.SPACES_SECRET! },
});

const exists = async (key: string, size: number) => {
  try {
    const h = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return Number(h.ContentLength) === size;
  } catch {
    return false;
  }
};

(async () => {
  let cursor: string | undefined;
  let copied = 0, skipped = 0, failed = 0, bytes = 0;
  do {
    const page = await list({ cursor, limit: 1000 });
    for (const b of page.blobs) {
      try {
        if (await exists(b.pathname, b.size)) {
          skipped++;
          continue;
        }
        const r = await get(b.pathname, { access: 'private' });
        if (!r || !r.stream) throw new Error('empty response');
        await new Upload({
          client: s3,
          params: {
            Bucket: bucket,
            Key: b.pathname,
            Body: Readable.fromWeb(r.stream as any),
            ContentType: r.blob?.contentType || 'application/octet-stream',
            ACL: 'private',
          },
        }).done();
        copied++;
        bytes += b.size;
        console.log(`copied ${b.pathname} (${b.size} B)`);
      } catch (err: any) {
        failed++;
        console.error(`FAILED ${b.pathname}: ${err.message}`);
      }
    }
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  console.log(`\nDone. copied=${copied} (${(bytes / 1048576).toFixed(1)} MB) already-there=${skipped} failed=${failed}`);
  process.exit(failed ? 1 : 0);
})();

import { prisma } from './prisma';

/**
 * Additive, idempotent schema changes applied once per server start.
 * The production database URL is a protected Vercel secret, so new nullable columns are
 * added here instead of with `prisma db push` (which must never run with data loss on the
 * shared database). Every statement uses IF NOT EXISTS and only ever adds.
 */
const STATEMENTS = [
  // Dec 2026 sub-checklist feedback: Assertion column + "Modified Since Reviewed" tracking
  `ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "must_change_password" BOOLEAN NOT NULL DEFAULT false`,
  `ALTER TABLE "sub_checklist_items" ADD COLUMN IF NOT EXISTS "assertion" TEXT`,
  `ALTER TABLE "sub_checklist_items" ADD COLUMN IF NOT EXISTS "reviewed_at" TIMESTAMP(3)`,
  // Working paper attachments on sub checklist points (Dec 2026)
  `ALTER TABLE "attachments" ADD COLUMN IF NOT EXISTS "sub_id" INTEGER`,
  `ALTER TABLE "attachments" ADD COLUMN IF NOT EXISTS "file_size" INTEGER`,
  `ALTER TABLE "attachments" ADD COLUMN IF NOT EXISTS "mime_type" TEXT`,
  `CREATE INDEX IF NOT EXISTS "attachments_sub_id_idx" ON "attachments"("sub_id")`,
  `DO $$ BEGIN
     IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attachments_sub_id_fkey') THEN
       ALTER TABLE "attachments" ADD CONSTRAINT "attachments_sub_id_fkey" FOREIGN KEY ("sub_id")
         REFERENCES "sub_checklist_items"("sub_id") ON DELETE CASCADE ON UPDATE CASCADE;
     END IF;
   END $$`,
];

let ready: Promise<void> | null = null;

export const ensureSchema = (): Promise<void> => {
  if (!ready) {
    ready = (async () => {
      for (const sql of STATEMENTS) await prisma.$executeRawUnsafe(sql);
    })().catch((err) => {
      ready = null; // retry on the next request
      throw err;
    });
  }
  return ready;
};

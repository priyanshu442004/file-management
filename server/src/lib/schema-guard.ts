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
  // Cut / copy / paste of checklist rows (Dec 2026): explicit order and category of a row
  `ALTER TABLE "working_items" ADD COLUMN IF NOT EXISTS "sort_index" DOUBLE PRECISION`,
  `ALTER TABLE "working_items" ADD COLUMN IF NOT EXISTS "display_category" TEXT`,
  // File-based checklists (Statutory Audit / BGJC library): folders and Excel workbooks as points
  `ALTER TABLE "sub_checklist_items" ADD COLUMN IF NOT EXISTS "parent_sub_id" INTEGER`,
  `ALTER TABLE "sub_checklist_items" ADD COLUMN IF NOT EXISTS "item_kind" TEXT NOT NULL DEFAULT 'point'`,
  `ALTER TABLE "sub_checklist_items" ADD COLUMN IF NOT EXISTS "template_id" INTEGER`,
  `ALTER TABLE "sub_checklist_items" ADD COLUMN IF NOT EXISTS "workbook_key" TEXT`,
  `ALTER TABLE "sub_checklist_items" ADD COLUMN IF NOT EXISTS "workbook_updated_at" TIMESTAMP(3)`,
  `ALTER TABLE "sub_checklist_items" ADD COLUMN IF NOT EXISTS "workbook_updated_by" INTEGER`,
  `CREATE INDEX IF NOT EXISTS "sub_checklist_items_parent_sub_id_idx" ON "sub_checklist_items"("parent_sub_id")`,
  `DO $$ BEGIN
     IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sub_checklist_items_parent_sub_id_fkey') THEN
       ALTER TABLE "sub_checklist_items" ADD CONSTRAINT "sub_checklist_items_parent_sub_id_fkey" FOREIGN KEY ("parent_sub_id")
         REFERENCES "sub_checklist_items"("sub_id") ON DELETE CASCADE ON UPDATE CASCADE;
     END IF;
   END $$`,
  `CREATE TABLE IF NOT EXISTS "checklist_files" (
     "file_id" SERIAL PRIMARY KEY,
     "checklist_item_id" INTEGER NOT NULL REFERENCES "checklist_items"("checklist_item_id") ON DELETE CASCADE ON UPDATE CASCADE,
     "parent_id" INTEGER REFERENCES "checklist_files"("file_id") ON DELETE CASCADE ON UPDATE CASCADE,
     "kind" TEXT NOT NULL,
     "name" TEXT NOT NULL,
     "path" TEXT NOT NULL,
     "sort" INTEGER NOT NULL DEFAULT 0,
     "storage_key" TEXT,
     "view_key" TEXT,
     "view_mime" TEXT,
     "mime_type" TEXT,
     "file_size" INTEGER,
     "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
   )`,
  `CREATE INDEX IF NOT EXISTS "checklist_files_checklist_item_id_idx" ON "checklist_files"("checklist_item_id")`,
  `CREATE INDEX IF NOT EXISTS "checklist_files_parent_id_idx" ON "checklist_files"("parent_id")`,
  // Client feedback, 11 Dec 2026 (Agasax pointers): client CIN + business description, audit period,
  // checklist heading layout, rename / hide of checklists and points, Sub-Head and Procedures Performed
  `ALTER TABLE "clients" ADD COLUMN IF NOT EXISTS "cin" TEXT`,
  `ALTER TABLE "clients" ADD COLUMN IF NOT EXISTS "business_description" TEXT`,
  `ALTER TABLE "audit_engagements" ADD COLUMN IF NOT EXISTS "period_from" TIMESTAMP(3)`,
  `ALTER TABLE "audit_engagements" ADD COLUMN IF NOT EXISTS "period_to" TIMESTAMP(3)`,
  `ALTER TABLE "audit_engagements" ADD COLUMN IF NOT EXISTS "checklist_layout" JSONB NOT NULL DEFAULT '[]'`,
  `ALTER TABLE "checklist_items" ADD COLUMN IF NOT EXISTS "kind" TEXT NOT NULL DEFAULT 'item'`,
  `ALTER TABLE "working_items" ADD COLUMN IF NOT EXISTS "custom_title" TEXT`,
  `ALTER TABLE "working_items" ADD COLUMN IF NOT EXISTS "custom_ref" TEXT`,
  `ALTER TABLE "working_items" ADD COLUMN IF NOT EXISTS "is_hidden" BOOLEAN NOT NULL DEFAULT false`,
  `ALTER TABLE "sub_checklist_items" ADD COLUMN IF NOT EXISTS "sub_head" TEXT`,
  `ALTER TABLE "sub_checklist_items" ADD COLUMN IF NOT EXISTS "procedure_performed" TEXT`,
  `ALTER TABLE "sub_checklist_items" ADD COLUMN IF NOT EXISTS "legacy_description" TEXT`,
  `ALTER TABLE "sub_checklist_items" ADD COLUMN IF NOT EXISTS "is_hidden" BOOLEAN NOT NULL DEFAULT false`,
  // Points never use "Started" any more (Dec 2026): legacy values go back to Not Started
  `UPDATE "sub_checklist_items" SET "status" = 'Not Started' WHERE "status" IN ('Started', 'In Progress')`,
];

let ready: Promise<void> | null = null;

export const ensureSchema = (): Promise<void> => {
  if (!ready) {
    ready = (async () => {
      for (const sql of STATEMENTS) await prisma.$executeRawUnsafe(sql);
      // One-time data changes (idempotent). A failure is logged and never blocks the app.
      try {
        const { restructureStatutoryLibrary } = await import('./statutory-restructure');
        const done = await restructureStatutoryLibrary();
        if (done.length) console.log('[schema-guard] Statutory checklist restructured:', done.join('; '));
      } catch (err: any) {
        console.error('[schema-guard] Statutory restructure failed:', err?.message || err);
      }
    })().catch((err) => {
      ready = null; // retry on the next request
      throw err;
    });
  }
  return ready;
};

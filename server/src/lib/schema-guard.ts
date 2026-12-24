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
  // Client feedback, 16 Dec 2026: Excel checklists as tables (rows of the sheet become columns),
  // files on table cells with an editable working copy, and the trial balance import
  `CREATE TABLE IF NOT EXISTS "checklist_tables" (
     "table_id" SERIAL PRIMARY KEY,
     "sub_id" INTEGER NOT NULL REFERENCES "sub_checklist_items"("sub_id") ON DELETE CASCADE ON UPDATE CASCADE,
     "sort" INTEGER NOT NULL DEFAULT 0,
     "name" TEXT NOT NULL,
     "intro" JSONB NOT NULL DEFAULT '[]',
     "columns" JSONB NOT NULL DEFAULT '[]',
     "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
   )`,
  `CREATE INDEX IF NOT EXISTS "checklist_tables_sub_id_idx" ON "checklist_tables"("sub_id")`,
  `CREATE TABLE IF NOT EXISTS "checklist_table_rows" (
     "row_id" SERIAL PRIMARY KEY,
     "table_id" INTEGER NOT NULL REFERENCES "checklist_tables"("table_id") ON DELETE CASCADE ON UPDATE CASCADE,
     "sort" DOUBLE PRECISION NOT NULL DEFAULT 0,
     "cells" JSONB NOT NULL DEFAULT '{}',
     "created_by" INTEGER,
     "updated_by" INTEGER,
     "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
     "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
   )`,
  `CREATE INDEX IF NOT EXISTS "checklist_table_rows_table_id_idx" ON "checklist_table_rows"("table_id")`,
  `ALTER TABLE "attachments" ADD COLUMN IF NOT EXISTS "table_row_id" INTEGER`,
  `ALTER TABLE "attachments" ADD COLUMN IF NOT EXISTS "cell_key" TEXT`,
  `ALTER TABLE "attachments" ADD COLUMN IF NOT EXISTS "work_key" TEXT`,
  `ALTER TABLE "attachments" ADD COLUMN IF NOT EXISTS "work_updated_at" TIMESTAMP(3)`,
  `CREATE INDEX IF NOT EXISTS "attachments_table_row_id_idx" ON "attachments"("table_row_id")`,
  `DO $$ BEGIN
     IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attachments_table_row_id_fkey') THEN
       ALTER TABLE "attachments" ADD CONSTRAINT "attachments_table_row_id_fkey" FOREIGN KEY ("table_row_id")
         REFERENCES "checklist_table_rows"("row_id") ON DELETE CASCADE ON UPDATE CASCADE;
     END IF;
   END $$`,
  `CREATE TABLE IF NOT EXISTS "trial_balance_imports" (
     "engagement_id" INTEGER PRIMARY KEY REFERENCES "audit_engagements"("engagement_id") ON DELETE CASCADE ON UPDATE CASCADE,
     "file_name" TEXT NOT NULL,
     "cur_label" TEXT NOT NULL,
     "prev_label" TEXT NOT NULL,
     "mapping" JSONB NOT NULL DEFAULT '{}',
     "imported_by" INTEGER,
     "imported_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
   )`,
  `CREATE TABLE IF NOT EXISTS "trial_balance_lines" (
     "line_id" SERIAL PRIMARY KEY,
     "engagement_id" INTEGER NOT NULL REFERENCES "audit_engagements"("engagement_id") ON DELETE CASCADE ON UPDATE CASCADE,
     "working_id" INTEGER REFERENCES "working_items"("working_id") ON DELETE SET NULL ON UPDATE CASCADE,
     "sort" INTEGER NOT NULL DEFAULT 0,
     "gl_code" TEXT,
     "gl_description" TEXT,
     "sch" TEXT,
     "group_name" TEXT,
     "sub_group" TEXT,
     "amount_cur" DOUBLE PRECISION,
     "amount_prev" DOUBLE PRECISION
   )`,
  `CREATE INDEX IF NOT EXISTS "trial_balance_lines_engagement_id_idx" ON "trial_balance_lines"("engagement_id")`,
  `CREATE INDEX IF NOT EXISTS "trial_balance_lines_working_id_idx" ON "trial_balance_lines"("working_id")`,
  // Client feedback, 24 Dec 2026: where each action came from, pages the app keeps up to date from the
  // trial balance, and every trial balance uploaded so far (so it can be used again)
  `ALTER TABLE "audit_activity_logs" ADD COLUMN IF NOT EXISTS "ip_address" TEXT`,
  `ALTER TABLE "audit_activity_logs" ADD COLUMN IF NOT EXISTS "location" TEXT`,
  `ALTER TABLE "audit_activity_logs" ADD COLUMN IF NOT EXISTS "location_source" TEXT`,
  `ALTER TABLE "audit_activity_logs" ADD COLUMN IF NOT EXISTS "latitude" DOUBLE PRECISION`,
  `ALTER TABLE "audit_activity_logs" ADD COLUMN IF NOT EXISTS "longitude" DOUBLE PRECISION`,
  `ALTER TABLE "checklist_tables" ADD COLUMN IF NOT EXISTS "meta" JSONB NOT NULL DEFAULT '{}'`,
  `CREATE TABLE IF NOT EXISTS "trial_balance_files" (
     "file_id" SERIAL PRIMARY KEY,
     "engagement_id" INTEGER REFERENCES "audit_engagements"("engagement_id") ON DELETE SET NULL ON UPDATE CASCADE,
     "client_id" INTEGER REFERENCES "clients"("client_id") ON DELETE SET NULL ON UPDATE CASCADE,
     "file_name" TEXT NOT NULL,
     "cur_label" TEXT NOT NULL,
     "prev_label" TEXT NOT NULL,
     "lines" JSONB NOT NULL DEFAULT '[]',
     "line_count" INTEGER NOT NULL DEFAULT 0,
     "total_cur" DOUBLE PRECISION,
     "total_prev" DOUBLE PRECISION,
     "checksum" TEXT NOT NULL,
     "uploaded_by" INTEGER,
     "uploaded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
   )`,
  `CREATE INDEX IF NOT EXISTS "trial_balance_files_client_id_idx" ON "trial_balance_files"("client_id")`,
  `ALTER TABLE "trial_balance_imports" ADD COLUMN IF NOT EXISTS "file_id" INTEGER`,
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
        const { keepExistingTrialBalances } = await import('../controllers/trial-balance.controller');
        await keepExistingTrialBalances();
      } catch (err: any) {
        console.error('[schema-guard] Trial balance history failed:', err?.message || err);
      }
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

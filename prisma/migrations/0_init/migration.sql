-- CreateTable
CREATE TABLE "users" (
    "user_id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "auth_provider" TEXT NOT NULL DEFAULT 'local',
    "login_id" TEXT NOT NULL,
    "google_id" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "clients" (
    "client_id" SERIAL NOT NULL,
    "client_name" TEXT NOT NULL,
    "contact_person" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "address" TEXT,
    "contact_details" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "clients_pkey" PRIMARY KEY ("client_id")
);

-- CreateTable
CREATE TABLE "audit_types" (
    "audit_type_id" SERIAL NOT NULL,
    "audit_name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_types_pkey" PRIMARY KEY ("audit_type_id")
);

-- CreateTable
CREATE TABLE "checklist_items" (
    "checklist_item_id" SERIAL NOT NULL,
    "audit_type_id" INTEGER NOT NULL,
    "item_ref" TEXT NOT NULL,
    "phase_category" TEXT NOT NULL,
    "procedure" TEXT NOT NULL,
    "accounting_reference" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "checklist_items_pkey" PRIMARY KEY ("checklist_item_id")
);

-- CreateTable
CREATE TABLE "audit_engagements" (
    "engagement_id" SERIAL NOT NULL,
    "client_id" INTEGER NOT NULL,
    "audit_type_id" INTEGER NOT NULL,
    "created_by" INTEGER NOT NULL,
    "start_date" TIMESTAMP(3) NOT NULL,
    "end_date" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Active',
    "udin" TEXT,
    "udin_signoff_date" TIMESTAMP(3),
    "udin_partner_notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_engagements_pkey" PRIMARY KEY ("engagement_id")
);

-- CreateTable
CREATE TABLE "engagement_team" (
    "engagement_team_id" SERIAL NOT NULL,
    "engagement_id" INTEGER NOT NULL,
    "user_id" INTEGER NOT NULL,
    "assigned_role" TEXT NOT NULL,
    "assigned_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "engagement_team_pkey" PRIMARY KEY ("engagement_team_id")
);

-- CreateTable
CREATE TABLE "working_items" (
    "working_id" SERIAL NOT NULL,
    "engagement_id" INTEGER NOT NULL,
    "checklist_item_id" INTEGER NOT NULL,
    "performed_by" INTEGER NOT NULL,
    "reviewed_by" INTEGER,
    "accounting_reference_snapshot" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Not Started',
    "observations_remarks" TEXT,
    "working_paper_ref" TEXT,
    "submitted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "working_items_pkey" PRIMARY KEY ("working_id")
);

-- CreateTable
CREATE TABLE "attachments" (
    "attachment_id" SERIAL NOT NULL,
    "working_id" INTEGER NOT NULL,
    "uploaded_by" INTEGER NOT NULL,
    "file_name" TEXT NOT NULL,
    "file_url" TEXT NOT NULL,
    "storage_key" TEXT NOT NULL,
    "uploaded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attachments_pkey" PRIMARY KEY ("attachment_id")
);

-- CreateTable
CREATE TABLE "working_item_submissions" (
    "submission_id" SERIAL NOT NULL,
    "working_id" INTEGER NOT NULL,
    "submitted_by" INTEGER NOT NULL,
    "submitted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "submission_notes" TEXT,

    CONSTRAINT "working_item_submissions_pkey" PRIMARY KEY ("submission_id")
);

-- CreateTable
CREATE TABLE "working_item_reviews" (
    "review_id" SERIAL NOT NULL,
    "working_id" INTEGER NOT NULL,
    "reviewer_id" INTEGER NOT NULL,
    "decision" TEXT NOT NULL,
    "review_comments" TEXT NOT NULL,
    "reviewed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "working_item_reviews_pkey" PRIMARY KEY ("review_id")
);

-- CreateTable
CREATE TABLE "additional_activities" (
    "activity_id" SERIAL NOT NULL,
    "engagement_id" INTEGER,
    "activity_name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'task',
    "status" TEXT NOT NULL DEFAULT 'Pending',
    "assigned_to" INTEGER,
    "completed_at" TIMESTAMP(3),

    CONSTRAINT "additional_activities_pkey" PRIMARY KEY ("activity_id")
);

-- CreateTable
CREATE TABLE "audit_activity_logs" (
    "log_id" SERIAL NOT NULL,
    "actor_id" INTEGER NOT NULL,
    "action" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" INTEGER NOT NULL,
    "details" TEXT,
    "timestamp" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_activity_logs_pkey" PRIMARY KEY ("log_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "engagement_team_engagement_id_user_id_key" ON "engagement_team"("engagement_id", "user_id");

-- AddForeignKey
ALTER TABLE "checklist_items" ADD CONSTRAINT "checklist_items_audit_type_id_fkey" FOREIGN KEY ("audit_type_id") REFERENCES "audit_types"("audit_type_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_engagements" ADD CONSTRAINT "audit_engagements_audit_type_id_fkey" FOREIGN KEY ("audit_type_id") REFERENCES "audit_types"("audit_type_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_engagements" ADD CONSTRAINT "audit_engagements_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("client_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_engagements" ADD CONSTRAINT "audit_engagements_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "engagement_team" ADD CONSTRAINT "engagement_team_engagement_id_fkey" FOREIGN KEY ("engagement_id") REFERENCES "audit_engagements"("engagement_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "engagement_team" ADD CONSTRAINT "engagement_team_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "working_items" ADD CONSTRAINT "working_items_checklist_item_id_fkey" FOREIGN KEY ("checklist_item_id") REFERENCES "checklist_items"("checklist_item_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "working_items" ADD CONSTRAINT "working_items_engagement_id_fkey" FOREIGN KEY ("engagement_id") REFERENCES "audit_engagements"("engagement_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "working_items" ADD CONSTRAINT "working_items_performed_by_fkey" FOREIGN KEY ("performed_by") REFERENCES "users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "working_items" ADD CONSTRAINT "working_items_reviewed_by_fkey" FOREIGN KEY ("reviewed_by") REFERENCES "users"("user_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_uploaded_by_fkey" FOREIGN KEY ("uploaded_by") REFERENCES "users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_working_id_fkey" FOREIGN KEY ("working_id") REFERENCES "working_items"("working_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "working_item_submissions" ADD CONSTRAINT "working_item_submissions_submitted_by_fkey" FOREIGN KEY ("submitted_by") REFERENCES "users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "working_item_submissions" ADD CONSTRAINT "working_item_submissions_working_id_fkey" FOREIGN KEY ("working_id") REFERENCES "working_items"("working_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "working_item_reviews" ADD CONSTRAINT "working_item_reviews_reviewer_id_fkey" FOREIGN KEY ("reviewer_id") REFERENCES "users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "working_item_reviews" ADD CONSTRAINT "working_item_reviews_working_id_fkey" FOREIGN KEY ("working_id") REFERENCES "working_items"("working_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "additional_activities" ADD CONSTRAINT "additional_activities_assigned_to_fkey" FOREIGN KEY ("assigned_to") REFERENCES "users"("user_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "additional_activities" ADD CONSTRAINT "additional_activities_engagement_id_fkey" FOREIGN KEY ("engagement_id") REFERENCES "audit_engagements"("engagement_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_activity_logs" ADD CONSTRAINT "audit_activity_logs_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;


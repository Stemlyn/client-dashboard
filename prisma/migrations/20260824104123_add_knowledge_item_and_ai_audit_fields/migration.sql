-- AlterTable
ALTER TABLE "email_messages" ADD COLUMN "ai_confidence" REAL;
ALTER TABLE "email_messages" ADD COLUMN "ai_knowledge_ids" JSONB;
ALTER TABLE "email_messages" ADD COLUMN "ai_model" TEXT;
ALTER TABLE "email_messages" ADD COLUMN "ai_policy_version" TEXT;
ALTER TABLE "email_messages" ADD COLUMN "author_type" TEXT;

-- CreateTable
CREATE TABLE "knowledge_items" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "source" TEXT,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 1,
    "last_reviewed_at" DATETIME,
    "approved_by" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "knowledge_items_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "knowledge_items_tenant_id_status_idx" ON "knowledge_items"("tenant_id", "status");

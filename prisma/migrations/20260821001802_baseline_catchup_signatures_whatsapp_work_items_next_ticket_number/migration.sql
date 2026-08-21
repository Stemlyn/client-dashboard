-- AlterTable
ALTER TABLE "email_messages" ADD COLUMN "delivery_status" TEXT;
ALTER TABLE "email_messages" ADD COLUMN "external_message_id" TEXT;

-- CreateTable
CREATE TABLE "signatures" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "user_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "html" TEXT NOT NULL,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "signatures_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "work_item_activities" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "email_event_id" TEXT NOT NULL,
    "actor_user_id" TEXT,
    "actor_name" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "from_value" TEXT,
    "to_value" TEXT,
    "reason" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "work_item_activities_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "work_item_activities_email_event_id_fkey" FOREIGN KEY ("email_event_id") REFERENCES "email_events" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "whatsapp_connections" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "display_name" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "purpose" TEXT,
    "last_error" TEXT,
    "last_synced_at" DATETIME,
    "phone_number_id" TEXT NOT NULL,
    "display_phone_number" TEXT NOT NULL,
    "waba_id" TEXT,
    "access_token_encrypted" TEXT NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "whatsapp_connections_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_email_attachments" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "email_message_id" TEXT,
    "email_event_id" TEXT,
    "filename" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "storage_key" TEXT NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "email_attachments_email_message_id_fkey" FOREIGN KEY ("email_message_id") REFERENCES "email_messages" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "email_attachments_email_event_id_fkey" FOREIGN KEY ("email_event_id") REFERENCES "email_events" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_email_attachments" ("content_type", "created_at", "email_message_id", "filename", "id", "size", "storage_key") SELECT "content_type", "created_at", "email_message_id", "filename", "id", "size", "storage_key" FROM "email_attachments";
DROP TABLE "email_attachments";
ALTER TABLE "new_email_attachments" RENAME TO "email_attachments";
CREATE INDEX "email_attachments_email_message_id_idx" ON "email_attachments"("email_message_id");
CREATE INDEX "email_attachments_email_event_id_idx" ON "email_attachments"("email_event_id");
CREATE TABLE "new_email_events" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "department_id" TEXT,
    "external_message_id" TEXT NOT NULL,
    "external_thread_id" TEXT NOT NULL,
    "current_state" TEXT NOT NULL DEFAULT 'queued',
    "intent" TEXT,
    "priority" TEXT DEFAULT 'medium',
    "handled_by" TEXT DEFAULT 'ai',
    "assigned_user_id" TEXT,
    "subject" TEXT,
    "summary" TEXT,
    "sentiment_score" REAL,
    "metadata" JSONB,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    "source" TEXT DEFAULT 'email',
    "channel" TEXT NOT NULL DEFAULT 'EMAIL',
    "content" TEXT,
    "content_html" TEXT,
    "from_address" TEXT,
    "from_name" TEXT,
    "sla_deadline" DATETIME,
    "escalation_reason" TEXT,
    "failure_reason" TEXT,
    "pending_resolution" BOOLEAN NOT NULL DEFAULT false,
    "resolution_expected" TEXT,
    "pending_by" TEXT,
    "pending_since" DATETIME,
    "evidence_message_id" TEXT,
    "ticket_number" INTEGER,
    "category" TEXT,
    "sla_override_status" TEXT,
    "sla_override_reason" TEXT,
    "sla_override_by" TEXT,
    "sla_override_at" DATETIME,
    CONSTRAINT "email_events_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "email_events_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "email_events_assigned_user_id_fkey" FOREIGN KEY ("assigned_user_id") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_email_events" ("assigned_user_id", "content", "content_html", "created_at", "current_state", "department_id", "escalation_reason", "evidence_message_id", "external_message_id", "external_thread_id", "failure_reason", "from_address", "from_name", "handled_by", "id", "intent", "metadata", "pending_by", "pending_resolution", "pending_since", "priority", "resolution_expected", "sentiment_score", "sla_deadline", "source", "subject", "summary", "tenant_id", "updated_at") SELECT "assigned_user_id", "content", "content_html", "created_at", "current_state", "department_id", "escalation_reason", "evidence_message_id", "external_message_id", "external_thread_id", "failure_reason", "from_address", "from_name", "handled_by", "id", "intent", "metadata", "pending_by", "pending_resolution", "pending_since", "priority", "resolution_expected", "sentiment_score", "sla_deadline", "source", "subject", "summary", "tenant_id", "updated_at" FROM "email_events";
DROP TABLE "email_events";
ALTER TABLE "new_email_events" RENAME TO "email_events";
CREATE INDEX "email_events_tenant_id_idx" ON "email_events"("tenant_id");
CREATE INDEX "email_events_department_id_idx" ON "email_events"("department_id");
CREATE INDEX "email_events_assigned_user_id_idx" ON "email_events"("assigned_user_id");
CREATE INDEX "email_events_current_state_idx" ON "email_events"("current_state");
CREATE INDEX "email_events_created_at_idx" ON "email_events"("created_at");
CREATE INDEX "email_events_channel_idx" ON "email_events"("channel");
CREATE UNIQUE INDEX "email_events_tenant_id_external_message_id_key" ON "email_events"("tenant_id", "external_message_id");
CREATE UNIQUE INDEX "email_events_tenant_id_ticket_number_key" ON "email_events"("tenant_id", "ticket_number");
CREATE TABLE "new_tenants" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "next_ticket_number" INTEGER NOT NULL DEFAULT 1001
);
INSERT INTO "new_tenants" ("created_at", "id", "name") SELECT "created_at", "id", "name" FROM "tenants";
DROP TABLE "tenants";
ALTER TABLE "new_tenants" RENAME TO "tenants";
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "signatures_user_id_idx" ON "signatures"("user_id");

-- CreateIndex
CREATE INDEX "work_item_activities_email_event_id_idx" ON "work_item_activities"("email_event_id");

-- CreateIndex
CREATE INDEX "work_item_activities_tenant_id_idx" ON "work_item_activities"("tenant_id");

-- CreateIndex
CREATE INDEX "whatsapp_connections_tenant_id_idx" ON "whatsapp_connections"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_connections_tenant_id_phone_number_id_key" ON "whatsapp_connections"("tenant_id", "phone_number_id");

-- CreateIndex
CREATE UNIQUE INDEX "email_messages_email_event_id_external_message_id_key" ON "email_messages"("email_event_id", "external_message_id");


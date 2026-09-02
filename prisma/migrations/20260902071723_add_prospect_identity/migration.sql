-- CreateTable
CREATE TABLE "prospects" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "email" TEXT,
    "phone" TEXT,
    "name" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "prospects_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "prospect_conversations" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "prospect_id" TEXT NOT NULL,
    "email_event_id" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "prospect_conversations_prospect_id_fkey" FOREIGN KEY ("prospect_id") REFERENCES "prospects" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "prospect_conversations_email_event_id_fkey" FOREIGN KEY ("email_event_id") REFERENCES "email_events" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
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
    "prospect_id" TEXT,
    CONSTRAINT "email_events_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "email_events_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "email_events_assigned_user_id_fkey" FOREIGN KEY ("assigned_user_id") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "email_events_prospect_id_fkey" FOREIGN KEY ("prospect_id") REFERENCES "prospects" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_email_events" ("assigned_user_id", "category", "channel", "content", "content_html", "created_at", "current_state", "department_id", "escalation_reason", "evidence_message_id", "external_message_id", "external_thread_id", "failure_reason", "from_address", "from_name", "handled_by", "id", "intent", "metadata", "pending_by", "pending_resolution", "pending_since", "priority", "resolution_expected", "sentiment_score", "sla_deadline", "sla_override_at", "sla_override_by", "sla_override_reason", "sla_override_status", "source", "subject", "summary", "tenant_id", "ticket_number", "updated_at") SELECT "assigned_user_id", "category", "channel", "content", "content_html", "created_at", "current_state", "department_id", "escalation_reason", "evidence_message_id", "external_message_id", "external_thread_id", "failure_reason", "from_address", "from_name", "handled_by", "id", "intent", "metadata", "pending_by", "pending_resolution", "pending_since", "priority", "resolution_expected", "sentiment_score", "sla_deadline", "sla_override_at", "sla_override_by", "sla_override_reason", "sla_override_status", "source", "subject", "summary", "tenant_id", "ticket_number", "updated_at" FROM "email_events";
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
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "prospects_tenant_id_email_idx" ON "prospects"("tenant_id", "email");

-- CreateIndex
CREATE INDEX "prospects_tenant_id_phone_idx" ON "prospects"("tenant_id", "phone");

-- CreateIndex
CREATE UNIQUE INDEX "prospect_conversations_email_event_id_key" ON "prospect_conversations"("email_event_id");

-- CreateIndex
CREATE INDEX "prospect_conversations_prospect_id_idx" ON "prospect_conversations"("prospect_id");

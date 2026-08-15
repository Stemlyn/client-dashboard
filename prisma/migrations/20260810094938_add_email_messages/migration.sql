-- CreateTable
CREATE TABLE "email_messages" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "email_event_id" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "to_addresses" TEXT,
    "cc_addresses" TEXT,
    "bcc_addresses" TEXT,
    "subject" TEXT,
    "body_text" TEXT,
    "body_html" TEXT,
    "sent_at" DATETIME,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "email_messages_email_event_id_fkey" FOREIGN KEY ("email_event_id") REFERENCES "email_events" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "email_messages_email_event_id_idx" ON "email_messages"("email_event_id");

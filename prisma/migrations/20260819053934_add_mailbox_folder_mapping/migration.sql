-- CreateTable
CREATE TABLE "mailbox_folder_mappings" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "email_connection_id" TEXT NOT NULL,
    "folder_path" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "last_synced_uid" INTEGER,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "mailbox_folder_mappings_email_connection_id_fkey" FOREIGN KEY ("email_connection_id") REFERENCES "email_connections" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "mailbox_folder_mappings_email_connection_id_idx" ON "mailbox_folder_mappings"("email_connection_id");

-- CreateIndex
CREATE UNIQUE INDEX "mailbox_folder_mappings_email_connection_id_folder_path_key" ON "mailbox_folder_mappings"("email_connection_id", "folder_path");

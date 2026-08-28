-- CreateTable
CREATE TABLE "microsoft_app_registrations" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "azure_tenant_id" TEXT NOT NULL,
    "client_id" TEXT NOT NULL,
    "client_secret_encrypted" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "last_error" TEXT,
    "last_verified_at" DATETIME,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "microsoft_app_registrations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_email_connections" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "email_address" TEXT NOT NULL,
    "display_name" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "purpose" TEXT,
    "last_error" TEXT,
    "last_synced_at" DATETIME,
    "last_synced_uid" INTEGER,
    "auth_type" TEXT NOT NULL DEFAULT 'IMAP_SMTP',
    "graph_delta_link" TEXT,
    "imap_host" TEXT,
    "imap_port" INTEGER,
    "imap_encryption" TEXT,
    "imap_username" TEXT,
    "imap_password_encrypted" TEXT,
    "smtp_host" TEXT,
    "smtp_port" INTEGER,
    "smtp_encryption" TEXT,
    "smtp_username" TEXT,
    "smtp_password_encrypted" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "email_connections_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_email_connections" ("created_at", "display_name", "email_address", "id", "imap_encryption", "imap_host", "imap_password_encrypted", "imap_port", "imap_username", "last_error", "last_synced_at", "last_synced_uid", "purpose", "smtp_encryption", "smtp_host", "smtp_password_encrypted", "smtp_port", "smtp_username", "status", "tenant_id", "updated_at") SELECT "created_at", "display_name", "email_address", "id", "imap_encryption", "imap_host", "imap_password_encrypted", "imap_port", "imap_username", "last_error", "last_synced_at", "last_synced_uid", "purpose", "smtp_encryption", "smtp_host", "smtp_password_encrypted", "smtp_port", "smtp_username", "status", "tenant_id", "updated_at" FROM "email_connections";
DROP TABLE "email_connections";
ALTER TABLE "new_email_connections" RENAME TO "email_connections";
CREATE INDEX "email_connections_tenant_id_idx" ON "email_connections"("tenant_id");
CREATE UNIQUE INDEX "email_connections_tenant_id_email_address_key" ON "email_connections"("tenant_id", "email_address");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE UNIQUE INDEX "microsoft_app_registrations_tenant_id_key" ON "microsoft_app_registrations"("tenant_id");

-- CreateTable
CREATE TABLE "email_connections" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "email_address" TEXT NOT NULL,
    "display_name" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "last_error" TEXT,
    "last_synced_at" DATETIME,
    "imap_host" TEXT NOT NULL,
    "imap_port" INTEGER NOT NULL,
    "imap_encryption" TEXT NOT NULL,
    "imap_username" TEXT NOT NULL,
    "imap_password_encrypted" TEXT NOT NULL,
    "smtp_host" TEXT NOT NULL,
    "smtp_port" INTEGER NOT NULL,
    "smtp_encryption" TEXT NOT NULL,
    "smtp_username" TEXT NOT NULL,
    "smtp_password_encrypted" TEXT NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "email_connections_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "email_connections_tenant_id_idx" ON "email_connections"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "email_connections_tenant_id_email_address_key" ON "email_connections"("tenant_id", "email_address");

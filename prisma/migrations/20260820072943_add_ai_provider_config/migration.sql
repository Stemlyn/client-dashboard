-- CreateTable
CREATE TABLE "ai_provider_configs" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "provider_name" TEXT NOT NULL,
    "encrypted_api_key" TEXT,
    "api_host" TEXT,
    "model_name" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT false,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "ai_provider_configs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "ai_provider_configs_tenant_id_idx" ON "ai_provider_configs"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_provider_configs_tenant_id_provider_name_key" ON "ai_provider_configs"("tenant_id", "provider_name");

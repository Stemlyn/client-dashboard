-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_users" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "email" TEXT NOT NULL,
    "full_name" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "tenant_id" TEXT,
    "department_id" TEXT,
    "signature_html" TEXT,
    "signature_auto_new" BOOLEAN NOT NULL DEFAULT false,
    "signature_auto_reply" BOOLEAN NOT NULL DEFAULT false,
    "recovery_email" TEXT,
    "recovery_email_verified" BOOLEAN NOT NULL DEFAULT false,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "users_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "users_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_users" ("id", "email", "full_name", "role", "password_hash", "tenant_id", "department_id", "signature_html", "signature_auto_new", "signature_auto_reply", "recovery_email", "recovery_email_verified", "created_at", "updated_at")
SELECT
  "id", "email", "full_name",
  CASE "role"
    WHEN 'admin' THEN 'ORG_ADMIN'
    WHEN 'manager' THEN 'DEPT_LEAD'
    WHEN 'agent' THEN 'DEPT_AGENT'
    ELSE "role"
  END,
  COALESCE((SELECT "password" FROM "temp_auth_users" WHERE "temp_auth_users"."email" = "users"."email"), '$2b$00$MIGRATION-BACKFILL-PLACEHOLDER-NO-CREDENTIALS'),
  "tenant_id", "department_id", "signature_html", "signature_auto_new", "signature_auto_reply",
  "recovery_email", "recovery_email_verified", "created_at", "updated_at"
FROM "users";
DROP TABLE "users";
ALTER TABLE "new_users" RENAME TO "users";
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");
CREATE INDEX "users_role_idx" ON "users"("role");
CREATE INDEX "users_tenant_id_idx" ON "users"("tenant_id");
CREATE INDEX "users_department_id_idx" ON "users"("department_id");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- DropIndex
DROP INDEX "temp_auth_users_email_key";

-- DropTable
PRAGMA foreign_keys=off;
DROP TABLE "temp_auth_users";
PRAGMA foreign_keys=on;

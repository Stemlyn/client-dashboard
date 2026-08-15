-- AlterTable
ALTER TABLE "email_connections" ADD COLUMN "purpose" TEXT;

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_verification_codes" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "user_id" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "target" TEXT,
    "code_hash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expires_at" DATETIME NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "verification_codes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_verification_codes" ("code_hash", "created_at", "expires_at", "id", "purpose", "target", "user_id") SELECT "code_hash", "created_at", "expires_at", "id", "purpose", "target", "user_id" FROM "verification_codes";
DROP TABLE "verification_codes";
ALTER TABLE "new_verification_codes" RENAME TO "verification_codes";
CREATE INDEX "verification_codes_user_id_idx" ON "verification_codes"("user_id");
CREATE INDEX "verification_codes_purpose_idx" ON "verification_codes"("purpose");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

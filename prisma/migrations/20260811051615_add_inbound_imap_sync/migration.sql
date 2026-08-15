-- AlterTable
ALTER TABLE "email_connections" ADD COLUMN "last_synced_uid" INTEGER;

-- AlterTable
ALTER TABLE "email_events" ADD COLUMN "from_address" TEXT;
ALTER TABLE "email_events" ADD COLUMN "from_name" TEXT;

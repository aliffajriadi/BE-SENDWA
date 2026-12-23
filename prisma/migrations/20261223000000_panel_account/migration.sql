-- User panel web: login sendiri, WhatsApp sendiri, command & tabel sendiri
CREATE TABLE "accounts" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "username" TEXT NOT NULL,
    "password" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
CREATE UNIQUE INDEX "accounts_username_key" ON "accounts"("username");

-- '' = milik admin (data lama)
ALTER TABLE "custom_commands" ADD COLUMN "account_id" TEXT NOT NULL DEFAULT '';
DROP INDEX "custom_commands_trigger_key";
CREATE UNIQUE INDEX "custom_commands_account_id_trigger_key" ON "custom_commands"("account_id", "trigger");

ALTER TABLE "custom_rows" ADD COLUMN "account_id" TEXT NOT NULL DEFAULT '';
DROP INDEX "custom_rows_table_idx";
CREATE INDEX "custom_rows_account_id_table_idx" ON "custom_rows"("account_id", "table");

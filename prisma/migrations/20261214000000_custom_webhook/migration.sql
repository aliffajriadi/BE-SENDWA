-- Custom command: trigger webhook
ALTER TABLE "custom_commands" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'chat';
ALTER TABLE "custom_commands" ADD COLUMN "hook_token" TEXT;
ALTER TABLE "custom_commands" ADD COLUMN "hook_secret" TEXT;
CREATE UNIQUE INDEX "custom_commands_hook_token_key" ON "custom_commands"("hook_token");

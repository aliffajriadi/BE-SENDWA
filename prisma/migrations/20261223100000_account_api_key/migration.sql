-- API kirim pesan lewat WhatsApp milik user panel
ALTER TABLE "accounts" ADD COLUMN "api_key" TEXT;
CREATE INDEX "accounts_api_key_idx" ON "accounts"("api_key");

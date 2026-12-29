-- Folder untuk mengelompokkan command di dashboard, '' = tanpa folder
ALTER TABLE "custom_commands" ADD COLUMN "folder" TEXT NOT NULL DEFAULT '';

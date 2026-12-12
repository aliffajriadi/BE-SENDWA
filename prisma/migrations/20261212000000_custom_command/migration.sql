-- CreateTable
CREATE TABLE "custom_commands" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "trigger" TEXT NOT NULL,
    "params" TEXT NOT NULL DEFAULT '',
    "description" TEXT,
    "usage" TEXT,
    "cost" INTEGER NOT NULL DEFAULT 0,
    "owner_only" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "steps" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "custom_commands_trigger_key" ON "custom_commands"("trigger");

-- CreateTable
CREATE TABLE "AiFailure" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "jiraKey" TEXT NOT NULL,
    "failCount" INTEGER NOT NULL DEFAULT 1,
    "lastError" TEXT NOT NULL DEFAULT '',
    "lastAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiFailure_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AiFailure_kind_jiraKey_key" ON "AiFailure"("kind", "jiraKey");

-- CreateIndex
CREATE INDEX "AiFailure_kind_nextAttemptAt_idx" ON "AiFailure"("kind", "nextAttemptAt");

-- AddForeignKey
ALTER TABLE "AiFailure" ADD CONSTRAINT "AiFailure_jiraKey_fkey" FOREIGN KEY ("jiraKey") REFERENCES "IssueCache"("jiraKey") ON DELETE CASCADE ON UPDATE CASCADE;

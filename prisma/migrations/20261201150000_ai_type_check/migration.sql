-- CreateTable
CREATE TABLE "AiTypeCheck" (
    "id" TEXT NOT NULL,
    "jiraKey" TEXT NOT NULL,
    "claimedArea" TEXT NOT NULL,
    "actualArea" TEXT NOT NULL,
    "confidence" DOUBLE PRECISION NOT NULL,
    "mismatch" BOOLEAN NOT NULL,
    "reasoning" TEXT NOT NULL DEFAULT '',
    "model" TEXT NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notifiedAt" TIMESTAMP(3),

    CONSTRAINT "AiTypeCheck_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AiTypeCheck_jiraKey_key" ON "AiTypeCheck"("jiraKey");

-- CreateIndex
CREATE INDEX "AiTypeCheck_mismatch_checkedAt_idx" ON "AiTypeCheck"("mismatch", "checkedAt");

-- AddForeignKey
ALTER TABLE "AiTypeCheck" ADD CONSTRAINT "AiTypeCheck_jiraKey_fkey" FOREIGN KEY ("jiraKey") REFERENCES "IssueCache"("jiraKey") ON DELETE CASCADE ON UPDATE CASCADE;

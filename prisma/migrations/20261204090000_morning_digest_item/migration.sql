-- CreateTable
CREATE TABLE "MorningDigestItem" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "section" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "eventKey" TEXT NOT NULL,
    "severity" TEXT NOT NULL DEFAULT 'info',
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL DEFAULT '',
    "link" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),

    CONSTRAINT "MorningDigestItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MorningDigestItem_userId_eventKey_key" ON "MorningDigestItem"("userId", "eventKey");

-- CreateIndex
CREATE INDEX "MorningDigestItem_sentAt_userId_idx" ON "MorningDigestItem"("sentAt", "userId");

-- AddForeignKey
ALTER TABLE "MorningDigestItem" ADD CONSTRAINT "MorningDigestItem_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

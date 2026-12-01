-- AlterTable
ALTER TABLE "IssueCache" ADD COLUMN "remainingEstimateSeconds" INTEGER;

-- CreateTable
CREATE TABLE "Worklog" (
    "id" TEXT NOT NULL,
    "jiraKey" TEXT NOT NULL,
    "projectKey" TEXT NOT NULL,
    "authorJira" TEXT NOT NULL,
    "userId" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "workDate" TEXT NOT NULL,
    "timeSpentSeconds" INTEGER NOT NULL,
    "comment" TEXT NOT NULL DEFAULT '',
    "createdAtJira" TIMESTAMP(3) NOT NULL,
    "updatedAtJira" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "source" TEXT NOT NULL DEFAULT 'sync',
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Worklog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorklogRequest" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "jiraKey" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "timeSpentSeconds" INTEGER NOT NULL,
    "comment" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "reviewerId" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "jiraWorklogId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorklogRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeaveDay" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "half" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "LeaveDay_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Holiday" (
    "date" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "Holiday_pkey" PRIMARY KEY ("date")
);

-- CreateTable
CREATE TABLE "SprintCommonIssue" (
    "id" TEXT NOT NULL,
    "projectKey" TEXT NOT NULL,
    "sprintName" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "jiraKey" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "SprintCommonIssue_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorklogFlag" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "workDate" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "detail" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorklogFlag_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ComplianceNotice" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "jiraKey" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "notifiedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "escalatedAt" TIMESTAMP(3),

    CONSTRAINT "ComplianceNotice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Worklog_authorJira_workDate_idx" ON "Worklog"("authorJira", "workDate");
CREATE INDEX "Worklog_userId_workDate_idx" ON "Worklog"("userId", "workDate");
CREATE INDEX "Worklog_jiraKey_idx" ON "Worklog"("jiraKey");
CREATE INDEX "Worklog_projectKey_workDate_idx" ON "Worklog"("projectKey", "workDate");

CREATE INDEX "WorklogRequest_status_createdAt_idx" ON "WorklogRequest"("status", "createdAt");
CREATE INDEX "WorklogRequest_userId_idx" ON "WorklogRequest"("userId");

CREATE UNIQUE INDEX "LeaveDay_userId_date_key" ON "LeaveDay"("userId", "date");
CREATE INDEX "LeaveDay_date_idx" ON "LeaveDay"("date");

CREATE UNIQUE INDEX "SprintCommonIssue_projectKey_sprintName_kind_key" ON "SprintCommonIssue"("projectKey", "sprintName", "kind");
CREATE INDEX "SprintCommonIssue_projectKey_active_idx" ON "SprintCommonIssue"("projectKey", "active");

CREATE UNIQUE INDEX "WorklogFlag_userId_workDate_kind_key" ON "WorklogFlag"("userId", "workDate", "kind");
CREATE INDEX "WorklogFlag_workDate_kind_idx" ON "WorklogFlag"("workDate", "kind");

CREATE UNIQUE INDEX "ComplianceNotice_kind_jiraKey_fingerprint_key" ON "ComplianceNotice"("kind", "jiraKey", "fingerprint");
CREATE INDEX "ComplianceNotice_kind_notifiedAt_idx" ON "ComplianceNotice"("kind", "notifiedAt");

-- AddForeignKey
ALTER TABLE "WorklogRequest" ADD CONSTRAINT "WorklogRequest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LeaveDay" ADD CONSTRAINT "LeaveDay_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

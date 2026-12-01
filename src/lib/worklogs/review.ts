import { prisma } from "@/lib/prisma";
import { jiraWith } from "@/lib/jira/client";
import { userJiraAuth } from "@/lib/user-creds";
import { audit } from "@/lib/audit";
import { formatJiraDuration, formatJiraStartedAt } from "./schema";
import { mapJiraWorklog } from "./map";
import { upsertMappedWorklog } from "./persist";

export async function reviewWorklogRequest(input: {
  requestId: string;
  reviewerId: string;
  reviewerEmail: string | null;
  decision: "approved" | "rejected";
}) {
  const request = await prisma.worklogRequest.findUnique({ where: { id: input.requestId } });
  if (!request || request.status !== "pending") {
    return { status: 404 as const, body: { error: "Không còn yêu cầu chờ duyệt." } };
  }
  if (input.decision === "rejected") {
    const claimed = await prisma.worklogRequest.updateMany({
      where: { id: request.id, status: "pending" },
      data: { status: "rejected", reviewerId: input.reviewerId, reviewedAt: new Date() },
    });
    if (claimed.count === 0) {
      return { status: 409 as const, body: { error: "Yêu cầu đã được người khác xử lý." } };
    }
    await audit({
      actorId: input.reviewerId,
      actorEmail: input.reviewerEmail,
      action: "worklog.request_rejected",
      target: request.jiraKey,
      after: { requestId: request.id, kind: request.kind },
      source: "api",
    });
    return { status: 200 as const, body: { status: "rejected" } };
  }

  const requester = await prisma.user.findUnique({
    where: { id: request.userId },
    select: { id: true, jiraUsername: true, jiraUserEnc: true, jiraTokenEnc: true, jiraAuth: true },
  });
  const auth = userJiraAuth(requester);
  if (!auth) {
    return {
      status: 428 as const,
      body: { error: "Token Jira của người xin đã hết hiệu lực. Chưa ghi worklog." },
    };
  }
  // Claim the request before calling Jira so two reviewers cannot both create a worklog.
  const claimed = await prisma.worklogRequest.updateMany({
    where: { id: request.id, status: "pending" },
    data: { status: "processing", reviewerId: input.reviewerId, reviewedAt: new Date() },
  });
  if (claimed.count === 0) {
    return { status: 409 as const, body: { error: "Yêu cầu đã được người khác xử lý." } };
  }
  let created: Awaited<ReturnType<ReturnType<typeof jiraWith>["addWorklog"]>>;
  try {
    created = await jiraWith(auth).addWorklog(
      request.jiraKey,
      {
        timeSpent: formatJiraDuration(request.timeSpentSeconds),
        started: formatJiraStartedAt(request.startedAt),
        comment: request.comment,
      },
      "leave"
    );
  } catch (error) {
    // Jira rejected the call: release the claim so the request can be reviewed again.
    await prisma.worklogRequest.update({
      where: { id: request.id },
      data: { status: "pending", reviewerId: null, reviewedAt: null },
    });
    throw error;
  }
  const jiraWorklogId = created?.id ? String(created.id) : null;
  await prisma.worklogRequest.update({
    where: { id: request.id },
    data: { status: "approved", jiraWorklogId },
  });
  if (jiraWorklogId) {
    const mapped = mapJiraWorklog(
      {
        id: jiraWorklogId,
        started: request.startedAt.toISOString(),
        timeSpentSeconds: request.timeSpentSeconds,
        comment: request.comment,
        author: { name: requester?.jiraUsername ?? undefined },
        created: new Date().toISOString(),
        updated: new Date().toISOString(),
      },
      { jiraKey: request.jiraKey, userId: request.userId, source: "app" }
    );
    if (mapped) await upsertMappedWorklog(mapped).catch(() => null);
  }
  await audit({
    actorId: input.reviewerId,
    actorEmail: input.reviewerEmail,
    action: "worklog.request_approved",
    target: request.jiraKey,
    after: { requestId: request.id, kind: request.kind, jiraWorklogId },
    source: "api",
  });
  return { status: 200 as const, body: { status: "approved", jiraWorklogId } };
}

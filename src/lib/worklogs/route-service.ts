import { NextResponse } from "next/server";
import { z } from "zod";
import { readJsonBody } from "@/lib/api/json-body";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { jiraWith, JiraRequestError } from "@/lib/jira/client";
import { userJiraAuth } from "@/lib/user-creds";
import { refreshJiraIssueCache } from "@/lib/issues/cache";
import { audit } from "@/lib/audit";
import { computeWorklogRequestHash } from "@/lib/worklogs/request-hash";
import { assessLoggedWork, blockingViolations } from "@/lib/worklogs/context";
import { mapJiraWorklog } from "@/lib/worklogs/map";
import { upsertMappedWorklog } from "@/lib/worklogs/persist";
import {
  validateCreateWorklogInput,
  formatJiraStartedAt,
  parseJiraDuration,
  type CreateWorklogResult,
} from "@/lib/worklogs/schema";

export async function handleCreateWorklogRequest(
  req: Request,
  ctx: { params: Promise<{ key: string }> }
) {
  // 1. Authenticate user session
  const session = await getSession();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { key: rawKey } = await ctx.params;
  const jiraKey = rawKey?.trim().toUpperCase();
  if (!jiraKey) {
    return NextResponse.json({ error: "Jira key is required" }, { status: 400 });
  }

  // 2. Fetch personal Jira credentials (worklog must be performed under the actor's identity)
  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: {
      id: true,
      email: true,
      role: true,
      jiraUsername: true,
      jiraUserEnc: true,
      jiraTokenEnc: true,
      jiraAuth: true,
    },
  });
  const auth = userJiraAuth(user);
  if (!auth) {
    return NextResponse.json(
      {
        error: "Bạn cần cấu hình token Jira cá nhân trong Settings để ghi worklog.",
        code: "JIRA_CREDENTIALS_REQUIRED",
      },
      { status: 428 }
    );
  }

  // 3. Parse and validate JSON input
  const parsedBody = await readJsonBody(req, z.unknown());
  if (!parsedBody.ok) {
    return NextResponse.json(
      { error: "Dữ liệu JSON không hợp lệ.", code: "BAD_REQUEST" },
      { status: 400 }
    );
  }

  const validation = validateCreateWorklogInput(parsedBody.data);
  if (!validation.success) {
    return NextResponse.json(
      { error: validation.error, code: validation.code },
      { status: 400 }
    );
  }
  const input = validation.data;
  const timeSpentSecondsPreview = parseJiraDuration(input.timeSpent) ?? 0;
  const requestHash = computeWorklogRequestHash(input);

  // 4. Idempotency ledger check
  const existingIdempotency = await prisma.worklogIdempotency.findUnique({
    where: { key: input.idempotencyKey },
  });

  if (existingIdempotency) {
    if (existingIdempotency.requestHash !== requestHash) {
      return NextResponse.json(
        {
          error: "Idempotency key này đã được dùng cho một yêu cầu ghi worklog khác.",
          code: "DUPLICATE_REQUEST",
        },
        { status: 409 }
      );
    }

    if (existingIdempotency.status === "succeeded") {
      const cachedResponse = (existingIdempotency.response as Record<string, unknown>) ?? {
        jiraKey,
        jiraWorklogId: existingIdempotency.jiraWorklogId,
        timeSpentSeconds: existingIdempotency.timeSpentSeconds,
        cacheSynced: true,
      };
      return NextResponse.json(
        {
          ...cachedResponse,
          duplicate: true,
        },
        { status: 200 }
      );
    }

    if (existingIdempotency.status === "in_progress") {
      return NextResponse.json(
        {
          error: "Yêu cầu ghi worklog đang được xử lý, vui lòng không gửi lại nhiều lần.",
          code: "IN_PROGRESS",
        },
        { status: 409 }
      );
    }

    if (existingIdempotency.status === "outcome_unknown") {
      return NextResponse.json(
        {
          error:
            "Yêu cầu trước đó gặp timeout trên Jira chưa rõ kết quả. Để tránh cộng dồn hai lần, vui lòng đối soát lại task trước khi thử lại.",
          code: "OUTCOME_UNKNOWN",
        },
        { status: 409 }
      );
    }
  }

  const assessment = await assessLoggedWork({
    userId: session.user.id,
    jiraUsername: user?.jiraUsername ?? null,
    role: user?.role ?? null,
    jiraKey,
    comment: input.comment,
    startedAt: new Date(input.startedAt),
    timeSpentSeconds: timeSpentSecondsPreview,
    overtime: input.overtime,
    overtimeReason: input.overtimeReason,
  });
  const blocked = blockingViolations(assessment.violations);
  if (blocked.length > 0 && input.requestApproval) {
    const request = await prisma.worklogRequest.create({
      data: {
        kind: blocked.some((item) => item.code === "BACKDATE_LIMIT") ? "late_log" : "overtime",
        userId: session.user.id,
        jiraKey,
        startedAt: new Date(input.startedAt),
        timeSpentSeconds: timeSpentSecondsPreview,
        comment: input.comment ?? "",
        reason: input.approvalReason?.trim() || input.overtimeReason?.trim() || blocked[0].message,
      },
    });
    return NextResponse.json(
      { requestId: request.id, status: "pending", violations: assessment.violations },
      { status: 202 }
    );
  }
  if (blocked.length > 0) {
    return NextResponse.json(
      { error: blocked[0].message, code: "POLICY_VIOLATION", violations: assessment.violations },
      { status: 422 }
    );
  }
  if (input.adjustEstimate === "new" && input.newEstimate) {
    const issue = await prisma.issueCache.findUnique({
      where: { jiraKey },
      select: { remainingEstimateSeconds: true },
    });
    const nextRemaining = parseJiraDuration(input.newEstimate) ?? 0;
    const currentRemaining = issue?.remainingEstimateSeconds;
    if (
      currentRemaining != null &&
      nextRemaining > currentRemaining &&
      !input.estimateReason?.trim()
    ) {
      return NextResponse.json(
        {
          error: "Remaining mới lớn hơn Remaining hiện tại. Cần nhập lý do.",
          code: "ESTIMATE_REASON_REQUIRED",
        },
        { status: 422 }
      );
    }
  }

  // Claim idempotency slot
  await prisma.worklogIdempotency.upsert({
    where: { key: input.idempotencyKey },
    create: {
      key: input.idempotencyKey,
      userId: session.user.id,
      jiraKey,
      requestHash,
      status: "in_progress",
    },
    update: {
      userId: session.user.id,
      jiraKey,
      requestHash,
      status: "in_progress",
      error: null,
    },
  });

  // 5. Call Jira addWorklog
  const client = jiraWith(auth);
  const formattedStarted = formatJiraStartedAt(input.startedAt);
  let jiraWorklogId: string | null = null;
  let timeSpentSeconds: number | null = null;

  try {
    const worklogRes = await client.addWorklog(
      jiraKey,
      {
        timeSpent: input.timeSpent,
        started: formattedStarted,
        comment: input.comment,
        newEstimate: input.newEstimate,
        reduceBy: input.reduceBy,
      },
      input.adjustEstimate ?? "leave"
    );

    jiraWorklogId = worklogRes?.id ? String(worklogRes.id) : null;
    timeSpentSeconds =
      typeof worklogRes?.timeSpentSeconds === "number"
        ? worklogRes.timeSpentSeconds
        : parseJiraDuration(input.timeSpent);
  } catch (error) {
    const isTimeout =
      error instanceof JiraRequestError &&
      (error.status === null || error.status === 408 || error.status === 504);

    if (isTimeout) {
      await prisma.worklogIdempotency.update({
        where: { key: input.idempotencyKey },
        data: {
          status: "outcome_unknown",
          error: "Timeout waiting for Jira response on addWorklog",
        },
      });

      return NextResponse.json(
        {
          error:
            "Không nhận được phản hồi kịp thời từ Jira. Hệ thống tạm dừng để tránh ghi thời gian trùng lặp. Vui lòng kiểm tra lại Jira trước khi thử lại.",
          code: "OUTCOME_UNKNOWN",
        },
        { status: 504 }
      );
    }

    const status = error instanceof JiraRequestError ? error.status : null;
    const isForbidden = status === 401 || status === 403;
    const code = isForbidden ? "WORKLOG_FORBIDDEN" : "JIRA_UNAVAILABLE";
    const errorMessage = isForbidden
      ? "Bạn không có quyền ghi thời gian (Work on Issues) trên task này hoặc thông tin Jira không hợp lệ."
      : (error as Error).message;

    await prisma.worklogIdempotency.update({
      where: { key: input.idempotencyKey },
      data: {
        status: "failed",
        error: errorMessage,
      },
    });

    return NextResponse.json(
      { error: errorMessage, code },
      { status: isForbidden ? 403 : 502 }
    );
  }

  // 6. Refresh local issue cache (best-effort, non-fatal)
  let cacheSynced = false;
  try {
    cacheSynced = await refreshJiraIssueCache(client, jiraKey, {
      excludeUserId: session.user.id,
    });
  } catch {
    cacheSynced = false;
  }

  if (jiraWorklogId && timeSpentSeconds) {
    const mapped = mapJiraWorklog(
      {
        id: jiraWorklogId,
        started: formattedStarted,
        timeSpentSeconds,
        comment: input.comment,
        created: new Date().toISOString(),
        updated: new Date().toISOString(),
        author: { name: user?.jiraUsername ?? undefined },
      },
      { jiraKey, userId: session.user.id, source: "app" }
    );
    if (mapped) await upsertMappedWorklog(mapped).catch(() => null);
  }
  const commenter = client as { addComment?: (key: string, body: string) => Promise<unknown> };
  if (input.estimateReason?.trim() && input.newEstimate && commenter.addComment) {
    await commenter
      .addComment(
        jiraKey,
        `Điều chỉnh Remaining Estimate thành ${input.newEstimate}. Lý do: ${input.estimateReason.trim()}`
      )
      .catch(() => null);
  }

  // 7. Audit log (SEC: DO NOT write raw comment!)
  await audit({
    actorId: session.user.id,
    actorEmail: user?.email ?? null,
    action: "issue.worklog_created",
    target: jiraKey,
    after: {
      timeSpent: input.timeSpent,
      timeSpentSeconds,
      startedAt: input.startedAt,
      jiraWorklogId,
      cacheSynced,
      commentLength: input.comment ? input.comment.length : 0,
    },
    source: "api",
    correlationId: input.idempotencyKey,
  });

  const result: CreateWorklogResult = {
    jiraKey,
    jiraWorklogId,
    timeSpentSeconds,
    cacheSynced,
    duplicate: false,
  };

  // 8. Finalize idempotency ledger to succeeded
  await prisma.worklogIdempotency.update({
    where: { key: input.idempotencyKey },
    data: {
      status: "succeeded",
      jiraWorklogId,
      timeSpentSeconds,
      response: result,
    },
  });

  return NextResponse.json(result, { status: 201 });
}

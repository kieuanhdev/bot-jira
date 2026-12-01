import { NextResponse } from "next/server";
import { readJsonBody } from "@/lib/api/json-body";
import { WorklogAiCommentsBodySchema } from "@/lib/api/schemas";
import { getSession } from "@/lib/session";
import { hasOpenAiConfig } from "@/lib/env";
import { collectWorklogSuggestions } from "@/lib/worklogs/suggestions";
import { generateJson } from "@/lib/ai/generate-json";
import { AiUnavailableError } from "@/lib/ai/errors";
import {
  WORKLOG_COMMENT_PROMPT_VERSION,
  buildWorklogCommentPrompt,
  parseWorklogComments,
  worklogCommentTasks,
} from "@/lib/ai/worklog-comment-prompt";
import { logger } from "@/lib/logger";

const AI_UNAVAILABLE_MESSAGE = "AI không phản hồi, thử lại";

/**
 * AI-written worklog descriptions for the user's tasks on one day, from their
 * commits, PRs and comments. Returns `{ comments: { [jiraKey]: text } }`;
 * nothing is logged. Evidence text is never logged.
 */
export async function POST(req: Request) {
  const session = await getSession();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!hasOpenAiConfig()) {
    return NextResponse.json({ error: "Chưa cấu hình AI trên máy chủ." }, { status: 503 });
  }

  const parsedBody = await readJsonBody(req, WorklogAiCommentsBodySchema);
  if (!parsedBody.ok) return parsedBody.response;

  const { payload, activities } = await collectWorklogSuggestions(session.user.id, parsedBody.data.date ?? null);
  const summaries = new Map(payload.items.map((item) => [item.jiraKey, item.summary]));
  const tasks = worklogCommentTasks(activities, summaries);
  if (tasks.length === 0) {
    return NextResponse.json({ workDate: payload.workDate, comments: {} });
  }

  const keys = tasks.map((task) => task.jiraKey);
  const startedAt = Date.now();
  try {
    const comments = await generateJson(buildWorklogCommentPrompt(tasks), (obj) => parseWorklogComments(obj, keys), {
      timeoutMs: 40_000,
    });
    logger.info({
      message: "AI worklog comments generated",
      promptVersion: WORKLOG_COMMENT_PROMPT_VERSION,
      userId: session.user.id,
      taskCount: tasks.length,
      commentCount: Object.keys(comments).length,
      durationMs: Date.now() - startedAt,
    });
    return NextResponse.json({ workDate: payload.workDate, comments });
  } catch (err) {
    const unavailable = err instanceof AiUnavailableError;
    logger[unavailable ? "warn" : "error"]({
      message: unavailable ? "AI worklog comments unavailable" : "AI worklog comments failed",
      promptVersion: WORKLOG_COMMENT_PROMPT_VERSION,
      userId: session.user.id,
      taskCount: tasks.length,
      durationMs: Date.now() - startedAt,
      error: (err as Error).message,
    });
    return NextResponse.json({ error: AI_UNAVAILABLE_MESSAGE }, { status: unavailable ? 502 : 500 });
  }
}

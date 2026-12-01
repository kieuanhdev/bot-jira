import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { can } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { hasOpenAiConfig } from "@/lib/env";
import { findReleaseById } from "@/lib/releases/repository";
import { generateJson } from "@/lib/ai/generate-json";
import { AiUnavailableError } from "@/lib/ai/errors";
import {
  MAX_RELEASE_NOTES_TASKS,
  RELEASE_NOTES_PROMPT_VERSION,
  buildReleaseNotesPrompt,
  parseReleaseNotes,
  renderReleaseNotes,
  type ReleaseNoteTask,
} from "@/lib/ai/release-notes-prompt";
import { logger } from "@/lib/logger";

const AI_UNAVAILABLE_MESSAGE = "AI không phản hồi, thử lại";

/**
 * Draft a Markdown changelog for a release from its tasks. Returns `{ notes }`;
 * nothing is saved — the client puts it in the notes box for review.
 */
export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  // Same permission as editing the notes.
  if (!can(session, "release.manage")) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  if (!hasOpenAiConfig()) {
    return NextResponse.json({ error: "Chưa cấu hình AI trên máy chủ." }, { status: 503 });
  }

  const { id } = await ctx.params;
  const release = await findReleaseById(id);
  if (!release) return NextResponse.json({ error: "not found" }, { status: 404 });

  const rows = await prisma.releaseTask.findMany({
    where: { releaseId: id },
    select: { issue: { select: { jiraKey: true, summary: true, description: true, type: true, labels: true, deletedAt: true } } },
    orderBy: { jiraKey: "asc" },
  });
  const tasks: ReleaseNoteTask[] = rows
    .map((row) => row.issue)
    .filter((issue) => !issue.deletedAt)
    .map((issue) => ({
      jiraKey: issue.jiraKey,
      summary: issue.summary,
      description: issue.description ?? "",
      type: issue.type,
      labels: issue.labels,
    }));
  if (tasks.length === 0) {
    return NextResponse.json({ error: "Phiên bản chưa có task nào." }, { status: 409 });
  }

  const asked = tasks.slice(0, MAX_RELEASE_NOTES_TASKS).map((task) => task.jiraKey);
  const startedAt = Date.now();
  try {
    const lines = await generateJson(buildReleaseNotesPrompt(release.version, tasks), (obj) =>
      parseReleaseNotes(obj, asked)
    );
    logger.info({
      message: "AI release notes generated",
      promptVersion: RELEASE_NOTES_PROMPT_VERSION,
      releaseId: id,
      taskCount: tasks.length,
      lineCount: Object.keys(lines).length,
      durationMs: Date.now() - startedAt,
    });
    return NextResponse.json({ notes: renderReleaseNotes(release.version, tasks, lines) });
  } catch (err) {
    const unavailable = err instanceof AiUnavailableError;
    logger[unavailable ? "warn" : "error"]({
      message: unavailable ? "AI release notes unavailable" : "AI release notes failed",
      promptVersion: RELEASE_NOTES_PROMPT_VERSION,
      releaseId: id,
      taskCount: tasks.length,
      durationMs: Date.now() - startedAt,
      error: (err as Error).message,
    });
    return NextResponse.json({ error: AI_UNAVAILABLE_MESSAGE }, { status: unavailable ? 502 : 500 });
  }
}

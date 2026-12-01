import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { readJsonBody } from "@/lib/api/json-body";
import { jiraWith } from "@/lib/jira/client";
import { userJiraAuth } from "@/lib/user-creds";

const KINDS = [
  { kind: "meeting", summary: "Họp" },
  { kind: "support", summary: "Hỗ trợ" },
  { kind: "review", summary: "Review" },
] as const;

export async function POST(req: Request) {
  const session = await getSession();
  if (!session?.user?.id) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const parsed = await readJsonBody(req, z.object({
    projectKey: z.string().min(1),
    sprintName: z.string().min(1),
  }));
  if (!parsed.ok) return parsed.response;
  const projectKey = parsed.data.projectKey.trim().toUpperCase();
  const leader = await prisma.projectMember.findFirst({
    where: { userId: session.user.id, projectKey, role: "leader" },
  });
  const isAdmin = session.user.role === "admin" || session.user.role === "lead";
  if (!leader && !isAdmin) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { jiraUserEnc: true, jiraTokenEnc: true, jiraAuth: true },
  });
  const auth = userJiraAuth(user);
  if (!auth) return NextResponse.json({ error: "Cần token Jira để tạo issue.", code: "JIRA_CREDENTIALS_REQUIRED" }, { status: 428 });
  const client = jiraWith(auth);
  const created = [];
  for (const kind of KINDS) {
    const existing = await prisma.sprintCommonIssue.findUnique({
      where: { projectKey_sprintName_kind: { projectKey, sprintName: parsed.data.sprintName, kind: kind.kind } },
    });
    if (existing?.active) {
      created.push(existing);
      continue;
    }
    const issue = await client.createIssue({
      projectKey,
      summary: `[${parsed.data.sprintName}] ${kind.summary}`,
      issueType: "Task",
      description: `Issue chung của sprint cho ${kind.summary}. Remaining Estimate giữ nguyên khi log work.`,
    });
    const row = await prisma.sprintCommonIssue.upsert({
      where: { projectKey_sprintName_kind: { projectKey, sprintName: parsed.data.sprintName, kind: kind.kind } },
      create: { projectKey, sprintName: parsed.data.sprintName, kind: kind.kind, jiraKey: issue.key, active: true },
      update: { jiraKey: issue.key, active: true },
    });
    created.push(row);
  }
  return NextResponse.json({ items: created });
}

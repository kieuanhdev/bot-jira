import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { APP_TIMEZONE, zonedMidnight } from "@/lib/date";
import { workDateKey } from "@/lib/date/working-calendar";
import { jiraUsernameAliases } from "@/lib/user-creds";

export async function GET() {
  const session = await getSession();
  if (!session?.user?.id) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { jiraUsername: true },
  });
  const aliases = jiraUsernameAliases(user?.jiraUsername);
  const today = workDateKey(new Date());
  const [year, month, day] = today.split("-").map(Number);
  const start = zonedMidnight(year, month, day, APP_TIMEZONE);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);

  const [assigned, transitions, branches, common] = await Promise.all([
    aliases.length === 0
      ? Promise.resolve([])
      : prisma.issueCache.findMany({
          where: { deletedAt: null, assigneeJira: { in: aliases }, status: { contains: "Progress", mode: "insensitive" } },
          select: { jiraKey: true, summary: true, status: true },
          take: 20,
        }),
    aliases.length === 0
      ? Promise.resolve([])
      : prisma.issueTransitionEvent.findMany({
          where: { assigneeJira: { in: aliases }, occurredAt: { gte: start, lt: end } },
          select: { jiraKey: true },
          take: 20,
        }),
    aliases.length === 0
      ? Promise.resolve([])
      : prisma.branchIssueLink.findMany({
          where: {
            createdAt: { gte: start, lt: end },
            linkState: "confirmed",
            issue: { assigneeJira: { in: aliases } },
          },
          select: { jiraKey: true, branch: { select: { prTitle: true, branch: true } } },
          take: 20,
        }),
    prisma.sprintCommonIssue.findMany({
      where: { active: true },
      select: { jiraKey: true, kind: true, sprintName: true, projectKey: true },
      take: 30,
    }),
  ]);

  const keys = new Map<string, { jiraKey: string; summary: string; hint: string }>();
  for (const issue of assigned) {
    keys.set(issue.jiraKey, { jiraKey: issue.jiraKey, summary: issue.summary, hint: "Đang In Progress" });
  }
  for (const event of transitions) {
    if (!keys.has(event.jiraKey)) keys.set(event.jiraKey, { jiraKey: event.jiraKey, summary: event.jiraKey, hint: "Bạn chuyển trạng thái hôm nay" });
  }
  for (const link of branches) {
    if (!keys.has(link.jiraKey)) {
      keys.set(link.jiraKey, {
        jiraKey: link.jiraKey,
        summary: link.branch?.prTitle || link.branch?.branch || link.jiraKey,
        hint: "Có commit/PR hôm nay",
      });
    }
  }
  for (const issue of common) {
    if (!keys.has(issue.jiraKey)) {
      keys.set(issue.jiraKey, { jiraKey: issue.jiraKey, summary: `[${issue.sprintName}] ${issue.kind}`, hint: "Issue chung của sprint" });
    }
  }
  return NextResponse.json({ items: [...keys.values()] });
}

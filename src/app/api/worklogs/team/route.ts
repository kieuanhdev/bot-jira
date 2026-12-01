import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { addDaysToKey, isDateKey } from "@/lib/date";
import { previousWorkingDay, workDateKey } from "@/lib/date/working-calendar";
import { dayTargets } from "@/lib/worklogs/policy";
import { formatClock } from "@/lib/worklogs/daily";

export async function GET(req: Request) {
  const session = await getSession();
  if (!session?.user?.id) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const url = new URL(req.url);
  const requested = url.searchParams.get("date");
  const date = requested && isDateKey(requested) ? requested : previousWorkingDay(workDateKey(new Date()));
  const project = url.searchParams.get("project")?.toUpperCase() ?? "";
  const isAdmin = session.user.role === "admin" || session.user.role === "lead";
  const memberships = await prisma.projectMember.findMany({
    where: { userId: session.user.id, ...(isAdmin ? {} : { role: "leader" }) },
    select: { projectKey: true, role: true },
  });
  const allowed = new Set(memberships.filter((item) => isAdmin || item.role === "leader").map((item) => item.projectKey));
  if (!isAdmin && allowed.size === 0) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const projectKey = project && (isAdmin || allowed.has(project)) ? project : [...allowed][0] ?? "";
  if (!projectKey && !isAdmin) return NextResponse.json({ error: "forbidden" }, { status: 403 });

  const dates = Array.from({ length: 5 }, (_, index) => addDaysToKey(date, -index)).reverse();
  const members = await prisma.projectMember.findMany({
    where: projectKey ? { projectKey } : undefined,
    select: { projectKey: true, user: { select: { id: true, displayName: true } } },
  });
  const userIds = [...new Set(members.map((member) => member.user.id))];
  const logs = userIds.length === 0
    ? []
    : await prisma.worklog.findMany({
        where: {
          userId: { in: userIds },
          workDate: { in: dates },
          deletedAt: null,
          ...(projectKey ? { projectKey } : {}),
        },
        select: { userId: true, workDate: true, timeSpentSeconds: true, jiraKey: true, comment: true },
      });
  const min = dayTargets(false).minSeconds;
  const rows = members.map((member) => {
    const cells = dates.map((workDate) => {
      const entries = logs.filter((log) => log.userId === member.user.id && log.workDate === workDate);
      const seconds = entries.reduce((sum, entry) => sum + entry.timeSpentSeconds, 0);
      return {
        workDate,
        seconds,
        label: formatClock(seconds),
        status: seconds <= 0 ? "missing" : seconds < min ? "under" : seconds > dayTargets(false).targetSeconds ? "over" : "ok",
        entries,
      };
    });
    return { userId: member.user.id, name: member.user.displayName, projectKey: member.projectKey, cells };
  });
  return NextResponse.json({ date, dates, projectKey, rows });
}

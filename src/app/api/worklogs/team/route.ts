import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { isDateKey } from "@/lib/date";
import { recentWorkingDays, workDateKey } from "@/lib/date/working-calendar";
import { loadWorkingCalendar } from "@/lib/worklogs/context";
import { dayTargets, isFullLeave, type LeaveLike } from "@/lib/worklogs/policy";
import { formatClock } from "@/lib/worklogs/daily";
import { loadExcludedMembers, loadProjectTeams } from "@/lib/worklogs/team";
import { narrowToSelectedProjects } from "@/lib/worklogs/project-scope";

const DAYS_SHOWN = 5;

type CellStatus = "ok" | "under" | "missing" | "over" | "leave";

function cellStatus(seconds: number, leave: LeaveLike): CellStatus {
  if (isFullLeave(leave)) return "leave";
  const { minSeconds, targetSeconds } = dayTargets(leave);
  if (seconds <= 0) return "missing";
  if (seconds < minSeconds) return "under";
  if (seconds > targetSeconds) return "over";
  return "ok";
}

/**
 * Worklog grid for one project's team over the last working days.
 * Admins can pick any active project; leaders only the projects they lead.
 * The picker lists only the projects the viewer selected on their board
 * (falling back to every permitted project when they selected none).
 */
export async function GET(req: Request) {
  const session = await getSession();
  if (!session?.user?.id) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const url = new URL(req.url);
  const requestedDate = url.searchParams.get("date");
  const requestedProject = url.searchParams.get("project")?.trim().toUpperCase() ?? "";
  const isAdmin = session.user.role === "admin" || session.user.role === "lead";

  const leaderOf = await prisma.projectMember.findMany({
    where: { userId: session.user.id, role: "leader" },
    select: { projectKey: true },
  });
  const [permitted, me] = await Promise.all([
    prisma.jiraProject.findMany({
      where: isAdmin ? { active: true } : { key: { in: leaderOf.map((item) => item.projectKey) } },
      select: { key: true, name: true },
      orderBy: { key: "asc" },
    }),
    prisma.user.findUnique({ where: { id: session.user.id }, select: { boardProjects: true } }),
  ]);
  const selectable = narrowToSelectedProjects(permitted, me?.boardProjects ?? [], requestedProject);
  if (selectable.length === 0) {
    return isAdmin
      ? NextResponse.json({ projects: [], projectKey: "", dates: [], rows: [], summary: null })
      : NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  if (requestedProject && !selectable.some((project) => project.key === requestedProject)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const projectKey = requestedProject || selectable[0].key;

  const calendar = await loadWorkingCalendar();
  const end = requestedDate && isDateKey(requestedDate) ? requestedDate : workDateKey(new Date());
  const dates = recentWorkingDays(end, DAYS_SHOWN, calendar);

  const [team, excluded] = await Promise.all([loadProjectTeams([projectKey]), loadExcludedMembers(projectKey)]);
  const userIds = team.map((member) => member.userId);
  const [logs, leaves] = userIds.length === 0
    ? [[], []]
    : await Promise.all([
        // All of a person's hours count toward their day, not only hours on this project.
        prisma.worklog.findMany({
          where: { userId: { in: userIds }, workDate: { in: dates }, deletedAt: null },
          select: { userId: true, workDate: true, timeSpentSeconds: true, jiraKey: true, comment: true },
        }),
        prisma.leaveDay.findMany({
          where: { userId: { in: userIds }, date: { in: dates } },
          select: { userId: true, date: true, half: true, offSeconds: true },
        }),
      ]);
  const leaveByKey = new Map(leaves.map((leave) => [`${leave.userId}:${leave.date}`, leave]));

  const rows = team.map((member) => {
    const cells = dates.map((workDate) => {
      const entries = logs.filter((log) => log.userId === member.userId && log.workDate === workDate);
      const seconds = entries.reduce((sum, entry) => sum + entry.timeSpentSeconds, 0);
      const status = cellStatus(seconds, leaveByKey.get(`${member.userId}:${workDate}`));
      return {
        workDate,
        seconds,
        label: status === "leave" && seconds === 0 ? "Nghỉ" : formatClock(seconds),
        status,
        entries,
      };
    });
    const totalSeconds = cells.reduce((sum, cell) => sum + cell.seconds, 0);
    return {
      userId: member.userId,
      name: member.name,
      role: member.role,
      source: member.source,
      cells,
      totalSeconds,
      totalLabel: formatClock(totalSeconds),
    };
  });

  // Headline numbers for the most recent day in the grid.
  const lastIndex = dates.length - 1;
  const summary = {
    workDate: dates[lastIndex],
    ok: rows.filter((row) => ["ok", "over"].includes(row.cells[lastIndex]?.status)).length,
    under: rows.filter((row) => row.cells[lastIndex]?.status === "under").length,
    missing: rows.filter((row) => row.cells[lastIndex]?.status === "missing").length,
    leave: rows.filter((row) => row.cells[lastIndex]?.status === "leave").length,
  };

  // People a leader can still add: anyone with a Jira account who is not already in the grid.
  const candidates = await prisma.user.findMany({
    where: { jiraUsername: { not: null }, id: { notIn: [...userIds, ...excluded.map((item) => item.userId)] } },
    select: { id: true, displayName: true },
    orderBy: { displayName: "asc" },
  });

  return NextResponse.json({
    projects: selectable,
    projectKey,
    date: end,
    dates,
    rows,
    summary,
    excluded,
    candidates: candidates.map((user) => ({ userId: user.id, name: user.displayName })),
  });
}

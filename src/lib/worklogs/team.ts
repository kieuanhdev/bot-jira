import { prisma } from "@/lib/prisma";
import { loadAuthorUserMap } from "./persist";

export type TeamRole = "leader" | "member";

const RECENT_DAYS = 30;

export type TeamMember = {
  projectKey: string;
  userId: string;
  name: string;
  role: TeamRole;
};

/**
 * The app has no explicit member list (ProjectMember only stores leaders), so a
 * project's team is inferred from evidence of actual work, not from who merely
 * watches the project (`User.boardProjects` is a view preference, so it is ignored):
 * - leaders assigned in ProjectMember;
 * - users who logged work on the project in the last RECENT_DAYS days;
 * - users assigned a not-Done issue in the project that was updated in that window.
 * Only users with a linked Jira account count as members, since only they can log work.
 * Pass `null` for every active project.
 */
export async function loadProjectTeams(projectKeys: string[] | null): Promise<TeamMember[]> {
  const keys =
    projectKeys ??
    (await prisma.jiraProject.findMany({ where: { active: true }, select: { key: true } })).map((p) => p.key);
  const wanted = [...new Set(keys.map((key) => key.toUpperCase()))];
  if (wanted.length === 0) return [];

  const since = new Date(Date.now() - RECENT_DAYS * 24 * 60 * 60 * 1000);
  const [leaders, loggers, assigned, authors] = await Promise.all([
    prisma.projectMember.findMany({
      where: { projectKey: { in: wanted }, role: "leader" },
      select: { projectKey: true, user: { select: { id: true, displayName: true } } },
    }),
    prisma.worklog.findMany({
      where: { projectKey: { in: wanted }, deletedAt: null, startedAt: { gte: since }, userId: { not: null } },
      select: { projectKey: true, userId: true },
      distinct: ["projectKey", "userId"],
    }),
    prisma.issueCache.findMany({
      where: {
        projectKey: { in: wanted },
        deletedAt: null,
        statusCategory: { not: "done" },
        assigneeJira: { not: null },
        updatedAt: { gte: since },
      },
      select: { projectKey: true, assigneeJira: true },
      distinct: ["projectKey", "assigneeJira"],
    }),
    loadAuthorUserMap(),
  ]);

  const members = new Map<string, TeamMember>();
  const add = (projectKey: string, userId: string, name: string, role: TeamRole) => {
    const id = `${projectKey}:${userId}`;
    const current = members.get(id);
    if (!current || (role === "leader" && current.role !== "leader")) {
      members.set(id, { projectKey, userId, name, role });
    }
  };

  for (const leader of leaders) add(leader.projectKey, leader.user.id, leader.user.displayName, "leader");

  const assigneeIds = new Map<string, string[]>();
  for (const row of loggers) {
    if (!row.userId) continue;
    const key = row.projectKey.toUpperCase();
    assigneeIds.set(key, [...(assigneeIds.get(key) ?? []), row.userId]);
  }
  for (const row of assigned) {
    const userId = authors.get(row.assigneeJira ?? "");
    if (!userId) continue;
    assigneeIds.set(row.projectKey, [...(assigneeIds.get(row.projectKey) ?? []), userId]);
  }
  const needNames = [...new Set([...assigneeIds.values()].flat())].filter(
    (userId) => ![...members.values()].some((member) => member.userId === userId)
  );
  const names = new Map(
    (needNames.length
      ? await prisma.user.findMany({ where: { id: { in: needNames } }, select: { id: true, displayName: true } })
      : []
    ).map((user) => [user.id, user.displayName])
  );
  const knownName = (userId: string) =>
    names.get(userId) ?? [...members.values()].find((member) => member.userId === userId)?.name ?? userId;
  for (const [projectKey, userIds] of assigneeIds) {
    for (const userId of userIds) add(projectKey, userId, knownName(userId), "member");
  }

  return [...members.values()].sort(
    (a, b) =>
      a.projectKey.localeCompare(b.projectKey) ||
      (a.role === b.role ? 0 : a.role === "leader" ? -1 : 1) ||
      a.name.localeCompare(b.name, "vi")
  );
}

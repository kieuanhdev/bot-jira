import { prisma } from "@/lib/prisma";
import { jiraUsernameAliases } from "@/lib/user-creds";
import { parseHolidayList, resolveEnforcementMode, type WorkingCalendar } from "@/lib/date/working-calendar";
import { workDateKey } from "@/lib/date/working-calendar";
import {
  applyEnforcement,
  evaluateWorklogPolicy,
  hasBlock,
  type PolicyViolation,
  type WorklogPolicyInput,
} from "./policy";

export async function loadWorkingCalendar(): Promise<WorkingCalendar> {
  const rows = await prisma.holiday.findMany({ select: { date: true } });
  const holidays = new Set<string>([
    ...rows.map((row) => row.date),
    ...parseHolidayList(process.env.HOLIDAYS),
  ]);
  return { holidays: [...holidays], weekendDays: [0, 6] };
}

export async function assessLoggedWork(input: {
  userId: string;
  jiraUsername: string | null;
  role: string | null;
  jiraKey: string;
  comment?: string | null;
  startedAt: Date;
  timeSpentSeconds: number;
  overtime?: boolean;
  overtimeReason?: string | null;
  now?: Date;
}): Promise<{ violations: PolicyViolation[]; enforcement: "warn" | "block" }> {
  const now = input.now ?? new Date();
  const calendar = await loadWorkingCalendar();
  const workDate = workDateKey(input.startedAt);
  const [issue, sameDay, history, membership] = await Promise.all([
    prisma.issueCache.findUnique({
      where: { jiraKey: input.jiraKey },
      select: { status: true, statusCategory: true, assigneeJira: true, projectKey: true },
    }),
    prisma.worklog.findMany({
      where: { jiraKey: input.jiraKey, workDate, deletedAt: null, userId: input.userId },
      select: { comment: true, timeSpentSeconds: true },
    }),
    prisma.worklog.findMany({
      where: {
        jiraKey: input.jiraKey,
        userId: input.userId,
        deletedAt: null,
        comment: input.comment?.trim() || "__none__",
      },
      select: { workDate: true },
      distinct: ["workDate"],
    }),
    prisma.projectMember.findFirst({
      where: { userId: input.userId, role: "leader" },
      select: { projectKey: true },
    }),
  ]);

  const dayTotal = await prisma.worklog.aggregate({
    where: { userId: input.userId, workDate, deletedAt: null },
    _sum: { timeSpentSeconds: true },
  });

  const aliases = new Set(jiraUsernameAliases(input.jiraUsername));
  const policyInput: WorklogPolicyInput = {
    comment: input.comment,
    startedAt: input.startedAt,
    timeSpentSeconds: input.timeSpentSeconds,
    alreadyLoggedSeconds: dayTotal._sum.timeSpentSeconds ?? 0,
    issueKnown: Boolean(issue),
    statusCategory: issue?.statusCategory,
    isAssignee: issue ? aliases.has(issue.assigneeJira ?? "") : undefined,
    isInProgress: issue ? /progress/i.test(issue.status) : undefined,
    isLeader: input.role === "admin" || input.role === "lead" || Boolean(membership),
    overtime: input.overtime,
    overtimeReason: input.overtimeReason,
    sameDayComments: sameDay.map((row) => row.comment),
    sameDescriptionDayCount: history.length,
    now,
    calendar,
  };
  const enforcement = resolveEnforcementMode(now);
  return {
    enforcement,
    violations: applyEnforcement(evaluateWorklogPolicy(policyInput), enforcement),
  };
}

export function blockingViolations(violations: PolicyViolation[]): PolicyViolation[] {
  return hasBlock(violations) ? violations.filter((item) => item.level === "block") : [];
}

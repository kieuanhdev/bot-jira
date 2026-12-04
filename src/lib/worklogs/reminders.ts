import { dayTargets, isFullLeave, type LeaveLike } from "./policy";

export type ReminderDecisionInput = {
  loggedSeconds: number;
  halfDay?: boolean;
  leave?: LeaveLike;
  isWorkingDay: boolean;
  remindersEnabled: boolean;
  hasJiraCredential: boolean;
  alreadySent: boolean;
};

export function shouldSendWorklogReminder(input: ReminderDecisionInput): boolean {
  if (!input.isWorkingDay) return false;
  if (!input.remindersEnabled) return false;
  if (!input.hasJiraCredential) return false;
  if (input.alreadySent) return false;
  if (isFullLeave(input.leave)) return false;
  const minSeconds = input.leave ? dayTargets(input.leave).minSeconds : dayTargets(Boolean(input.halfDay)).minSeconds;
  return input.loggedSeconds < minSeconds;
}

export function shouldEscalateMissingLogs(input: {
  consecutiveShortDays: number;
  isWorkingDay: boolean;
  alreadySent: boolean;
}): boolean {
  if (!input.isWorkingDay || input.alreadySent) return false;
  return input.consecutiveShortDays >= 2;
}

export type TeamMemberDigest = {
  name: string;
  loggedSeconds: number;
  minSeconds: number;
  status: "ok" | "under" | "missing";
};

export function buildLeadDigest(input: {
  dateLabel: string;
  projectKey: string;
  members: TeamMemberDigest[];
  inProgressWithoutLog: string[];
  pendingOvertime: number;
  pendingLate: number;
}): string {
  const enough = input.members.filter((member) => member.status === "ok");
  const under = input.members.filter((member) => member.status === "under");
  const missing = input.members.filter((member) => member.status === "missing");
  const lines = [
    `📋 Worklog ngày ${input.dateLabel} — dự án ${input.projectKey}`,
    `✅ Đủ giờ: ${enough.length}/${input.members.length}`,
  ];
  if (under.length > 0) {
    lines.push(
      `⚠️ Dưới 7h: ${under.map((member) => `${member.name} (${formatShort(member.loggedSeconds)})`).join(", ")}`
    );
  }
  if (missing.length > 0) {
    lines.push(`❌ Chưa log: ${missing.map((member) => member.name).join(", ")}`);
  }
  if (input.inProgressWithoutLog.length > 0) {
    lines.push(`🚩 In Progress không log: ${input.inProgressWithoutLog.join(", ")}`);
  }
  lines.push(`⏱ OT chờ duyệt: ${input.pendingOvertime} · Log bù chờ duyệt: ${input.pendingLate}`);
  return lines.join("\n");
}

function formatShort(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (minutes === 0) return `${hours}h`;
  return `${hours}h${String(minutes).padStart(2, "0")}`;
}

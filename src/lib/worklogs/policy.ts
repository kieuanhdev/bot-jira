import { TZDate } from "@date-fns/tz";
import { APP_TIMEZONE } from "@/lib/date";
import { SECONDS_PER_HOUR } from "@/lib/format/time";
import {
  allowedLogDates,
  isWorkingDay,
  workDateKey,
  type EnforcementMode,
  type WorkingCalendar,
} from "@/lib/date/working-calendar";

export const TARGET_SECONDS = 8 * SECONDS_PER_HOUR;
export const MIN_SECONDS = 7 * SECONDS_PER_HOUR;
export const HALF_DAY_TARGET_SECONDS = 4 * SECONDS_PER_HOUR;
export const HALF_DAY_MIN_SECONDS = 3.5 * SECONDS_PER_HOUR;
export const MIN_COMMENT_LENGTH = 15;
export const MIN_COMMENT_WORDS = 3;

export const DEFAULT_GENERIC_PHRASES = [
  "fix bug",
  "fixbug",
  "coding",
  "làm task",
  "lam task",
  "dev",
  "code",
  "update",
  "fix",
  "sửa lỗi",
  "sua loi",
  "làm việc",
  "lam viec",
  "working",
  "task",
];

export type PolicyLevel = "block" | "warn";

export type PolicyCode =
  | "DESC_REQUIRED"
  | "DESC_GENERIC"
  | "BACKDATE_LIMIT"
  | "ISSUE_DONE"
  | "NOT_ASSIGNEE"
  | "NOT_IN_PROGRESS"
  | "DAY_OVER_8H"
  | "WEEKEND_OR_AFTER_18H"
  | "DUPLICATE"
  | "SAME_DESC_MULTI_DAY"
  | "SINGLE_LOG_OVER_8H"
  | "ESTIMATE_REASON_REQUIRED";

export type PolicyViolation = {
  code: PolicyCode;
  level: PolicyLevel;
  message: string;
};

export type WorklogPolicyInput = {
  comment?: string | null;
  startedAt: Date;
  timeSpentSeconds: number;
  alreadyLoggedSeconds?: number;
  statusCategory?: string | null;
  isAssignee?: boolean;
  isInProgress?: boolean;
  isLeader?: boolean;
  issueKnown?: boolean;
  overtime?: boolean;
  overtimeReason?: string | null;
  sameDayComments?: string[];
  sameDescriptionDayCount?: number;
  now?: Date;
  calendar?: WorkingCalendar;
  genericPhrases?: string[];
  tz?: string;
};

export function formatClock(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  if (minutes === 0) return `${hours}h`;
  return `${hours}h${String(minutes).padStart(2, "0")}`;
}

export type LeaveLike = { half: boolean; offSeconds?: number | null } | null | undefined;
export type LeaveKind = "full" | "half" | "early";

export function leaveOffSeconds(leave: LeaveLike): number {
  if (!leave) return 0;
  if (leave.offSeconds != null) {
    return Math.max(0, Math.min(TARGET_SECONDS, Math.round(leave.offSeconds)));
  }
  return leave.half ? HALF_DAY_TARGET_SECONDS : TARGET_SECONDS;
}

export function isFullLeave(leave: LeaveLike): boolean {
  return leaveOffSeconds(leave) >= TARGET_SECONDS;
}

export function leaveKind(leave: LeaveLike): LeaveKind | null {
  const off = leaveOffSeconds(leave);
  if (off <= 0) return null;
  if (off >= TARGET_SECONDS) return "full";
  if (off === HALF_DAY_TARGET_SECONDS) return "half";
  return "early";
}

export function dayTargets(leaveOrHalfDay: boolean | LeaveLike): { minSeconds: number; targetSeconds: number } {
  if (typeof leaveOrHalfDay === "boolean") {
    return leaveOrHalfDay
      ? { minSeconds: HALF_DAY_MIN_SECONDS, targetSeconds: HALF_DAY_TARGET_SECONDS }
      : { minSeconds: MIN_SECONDS, targetSeconds: TARGET_SECONDS };
  }
  const off = leaveOffSeconds(leaveOrHalfDay);
  const targetSeconds = Math.max(0, TARGET_SECONDS - off);
  const minSeconds = Math.round((targetSeconds * MIN_SECONDS) / TARGET_SECONDS);
  return { minSeconds, targetSeconds };
}

export function dayStatus(
  seconds: number,
  leaveOrHalfDay: boolean | LeaveLike = false
): "under" | "ok" | "over" {
  const { minSeconds, targetSeconds } = dayTargets(leaveOrHalfDay);
  if (seconds > targetSeconds) return "over";
  if (seconds < minSeconds) return "under";
  return "ok";
}

export function normalizeComment(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

export function descriptionSimilarity(left: string, right: string): number {
  const a = normalizeComment(left);
  const b = normalizeComment(right);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const dist = levenshtein(a, b);
  return 1 - dist / Math.max(a.length, b.length);
}

function levenshtein(a: string, b: string): number {
  const rows = a.length + 1;
  const cols = b.length + 1;
  const dp: number[] = Array.from({ length: cols }, (_, i) => i);
  for (let i = 1; i < rows; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j < cols; j++) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[cols - 1];
}

function wordCount(value: string): number {
  return value.trim().split(/\s+/).filter(Boolean).length;
}

function isGeneric(comment: string, phrases: string[]): boolean {
  const normalized = normalizeComment(comment);
  if (phrases.some((phrase) => normalizeComment(phrase) === normalized)) return true;
  return comment.trim().length < MIN_COMMENT_LENGTH || wordCount(comment) < MIN_COMMENT_WORDS;
}

function startedMinutes(startedAt: Date, tz: string): number {
  const zoned = new TZDate(startedAt, tz);
  return zoned.getHours() * 60 + zoned.getMinutes();
}

export function evaluateWorklogPolicy(input: WorklogPolicyInput): PolicyViolation[] {
  const tz = input.tz ?? APP_TIMEZONE;
  const now = input.now ?? new Date();
  const calendar = input.calendar ?? { holidays: [], weekendDays: [0, 6] };
  const phrases = input.genericPhrases ?? DEFAULT_GENERIC_PHRASES;
  const violations: PolicyViolation[] = [];
  const comment = input.comment ?? "";

  if (!comment.trim()) {
    violations.push({
      code: "DESC_REQUIRED",
      // Jira does not require a worklog comment, so a missing or short one never blocks.
      level: "warn",
      message: "Mô tả worklog là bắt buộc.",
    });
  } else if (isGeneric(comment, phrases)) {
    violations.push({
      code: "DESC_GENERIC",
      level: "warn",
      message: "Mô tả quá chung hoặc quá ngắn. Cần ít nhất 15 ký tự, 3 từ, và nói rõ việc đã làm.",
    });
  }

  const workDate = workDateKey(input.startedAt, tz);
  const allowed = allowedLogDates(now, calendar, tz);
  if (workDate !== allowed.today && workDate !== allowed.previous) {
    violations.push({
      code: "BACKDATE_LIMIT",
      level: "block",
      message: "Chỉ được log cho hôm nay hoặc ngày làm việc liền trước. Log bù xa hơn cần Lead duyệt.",
    });
  }

  if (input.timeSpentSeconds > TARGET_SECONDS) {
    violations.push({
      code: "SINGLE_LOG_OVER_8H",
      level: "block",
      message: "Một worklog không được dài hơn 8 giờ.",
    });
  }

  const total = (input.alreadyLoggedSeconds ?? 0) + input.timeSpentSeconds;
  const overtimeOk = Boolean(input.overtime) && Boolean(input.overtimeReason?.trim());
  if (total > TARGET_SECONDS && !overtimeOk) {
    violations.push({
      code: "DAY_OVER_8H",
      level: "block",
      message: "Tổng giờ trong ngày vượt 8h. Tick OT và nhập lý do để tiếp tục.",
    });
  }

  const afterHours = startedMinutes(input.startedAt, tz) > 18 * 60;
  const offDay = !isWorkingDay(workDate, calendar);
  if ((afterHours || offDay) && !input.overtime) {
    violations.push({
      code: "WEEKEND_OR_AFTER_18H",
      level: "block",
      message: "Log sau 18h hoặc vào ngày nghỉ cần tick OT.",
    });
  }

  if (input.issueKnown) {
    if (input.statusCategory === "done" && !input.isLeader) {
      violations.push({
        code: "ISSUE_DONE",
        level: "block",
        message: "Không log vào issue đã Done hoặc Closed. Lead có thể bỏ qua.",
      });
    }
    if (input.isAssignee === false) {
      violations.push({
        code: "NOT_ASSIGNEE",
        level: "warn",
        message: "Issue này không được giao cho bạn.",
      });
    }
    if (input.isInProgress === false) {
      violations.push({
        code: "NOT_IN_PROGRESS",
        level: "warn",
        message: "Issue chưa ở In Progress.",
      });
    }
  }

  const sameDay = input.sameDayComments ?? [];
  if (comment.trim() && sameDay.some((other) => descriptionSimilarity(comment, other) >= 0.9)) {
    violations.push({
      code: "DUPLICATE",
      level: "warn",
      message: "Đã có worklog cùng issue, cùng ngày, với mô tả gần giống.",
    });
  }

  if ((input.sameDescriptionDayCount ?? 0) >= 2) {
    violations.push({
      code: "SAME_DESC_MULTI_DAY",
      level: "warn",
      message: "Cùng một mô tả trên nhiều ngày. Nên tách sub-task nếu việc này còn kéo dài.",
    });
  }

  return violations;
}

export function applyEnforcement(
  violations: PolicyViolation[],
  mode: EnforcementMode
): PolicyViolation[] {
  if (mode === "block") return violations;
  return violations.map((item) => (item.level === "block" ? { ...item, level: "warn" } : item));
}

export function hasBlock(violations: PolicyViolation[]): boolean {
  return violations.some((item) => item.level === "block");
}

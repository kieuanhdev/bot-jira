import { addDaysToKey, businessDaysInclusive, diffDays, type DateKey } from "@/lib/date";
import { isWorkingDay, type WorkingCalendar } from "@/lib/date/working-calendar";
import { dayTargets, formatClock } from "@/lib/worklogs/policy";
import type {
  MemberViolations,
  ViolationItem,
  ViolationKind,
  ViolationLevel,
} from "./types";

/** An in-progress task with no status change for this many business days is "tẩu hỏa nhập ma". */
export const STALE_BUSINESS_DAYS = 4;

/** The board only counts violations from this date on (December 2026). */
export const VIOLATIONS_START_DATE: DateKey = "2026-12-01";

export const VIOLATION_KINDS: ViolationKind[] = ["overdue", "no_worklog", "stale", "no_estimate"];

export const VIOLATION_KIND_META: Record<ViolationKind, { label: string; joke: string }> = {
  overdue: {
    label: "Độ kiếp thất bại",
    joke: "Lôi kiếp đánh trúng, tu vi đình trệ, chưa thể xuất quan.",
  },
  no_worklog: {
    label: "Bế quan quên ghi chép",
    joke: "Tu luyện cả ngày nhưng không lưu vào Ngọc Giản, coi như công cốc.",
  },
  stale: {
    label: "Tẩu hỏa nhập ma",
    joke: "Nhập định quá lâu không động tĩnh, nghi ngờ đã lạc vào huyễn cảnh.",
  },
  no_estimate: {
    label: "Chưa đo lường linh khí",
    joke: "Tự ý hành động mà không lượng sức mình.",
  },
};

const LEVELS: Array<{ min: number; level: ViolationLevel }> = [
  {
    min: 4,
    level: {
      id: "phe_bo_tu_vi",
      label: "Phế bỏ tu vi",
      hint: "Đày xuống phàm trần — mời chưởng môn/PM vào uống trà đàm đạo.",
    },
  },
  {
    min: 3,
    level: {
      id: "tau_hoa_nhap_ma",
      label: "Tẩu hỏa nhập ma",
      hint: "Báo động đỏ, có nguy cơ rớt cảnh giới.",
    },
  },
  {
    min: 2,
    level: {
      id: "tam_ma_chom_no",
      label: "Tâm ma chớm nở",
      hint: "Cần tĩnh tâm bế quan giải quyết dứt điểm.",
    },
  },
  {
    min: 1,
    level: {
      id: "linh_khi_bat_on",
      label: "Linh khí bất ổn",
      hint: "Nhắc nhẹ, uống ngụm trà định thần lại.",
    },
  },
];

/** Maps a violation count to the "Cảnh giới sa đọa" shown on the board. Null when clean. */
export function violationLevel(total: number): ViolationLevel | null {
  return LEVELS.find((entry) => total >= entry.min)?.level ?? null;
}

export interface ViolationUser {
  id: string;
  displayName: string;
  jiraUsername: string | null;
  /** Lower-cased Jira aliases used to match `IssueCache.assigneeJira`. */
  aliases: string[];
}

export interface ViolationIssue {
  jiraKey: string;
  projectKey: string;
  summary: string;
  type: string;
  status: string;
  statusCategory: string;
  assigneeJira: string | null;
  dueDate: Date | null;
  statusChangedAt: Date | null;
  updatedAt: Date | null;
  points: number | null;
}

export interface ViolationLeave {
  userId: string;
  date: string;
  half: boolean;
}

export interface CalculateViolationsInput {
  users: ViolationUser[];
  issues: ViolationIssue[];
  /** Logged seconds keyed by `${userId}:${workDate}`. */
  loggedSeconds: Map<string, number>;
  leaves: ViolationLeave[];
  calendar: WorkingCalendar;
  /** Inclusive worklog window; days after `worklogTo` are never checked. */
  worklogFrom: DateKey;
  worklogTo: DateKey;
  /** Today's date key, used for overdue and stale age. */
  today: DateKey;
  /** Converts a Date to a calendar key in the app timezone. */
  toKey: (value: Date) => DateKey;
}

function emptyCounts(): Record<ViolationKind, number> {
  return { overdue: 0, no_worklog: 0, stale: 0, no_estimate: 0 };
}

const isSubTask = (type: string) => /sub[\s-]?task/i.test(type);

export function calculateViolations(input: CalculateViolationsInput): MemberViolations[] {
  const { calendar, worklogFrom, worklogTo, today } = input;
  const byAlias = new Map<string, string>();
  for (const user of input.users) {
    for (const alias of user.aliases) byAlias.set(alias, user.id);
  }
  const leaveByKey = new Map(input.leaves.map((leave) => [`${leave.userId}:${leave.date}`, leave]));
  const itemsByUser = new Map<string, ViolationItem[]>(input.users.map((user) => [user.id, []]));

  // 1. Task-based violations (current snapshot).
  for (const issue of input.issues) {
    if (issue.statusCategory === "done") continue;
    const userId = issue.assigneeJira ? byAlias.get(issue.assigneeJira.toLowerCase()) : undefined;
    const items = userId ? itemsByUser.get(userId) : undefined;
    if (!items) continue;
    const base = { jiraKey: issue.jiraKey, projectKey: issue.projectKey, title: issue.summary };

    if (issue.dueDate) {
      const dueKey = input.toKey(issue.dueDate);
      const lateDays = diffDays(dueKey, today);
      // Deadlines that fell before the start date are not penalised.
      if (lateDays > 0 && dueKey >= VIOLATIONS_START_DATE) {
        items.push({
          ...base,
          kind: "overdue",
          detail: `Trễ hẹn ${lateDays} ngày (due ${dueKey})`,
          amount: lateDays,
          date: dueKey,
        });
      }
    }

    // Stale / missing-points checks only make sense for work that has actually started.
    if (issue.statusCategory !== "indeterminate") continue;

    const changedAt = issue.statusChangedAt ?? issue.updatedAt;
    if (changedAt) {
      // Idle time only counts from the start date.
      const rawKey = input.toKey(changedAt);
      const changedKey = rawKey < VIOLATIONS_START_DATE ? VIOLATIONS_START_DATE : rawKey;
      const idleDays = businessDaysInclusive(addDaysToKey(changedKey, 1), today);
      if (idleDays >= STALE_BUSINESS_DAYS) {
        items.push({
          ...base,
          kind: "stale",
          detail: `"${issue.status}" ${idleDays} ngày làm việc chưa nhúc nhích`,
          amount: idleDays,
          date: changedKey,
        });
      }
    }

    if (today >= VIOLATIONS_START_DATE && issue.points == null && !isSubTask(issue.type)) {
      items.push({
        ...base,
        kind: "no_estimate",
        detail: "Đang làm nhưng chưa có Story Point",
        amount: 0,
        date: null,
      });
    }
  }

  // 2. Worklog violations: every finished working day below the minimum hours.
  const days: DateKey[] = [];
  const firstDay = worklogFrom < VIOLATIONS_START_DATE ? VIOLATIONS_START_DATE : worklogFrom;
  for (let cursor = firstDay; cursor <= worklogTo; cursor = addDaysToKey(cursor, 1)) {
    if (isWorkingDay(cursor, calendar)) days.push(cursor);
  }
  for (const user of input.users) {
    const items = itemsByUser.get(user.id)!;
    for (const workDate of days) {
      const leave = leaveByKey.get(`${user.id}:${workDate}`);
      if (leave && !leave.half) continue;
      const seconds = input.loggedSeconds.get(`${user.id}:${workDate}`) ?? 0;
      const { minSeconds } = dayTargets(Boolean(leave?.half));
      if (seconds >= minSeconds) continue;
      items.push({
        kind: "no_worklog",
        jiraKey: null,
        projectKey: null,
        title: seconds === 0 ? "Không log work" : "Log work thiếu giờ",
        detail:
          seconds === 0
            ? `Ngày ${workDate}: chưa log giờ nào`
            : `Ngày ${workDate}: mới log ${formatClock(seconds)} (cần tối thiểu ${formatClock(minSeconds)})`,
        amount: seconds,
        date: workDate,
      });
    }
  }

  const result: MemberViolations[] = [];
  for (const user of input.users) {
    const items = itemsByUser.get(user.id)!;
    const level = violationLevel(items.length);
    if (!level) continue;
    const counts = emptyCounts();
    for (const item of items) counts[item.kind] += 1;
    items.sort(
      (a, b) =>
        VIOLATION_KINDS.indexOf(a.kind) - VIOLATION_KINDS.indexOf(b.kind) || b.amount - a.amount
    );
    result.push({
      userId: user.id,
      displayName: user.displayName,
      jiraUsername: user.jiraUsername,
      counts,
      total: items.length,
      level,
      items,
    });
  }
  return result.sort(
    (a, b) => b.total - a.total || a.displayName.localeCompare(b.displayName, "vi")
  );
}

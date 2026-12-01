import { SECONDS_PER_DAY } from "@/lib/format/time";
import { DEFAULT_CYCLE_TIME_UPPER_DAYS, DEFAULT_CYCLE_TIME_WARNING_DAYS } from "@/lib/bulk/work-criteria-policy";

/**
 * Story-point reference from "Tiêu chí đánh giá Story Point" and the
 * "Quy chuẩn làm việc chung trên Jira" cycle-time baseline. A point is a
 * relative size, not hours: the day/hour ranges below are only a baseline to
 * help people picture the size and to spot a mismatch with worklog.
 */
export type PointGuide = {
  points: number;
  meaning: string;
  /** Expected cycle time in working days (lower / upper bound). */
  lowerDays: number;
  upperDays: number;
  /** Bot flags the task as overdue past this many working days. */
  warnDays: number;
  note?: string;
};

export const POINT_GUIDE: Record<number, PointGuide> = {
  1: {
    points: 1,
    meaning: "Thay đổi rất nhỏ, phạm vi rõ, ít/không phụ thuộc, dễ kiểm thử.",
    lowerDays: 0.5,
    upperDays: DEFAULT_CYCLE_TIME_UPPER_DAYS[1],
    warnDays: DEFAULT_CYCLE_TIME_WARNING_DAYS[1],
  },
  2: {
    points: 2,
    meaning: "Việc nhỏ, có vài bước xử lý nhưng ít rủi ro.",
    lowerDays: 1,
    upperDays: DEFAULT_CYCLE_TIME_UPPER_DAYS[2],
    warnDays: DEFAULT_CYCLE_TIME_WARNING_DAYS[2],
  },
  3: {
    points: 3,
    meaning: "Nhiều bước hoặc một tích hợp đơn giản; phạm vi vẫn tương đối rõ.",
    lowerDays: 1.5,
    upperDays: DEFAULT_CYCLE_TIME_UPPER_DAYS[3],
    warnDays: DEFAULT_CYCLE_TIME_WARNING_DAYS[3],
  },
  5: {
    points: 5,
    meaning: "Việc trung bình, nhiều thành phần, test hoặc phụ thuộc cần phối hợp.",
    lowerDays: 2.5,
    upperDays: DEFAULT_CYCLE_TIME_UPPER_DAYS[5],
    warnDays: DEFAULT_CYCLE_TIME_WARNING_DAYS[5],
  },
  8: {
    points: 8,
    meaning: "Việc lớn, phức tạp hoặc rủi ro/không chắc chắn đáng kể; cân nhắc tách nhỏ.",
    lowerDays: 4,
    upperDays: DEFAULT_CYCLE_TIME_UPPER_DAYS[8],
    warnDays: DEFAULT_CYCLE_TIME_WARNING_DAYS[8],
    note: "Cần rà soát kỹ rủi ro khi triển khai.",
  },
  13: {
    points: 13,
    meaning: "Rất lớn hoặc chưa đủ rõ để cam kết; phải tách nhỏ trước khi đưa vào Sprint/Kanban.",
    lowerDays: 6,
    upperDays: DEFAULT_CYCLE_TIME_UPPER_DAYS[13],
    warnDays: DEFAULT_CYCLE_TIME_WARNING_DAYS[13],
    note: "Khuyến nghị tách nhỏ ticket.",
  },
};

export function getPointGuide(points: number | null | undefined): PointGuide | null {
  if (points == null) return null;
  return POINT_GUIDE[points] ?? null;
}

function formatDays(days: number): string {
  return Number.isInteger(days) ? String(days) : String(days).replace(/\.0+$/, "");
}

function formatHours(days: number): string {
  const hours = days * 8;
  return `${Number.isInteger(hours) ? hours : hours.toFixed(1)}h`;
}

/** "0.5–1 ngày làm việc (4h–8h)". */
export function pointDurationLabel(guide: PointGuide): string {
  return `${formatDays(guide.lowerDays)}–${formatDays(guide.upperDays)} ngày làm việc (${formatHours(guide.lowerDays)}–${formatHours(guide.upperDays)})`;
}

/** One-line tooltip text for a point value. */
export function pointTooltip(points: number): string {
  const guide = getPointGuide(points);
  if (!guide) return `${points} điểm`;
  return `${points} điểm ≈ ${pointDurationLabel(guide)}. ${guide.meaning} Bot cảnh báo khi > ${formatDays(guide.warnDays)} ngày. Chỉ là mốc tham chiếu, không phải số giờ chính xác.`;
}

/**
 * Reference estimate (seconds) for a task that has points but no Original
 * Estimate: the upper bound of the expected cycle time, the same figure the
 * Due Date rule uses. Null when points are missing or off the scale.
 */
export function referenceEstimateSeconds(points: number | null | undefined): number | null {
  const guide = getPointGuide(points);
  return guide ? Math.round(guide.upperDays * SECONDS_PER_DAY) : null;
}

export const MAX_SUBTASK_SECONDS = SECONDS_PER_DAY;
/** Logged time above this multiple of the points baseline looks like a mismatch worth reviewing. */
export const OVER_BASELINE_FACTOR = 1.5;

/**
 * Soft hints from the Log Work rules: a task estimated above one working day
 * should be split into sub-tasks (2-8h each), and time far above what its
 * points imply suggests the points or the task type are wrong. Empty when fine.
 */
export function sizeHints(input: {
  points?: number | null;
  originalSeconds?: number | null;
  spentSeconds?: number | null;
  plannedSeconds?: number;
}): string[] {
  const hints: string[] = [];
  const { points, originalSeconds, spentSeconds, plannedSeconds = 0 } = input;
  if (originalSeconds != null && originalSeconds > MAX_SUBTASK_SECONDS) {
    hints.push("Estimate lớn hơn 1 ngày làm việc. Nên tách thành sub-task 2–8h, mỗi sub-task một PR.");
  }
  const reference = referenceEstimateSeconds(points);
  const total = (spentSeconds ?? 0) + plannedSeconds;
  if (reference != null && total > reference * OVER_BASELINE_FACTOR) {
    hints.push(
      `Đã log và dự kiến log ${(total / 3600).toFixed(1).replace(/\.0$/, "")}h, vượt xa mốc ${points} điểm (~${(reference / 3600).toFixed(0)}h). Kiểm tra lại điểm, loại task hoặc phạm vi.`
    );
  }
  return hints;
}

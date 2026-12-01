export type ViolationKind = "overdue" | "no_worklog" | "stale" | "no_estimate";

export type ViolationRange = "week" | "month";

export type ViolationLevelId = "linh_khi_bat_on" | "tam_ma_chom_no" | "tau_hoa_nhap_ma" | "phe_bo_tu_vi";

export interface ViolationItem {
  kind: ViolationKind;
  /** Issue key for task-based violations; null for per-day worklog violations. */
  jiraKey: string | null;
  projectKey: string | null;
  title: string;
  detail: string;
  /** Overdue days, stale business days, or logged seconds on a short day. */
  amount: number;
  /** `YYYY-MM-DD` the violation refers to (due date, status-change date or work date). */
  date: string | null;
}

export interface ViolationLevel {
  id: ViolationLevelId;
  label: string;
  hint: string;
}

export interface MemberViolations {
  userId: string;
  displayName: string;
  jiraUsername: string | null;
  counts: Record<ViolationKind, number>;
  total: number;
  level: ViolationLevel;
  items: ViolationItem[];
}

export interface ViolationsResponse {
  range: ViolationRange;
  periodLabel: string;
  /** Inclusive `YYYY-MM-DD` window used for the worklog check (up to yesterday). */
  worklogFrom: string;
  worklogTo: string;
  generatedAt: string;
  scope: "all" | "projects";
  scopeProjects: string[];
  summary: {
    members: number;
    violators: number;
    totals: Record<ViolationKind, number>;
  };
  members: MemberViolations[];
}

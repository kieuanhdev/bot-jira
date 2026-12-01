import { describe, expect, it } from "vitest";
import { toDateKey } from "@/lib/date";
import { calculateViolations, violationLevel, type ViolationIssue } from "./calculator";

const calendar = { holidays: [], weekendDays: [0, 6] };
const toKey = (value: Date) => toDateKey(value);
// today is Thu 2026-12-10; the window is Tue 12-08 .. Wed 12-09.
const base = {
  users: [{ id: "u1", displayName: "An", jiraUsername: "an_mb", aliases: ["an", "an_mb"] }],
  issues: [] as ViolationIssue[],
  loggedSeconds: new Map<string, number>(),
  leaves: [],
  calendar,
  worklogFrom: "2026-12-08",
  worklogTo: "2026-12-09",
  today: "2026-12-10",
  toKey,
};

const issue = (over: Partial<ViolationIssue>): ViolationIssue => ({
  jiraKey: "EPM-1",
  projectKey: "EPM",
  summary: "Task",
  type: "Task",
  status: "In Progress",
  statusCategory: "indeterminate",
  assigneeJira: "an_mb",
  dueDate: null,
  statusChangedAt: new Date("2026-12-10T01:00:00Z"),
  updatedAt: null,
  points: 3,
  ...over,
});

describe("violationLevel", () => {
  it("maps counts to the sa đọa ladder", () => {
    expect(violationLevel(0)).toBeNull();
    expect(violationLevel(1)?.id).toBe("linh_khi_bat_on");
    expect(violationLevel(2)?.id).toBe("tam_ma_chom_no");
    expect(violationLevel(3)?.id).toBe("tau_hoa_nhap_ma");
    expect(violationLevel(9)?.id).toBe("phe_bo_tu_vi");
  });
});

describe("start date", () => {
  it("ignores worklog days and deadlines before December 2026", () => {
    const out = calculateViolations({
      ...base,
      worklogFrom: "2026-11-25",
      worklogTo: "2026-12-01",
      today: "2026-12-02",
      issues: [issue({ dueDate: new Date("2026-11-20T00:00:00Z"), statusChangedAt: new Date("2026-11-20T01:00:00Z") })],
      loggedSeconds: new Map([["u1:2026-12-01", 8 * 3600]]),
    });
    expect(out).toHaveLength(0);
  });
});

describe("calculateViolations", () => {
  it("flags every finished working day without enough logged hours", () => {
    const out = calculateViolations({
      ...base,
      loggedSeconds: new Map([["u1:2026-12-09", 8 * 3600]]),
    });
    expect(out).toHaveLength(1);
    expect(out[0].counts.no_worklog).toBe(1);
    expect(out[0].items[0].date).toBe("2026-12-08");
  });

  it("skips full leave days and relaxes half days", () => {
    const out = calculateViolations({
      ...base,
      leaves: [
        { userId: "u1", date: "2026-12-08", half: false },
        { userId: "u1", date: "2026-12-09", half: true },
      ],
      loggedSeconds: new Map([["u1:2026-12-09", 4 * 3600]]),
    });
    expect(out).toHaveLength(0);
  });

  it("reports overdue, stale and unestimated in-progress tasks", () => {
    const out = calculateViolations({
      ...base,
      loggedSeconds: new Map([
        ["u1:2026-12-08", 8 * 3600],
        ["u1:2026-12-09", 8 * 3600],
      ]),
      issues: [
        issue({ jiraKey: "EPM-1", dueDate: new Date("2026-12-08T00:00:00Z") }),
        issue({ jiraKey: "EPM-2", statusChangedAt: new Date("2026-12-01T01:00:00Z") }),
        issue({ jiraKey: "EPM-3", points: null }),
        issue({ jiraKey: "EPM-4", points: null, type: "Sub-task" }),
        issue({ jiraKey: "EPM-5", statusCategory: "done", dueDate: new Date("2026-12-01T00:00:00Z") }),
        issue({ jiraKey: "EPM-6", assigneeJira: "someone_else", dueDate: new Date("2026-12-01T00:00:00Z") }),
      ],
    });
    expect(out).toHaveLength(1);
    expect(out[0].counts).toEqual({ overdue: 1, no_worklog: 0, stale: 1, no_estimate: 1 });
    expect(out[0].total).toBe(3);
    expect(out[0].level.id).toBe("tau_hoa_nhap_ma");
  });

  it("does not count a not-yet-started overdue task as stale or unestimated", () => {
    const out = calculateViolations({
      ...base,
      loggedSeconds: new Map([
        ["u1:2026-12-08", 8 * 3600],
        ["u1:2026-12-09", 8 * 3600],
      ]),
      issues: [
        issue({
          statusCategory: "new",
          points: null,
          dueDate: new Date("2026-12-07T00:00:00Z"),
          statusChangedAt: new Date("2026-12-01T00:00:00Z"),
        }),
      ],
    });
    expect(out[0].counts).toEqual({ overdue: 1, no_worklog: 0, stale: 0, no_estimate: 0 });
  });
});

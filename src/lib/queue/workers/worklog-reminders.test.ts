import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  users: vi.fn(),
  leave: vi.fn(),
  notification: vi.fn(),
  worklogs: vi.fn(),
  notifyUser: vi.fn(),
  ensureToken: vi.fn(),
  warnExpiring: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: { findMany: mocks.users },
    leaveDay: { findUnique: mocks.leave },
    notification: { findFirst: mocks.notification },
    worklog: { findMany: mocks.worklogs },
    projectMember: { findMany: async () => [] },
  },
}));
vi.mock("@/lib/worklogs/context", () => ({
  loadWorkingCalendar: async () => ({ holidays: [], weekendDays: [0, 6] }),
}));
vi.mock("@/lib/notify", () => ({ notifyUser: mocks.notifyUser }));
vi.mock("@/lib/worklogs/token-alerts", () => ({
  ensureJiraTokenUsable: mocks.ensureToken,
  warnExpiringJiraTokens: mocks.warnExpiring,
}));

import { runWorklogReminderEod, runWorklogReviewMorning } from "./worklog-reminders";

// Tuesday 1 Dec 2026, 10:00 in Vietnam: outside the 17:00-19:59 window.
const morning = new Date("2026-12-01T10:00:00+07:00");
// Saturday 5 Dec 2026, 17:30 in Vietnam: inside the window but not a working day.
const saturday = new Date("2026-12-05T17:30:00+07:00");

describe("worklog reminder force flag", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.users.mockResolvedValue([
      { id: "u1", displayName: "An", jiraUsername: "an", preferences: null },
    ]);
    mocks.leave.mockResolvedValue(null);
    mocks.notification.mockResolvedValue(null);
    mocks.worklogs.mockResolvedValue([]);
    mocks.ensureToken.mockResolvedValue({ usable: true, alerted: false, valid: true });
    mocks.warnExpiring.mockResolvedValue(0);
  });

  it("skips outside the window on a scheduled run", async () => {
    const result = await runWorklogReminderEod(morning);
    expect(result).toMatchObject({ skipped: true, reason: "outside_reminder_window" });
    expect(mocks.notifyUser).not.toHaveBeenCalled();
  });

  it("skips on a non-working day on a scheduled run", async () => {
    const result = await runWorklogReminderEod(saturday);
    expect(result).toMatchObject({ skipped: true, reason: "not_a_working_day" });
  });

  it("runs outside the window and on a weekend when forced", async () => {
    for (const now of [morning, saturday]) {
      mocks.notifyUser.mockClear();
      const result = await runWorklogReminderEod(now, { force: true });
      expect(result).toMatchObject({ ok: true, stats: { notified: 1 } });
      expect(mocks.notifyUser).toHaveBeenCalledWith("u1", expect.objectContaining({ type: "worklog" }));
    }
  });

  it("still sends at most once per day when forced", async () => {
    mocks.notification.mockResolvedValue({ id: "already" });
    const result = await runWorklogReminderEod(morning, { force: true });
    expect(result).toMatchObject({ ok: true, stats: { notified: 0 } });
    expect(mocks.notifyUser).not.toHaveBeenCalled();
  });

  it("sends no log-work reminder when the Jira token is dead", async () => {
    mocks.ensureToken.mockResolvedValue({ usable: false, alerted: true, valid: false });
    const result = await runWorklogReminderEod(morning, { force: true });
    expect(result).toMatchObject({ ok: true, stats: { notified: 0, tokenInvalid: 1 } });
    expect(mocks.notifyUser).not.toHaveBeenCalled();
  });

  it("still reminds when the token check is inconclusive", async () => {
    mocks.ensureToken.mockResolvedValue({ usable: true, alerted: false, valid: false });
    const result = await runWorklogReminderEod(morning, { force: true });
    expect(result).toMatchObject({ ok: true, stats: { notified: 1 } });
  });
});

describe("morning review token checks", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.users.mockResolvedValue([
      { id: "u1", displayName: "An", jiraUsername: "an", preferences: null },
    ]);
    mocks.leave.mockResolvedValue(null);
    mocks.notification.mockResolvedValue(null);
    mocks.worklogs.mockResolvedValue([]);
    mocks.warnExpiring.mockResolvedValue(1);
  });

  it("warns about expiring tokens for a working token and still reminds", async () => {
    mocks.ensureToken.mockResolvedValue({ usable: true, alerted: false, valid: true });
    const result = await runWorklogReviewMorning(morning, { force: true });
    expect(mocks.warnExpiring).toHaveBeenCalledWith(expect.objectContaining({ id: "u1" }), morning);
    expect(result).toMatchObject({ ok: true, stats: { reminded: 1, tokenExpiring: 1 } });
  });

  it("skips the expiry check and the reminder for a dead token", async () => {
    mocks.ensureToken.mockResolvedValue({ usable: false, alerted: false, valid: false });
    const result = await runWorklogReviewMorning(morning, { force: true });
    expect(mocks.warnExpiring).not.toHaveBeenCalled();
    expect(result).toMatchObject({ ok: true, stats: { reminded: 0, tokenInvalid: 0 } });
    expect(mocks.notifyUser).not.toHaveBeenCalled();
  });
});

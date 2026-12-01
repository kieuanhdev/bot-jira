import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  users: vi.fn(),
  leave: vi.fn(),
  notification: vi.fn(),
  worklogs: vi.fn(),
  notifyUser: vi.fn(),
  ensureToken: vi.fn(),
  warnExpiring: vi.fn(),
  queueDigestItem: vi.fn(),
  digestItemExists: vi.fn(),
  flag: vi.fn(),
  flagUpsert: vi.fn(),
  team: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: { findMany: mocks.users },
    leaveDay: { findUnique: mocks.leave, findMany: async () => [] },
    notification: { findFirst: mocks.notification },
    worklog: { findMany: mocks.worklogs },
    worklogFlag: { findUnique: mocks.flag, upsert: mocks.flagUpsert },
    projectMember: { findMany: async () => [] },
  },
}));
vi.mock("@/lib/worklogs/context", () => ({
  loadWorkingCalendar: async () => ({ holidays: [], weekendDays: [0, 6] }),
}));
vi.mock("@/lib/worklogs/team", () => ({ loadProjectTeams: async () => mocks.team() }));
vi.mock("@/lib/notify", () => ({ notifyUser: mocks.notifyUser }));
vi.mock("@/lib/notify/morning-digest-store", () => ({
  queueDigestItem: mocks.queueDigestItem,
  digestItemExists: mocks.digestItemExists,
}));
vi.mock("@/lib/worklogs/token-alerts", () => ({
  ensureJiraTokenUsable: mocks.ensureToken,
  warnExpiringJiraTokens: mocks.warnExpiring,
}));

import { runWorklogEscalate, runWorklogReminderEod, runWorklogReviewMorning } from "./worklog-reminders";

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
    mocks.digestItemExists.mockResolvedValue(false);
  });

  it("queues a self digest item instead of notifying directly", async () => {
    mocks.ensureToken.mockResolvedValue({ usable: true, alerted: false, valid: true });
    await runWorklogReviewMorning(morning, { force: true });
    expect(mocks.queueDigestItem).toHaveBeenCalledWith(
      "u1",
      expect.objectContaining({ section: "self", kind: "worklog_missing", eventKey: "worklog-morning:u1:2026-11-30" })
    );
    expect(mocks.notifyUser).not.toHaveBeenCalled();
  });

  it("does not queue again when the digest item already exists", async () => {
    mocks.ensureToken.mockResolvedValue({ usable: true, alerted: false, valid: true });
    mocks.digestItemExists.mockResolvedValue(true);
    const result = await runWorklogReviewMorning(morning, { force: true });
    expect(result).toMatchObject({ ok: true, stats: { reminded: 0 } });
    expect(mocks.queueDigestItem).not.toHaveBeenCalled();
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

describe("escalation through the digest", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.users.mockResolvedValue([
      { id: "u1", displayName: "An", jiraUsername: "an", preferences: null },
    ]);
    mocks.worklogs.mockResolvedValue([]);
    mocks.flag.mockResolvedValue({ id: "flag" });
    mocks.team.mockReturnValue([
      { userId: "u1", projectKey: "P", role: "member", name: "An" },
      { userId: "lead", projectKey: "P", role: "leader", name: "Lan" },
    ]);
  });

  it("queues one lead digest item per leader when two days are short", async () => {
    mocks.flag.mockResolvedValue(null);
    mocks.flagUpsert.mockResolvedValue({});
    const result = await runWorklogEscalate(morning, { force: true });
    expect(result).toMatchObject({ ok: true, stats: { escalated: 1 } });
    expect(mocks.queueDigestItem).toHaveBeenCalledWith(
      "lead",
      expect.objectContaining({ section: "lead", kind: "worklog_escalate", eventKey: "worklog-escalate:u1:lead:2026-11-30" })
    );
    expect(mocks.notifyUser).not.toHaveBeenCalled();
  });

  it("does not re-queue when a consecutive flag already exists", async () => {
    const result = await runWorklogEscalate(morning, { force: true });
    expect(result).toMatchObject({ ok: true, stats: { escalated: 0 } });
    expect(mocks.queueDigestItem).not.toHaveBeenCalled();
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findFirst: vi.fn(),
  notifyUser: vi.fn(),
  validity: vi.fn(),
  expiring: vi.fn(),
  auth: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: { notification: { findFirst: mocks.findFirst } } }));
vi.mock("@/lib/notify", () => ({ notifyUser: mocks.notifyUser }));
vi.mock("@/lib/user-creds", () => ({ userJiraAuth: mocks.auth }));
vi.mock("@/lib/jira/token-health", () => ({
  checkJiraTokenValidity: mocks.validity,
  listExpiringJiraTokens: mocks.expiring,
}));

import { ensureJiraTokenUsable, warnExpiringJiraTokens, type TokenAlertUser } from "./token-alerts";

const verifiedAt = new Date("2026-11-20T03:00:00.000Z");
const user: TokenAlertUser = {
  id: "u1",
  jiraUserEnc: "enc-user",
  jiraTokenEnc: "enc-token",
  jiraAuth: "Bearer",
  jiraVerifiedAt: verifiedAt,
};
const NOW = new Date("2026-12-01T02:30:00.000Z");

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockReturnValue({ user: "an", token: "t", authMode: "Bearer" });
  mocks.findFirst.mockResolvedValue(null);
  mocks.expiring.mockResolvedValue([]);
});

describe("ensureJiraTokenUsable", () => {
  it("keeps reminders for a working token", async () => {
    mocks.validity.mockResolvedValue("valid");
    await expect(ensureJiraTokenUsable(user)).resolves.toEqual({ usable: true, alerted: false, valid: true });
    expect(mocks.notifyUser).not.toHaveBeenCalled();
  });

  it("keeps reminders when Jira cannot be reached", async () => {
    mocks.validity.mockResolvedValue("unknown");
    await expect(ensureJiraTokenUsable(user)).resolves.toEqual({ usable: true, alerted: false, valid: false });
    expect(mocks.notifyUser).not.toHaveBeenCalled();
  });

  it("keeps reminders without calling Jira when the credential cannot be read", async () => {
    mocks.auth.mockReturnValue(null);
    await expect(ensureJiraTokenUsable(user)).resolves.toEqual({ usable: true, alerted: false, valid: false });
    expect(mocks.validity).not.toHaveBeenCalled();
  });

  it("pauses reminders and sends one reconnect notice for a dead token", async () => {
    mocks.validity.mockResolvedValue("invalid");
    await expect(ensureJiraTokenUsable(user)).resolves.toEqual({ usable: false, alerted: true, valid: false });
    expect(mocks.notifyUser).toHaveBeenCalledWith(
      "u1",
      expect.objectContaining({
        type: "worklog",
        severity: "danger",
        link: "/settings#jira",
        eventKey: `jira-token-invalid:u1:${verifiedAt.toISOString()}`,
      })
    );
  });

  it("does not repeat the reconnect notice for the same dead token", async () => {
    mocks.validity.mockResolvedValue("invalid");
    mocks.findFirst.mockResolvedValue({ id: "n1" });
    await expect(ensureJiraTokenUsable(user)).resolves.toEqual({ usable: false, alerted: false, valid: false });
    expect(mocks.notifyUser).not.toHaveBeenCalled();
  });
});

describe("warnExpiringJiraTokens", () => {
  it("warns once per expiring token with the Vietnam date", async () => {
    mocks.expiring.mockResolvedValue([
      // 17:30 UTC on 5 Dec is 00:30 on 6 Dec in Vietnam.
      { id: "7", name: "team-web", expiringAt: new Date("2026-12-05T17:30:00.000Z") },
    ]);
    await expect(warnExpiringJiraTokens(user, NOW)).resolves.toBe(1);
    expect(mocks.notifyUser).toHaveBeenCalledWith(
      "u1",
      expect.objectContaining({
        type: "worklog",
        severity: "warning",
        title: 'Token Jira "team-web" hết hạn ngày 06/12/2026',
        eventKey: "jira-token-expiring:u1:7",
      })
    );
  });

  it("skips a token that was already warned about", async () => {
    mocks.expiring.mockResolvedValue([{ id: "7", name: "team-web", expiringAt: new Date("2026-12-05T00:00:00.000Z") }]);
    mocks.findFirst.mockResolvedValue({ id: "n1" });
    await expect(warnExpiringJiraTokens(user, NOW)).resolves.toBe(0);
    expect(mocks.notifyUser).not.toHaveBeenCalled();
  });
});

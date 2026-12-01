import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  leaders: vi.fn(),
  boardUsers: vi.fn(),
  usersById: vi.fn(),
  issues: vi.fn(),
  projects: vi.fn(),
  authors: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    projectMember: { findMany: mocks.leaders },
    worklog: { findMany: mocks.boardUsers },
    user: { findMany: mocks.usersById },
    issueCache: { findMany: mocks.issues },
    jiraProject: { findMany: mocks.projects },
  },
}));
vi.mock("./persist", () => ({ loadAuthorUserMap: mocks.authors }));

import { loadProjectTeams } from "./team";
import { buildLeadersByUser } from "@/lib/queue/workers/worklog-reminders";

describe("loadProjectTeams", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.leaders.mockResolvedValue([{ projectKey: "POS", role: "leader", user: { id: "lead", displayName: "Vũ" } }]);
    mocks.boardUsers.mockResolvedValue([
      { projectKey: "POS", userId: "an" },
      { projectKey: "POS", userId: "lead" },
    ]);
    mocks.issues.mockResolvedValue([
      { projectKey: "POS", assigneeJira: "binh" },
      { projectKey: "POS", assigneeJira: "unknown.person" },
    ]);
    mocks.authors.mockResolvedValue(new Map([["binh", "binh-id"]]));
    mocks.usersById.mockResolvedValue([
      { id: "an", displayName: "An" },
      { id: "binh-id", displayName: "Bình" },
    ]);
  });

  it("merges leaders, recent loggers and current assignees, one entry per person", async () => {
    const team = await loadProjectTeams(["pos"]);
    expect(team).toEqual([
      { projectKey: "POS", userId: "lead", name: "Vũ", role: "leader", source: "leader" },
      { projectKey: "POS", userId: "an", name: "An", role: "member", source: "auto" },
      { projectKey: "POS", userId: "binh-id", name: "Bình", role: "member", source: "auto" },
    ]);
  });

});

describe("loadProjectTeams manual overrides", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.boardUsers.mockResolvedValue([{ projectKey: "POS", userId: "an" }]);
    mocks.issues.mockResolvedValue([]);
    mocks.authors.mockResolvedValue(new Map());
    mocks.usersById.mockResolvedValue([{ id: "an", displayName: "An" }]);
  });

  it("hides excluded people but never a leader", async () => {
    mocks.leaders.mockResolvedValue([
      { projectKey: "POS", role: "leader", user: { id: "lead", displayName: "Vũ" } },
      { projectKey: "POS", role: "excluded", user: { id: "an", displayName: "An" } },
      { projectKey: "POS", role: "excluded", user: { id: "lead", displayName: "Vũ" } },
    ]);
    const team = await loadProjectTeams(["POS"]);
    expect(team.map((member) => member.userId)).toEqual(["lead"]);
  });

  it("includes manually added members and marks their source", async () => {
    mocks.leaders.mockResolvedValue([{ projectKey: "POS", role: "member", user: { id: "zed", displayName: "Zed" } }]);
    const team = await loadProjectTeams(["POS"]);
    expect(team.find((member) => member.userId === "zed")?.source).toBe("manual");
    expect(team.find((member) => member.userId === "an")?.source).toBe("auto");
  });
});

describe("buildLeadersByUser", () => {
  it("maps each member to the leaders of all their projects, never themself", () => {
    const map = buildLeadersByUser([
      { projectKey: "POS", userId: "lead1", name: "L1", role: "leader", source: "leader" },
      { projectKey: "HR", userId: "lead2", name: "L2", role: "leader", source: "leader" },
      { projectKey: "POS", userId: "dev", name: "D", role: "member", source: "auto" },
      { projectKey: "HR", userId: "dev", name: "D", role: "member", source: "auto" },
    ]);
    expect([...(map.get("dev") ?? [])].sort()).toEqual(["lead1", "lead2"]);
    expect([...(map.get("lead1") ?? [])]).toEqual([]);
  });
});

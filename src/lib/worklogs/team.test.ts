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
    user: {
      findMany: (args: { where: { id?: unknown } }) => (args.where.id ? mocks.usersById(args) : mocks.boardUsers(args)),
    },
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
    mocks.leaders.mockResolvedValue([{ projectKey: "POS", user: { id: "lead", displayName: "Vũ" } }]);
    mocks.boardUsers.mockResolvedValue([
      { id: "an", displayName: "An", boardProjects: ["POS", "HR"] },
      { id: "lead", displayName: "Vũ", boardProjects: ["POS"] },
    ]);
    mocks.issues.mockResolvedValue([
      { projectKey: "POS", assigneeJira: "binh" },
      { projectKey: "POS", assigneeJira: "unknown.person" },
    ]);
    mocks.authors.mockResolvedValue(new Map([["binh", "binh-id"]]));
    mocks.usersById.mockResolvedValue([{ id: "binh-id", displayName: "Bình" }]);
  });

  it("merges leaders, board members and current assignees, one entry per person", async () => {
    const team = await loadProjectTeams(["pos"]);
    expect(team).toEqual([
      { projectKey: "POS", userId: "lead", name: "Vũ", role: "leader" },
      { projectKey: "POS", userId: "an", name: "An", role: "member" },
      { projectKey: "POS", userId: "binh-id", name: "Bình", role: "member" },
    ]);
  });

  it("ignores board projects outside the requested ones", async () => {
    const team = await loadProjectTeams(["POS"]);
    expect(team.some((member) => member.projectKey === "HR")).toBe(false);
  });
});

describe("buildLeadersByUser", () => {
  it("maps each member to the leaders of all their projects, never themself", () => {
    const map = buildLeadersByUser([
      { projectKey: "POS", userId: "lead1", name: "L1", role: "leader" },
      { projectKey: "HR", userId: "lead2", name: "L2", role: "leader" },
      { projectKey: "POS", userId: "dev", name: "D", role: "member" },
      { projectKey: "HR", userId: "dev", name: "D", role: "member" },
    ]);
    expect([...(map.get("dev") ?? [])].sort()).toEqual(["lead1", "lead2"]);
    expect([...(map.get("lead1") ?? [])]).toEqual([]);
  });
});

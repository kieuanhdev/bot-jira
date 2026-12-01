import { describe, expect, it } from "vitest";
import { buildLeaderboardIssueWhere } from "./issue-query";

const start = new Date("2026-11-01T00:00:00+07:00");
const end = new Date("2026-11-30T23:59:59.999+07:00");
const range = { gte: start, lte: end };
const scope = ["EPM", "CICM"];

describe("buildLeaderboardIssueWhere", () => {
  it("has no date bound for the all-time view", () => {
    expect(
      buildLeaderboardIssueWhere({ startDate: null, endDate: null, isCurrentPeriod: true }, scope)
    ).toEqual({ deletedAt: null, projectKey: { in: scope }, points: { not: null } });
  });

  it("keeps only issues completed in a past period", () => {
    const where = buildLeaderboardIssueWhere({ startDate: start, endDate: end, isCurrentPeriod: false }, scope);

    expect(where).toMatchObject({ deletedAt: null, projectKey: { in: scope }, points: { not: null } });
    expect(where.OR).toHaveLength(1);
    expect(JSON.stringify(where.OR)).not.toContain('"NOT"');
  });

  it("also keeps every open issue for the current period", () => {
    const where = buildLeaderboardIssueWhere({ startDate: start, endDate: end, isCurrentPeriod: true }, scope);

    expect(where.OR).toHaveLength(2);
    expect(where.OR?.[0]).toEqual({ NOT: { statusCategory: { equals: "done", mode: "insensitive" } } });
  });

  it("dates a done issue by completedAt, then statusChangedAt, updatedAt and createdAt", () => {
    const where = buildLeaderboardIssueWhere({ startDate: start, endDate: end, isCurrentPeriod: false }, scope);
    const done = where.OR?.[0] as { AND: [unknown, { OR: unknown[] }] };

    expect(done.AND[0]).toEqual({ statusCategory: { equals: "done", mode: "insensitive" } });
    expect(done.AND[1].OR).toEqual([
      { completedAt: range },
      { completedAt: null, statusChangedAt: range },
      { completedAt: null, statusChangedAt: null, updatedAt: range },
      { completedAt: null, statusChangedAt: null, updatedAt: null, createdAt: range },
    ]);
  });
});

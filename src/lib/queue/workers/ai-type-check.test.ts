import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
  create: vi.fn(),
  leaders: vi.fn(),
  commits: vi.fn(),
  generate: vi.fn(),
  notify: vi.fn(),
  env: { aiTypeCheck: true, llmProvider: "openai" },
  hasLlm: vi.fn(() => true),
  recordFailure: vi.fn(),
  clearFailure: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    issueCache: { findMany: mocks.findMany },
    aiTypeCheck: { create: mocks.create },
    projectMember: { findMany: mocks.leaders },
  },
}));
vi.mock("@/lib/ai", () => ({ aiProvider: { name: "openai:test" } }));
vi.mock("@/lib/ai/generate-json", () => ({ generateJson: mocks.generate }));
vi.mock("@/lib/worklogs/commits", () => ({ fetchIssueCommits: mocks.commits }));
vi.mock("@/lib/notify", () => ({ notifyUser: mocks.notify }));
vi.mock("@/lib/ai/failures", () => ({
  notWaitingAfterAiFailure: (kind: string, now: Date) => ({ aiFailures: { none: { kind, nextAttemptAt: { gt: now } } } }),
  recordAiFailure: mocks.recordFailure,
  clearAiFailure: mocks.clearFailure,
}));
vi.mock("@/lib/jira/sync-features", () => ({
  loadSyncPolicy: async () => ({ disabledKeys: () => [] }),
}));
vi.mock("../guard", () => ({
  env: mocks.env,
  hasLLMConfig: mocks.hasLlm,
  guard: (ok: boolean, reason: string) => ({ ok, skipped: true, reason }),
}));

import { runAiTypeCheck } from "./ai-type-check";

const issue = (key: string) => ({
  jiraKey: key,
  projectKey: "POS",
  summary: "Bug mobile nút thanh toán",
  description: "",
  type: "Bug",
  labels: [],
  branchLinks: [{ branch: { branch: `feature/${key}`, prTitle: `${key} fix promotion total` } }],
});

describe("runAiTypeCheck", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.env.aiTypeCheck = true;
    mocks.hasLlm.mockReturnValue(true);
    mocks.commits.mockResolvedValue([{ message: "fix: promotion total" }]);
    mocks.leaders.mockResolvedValue([{ userId: "lead1" }]);
    mocks.create.mockResolvedValue({});
    mocks.notify.mockResolvedValue({});
  });

  it("does nothing when the flag is off", async () => {
    mocks.env.aiTypeCheck = false;
    const result = await runAiTypeCheck();
    expect(result.skipped).toBe(true);
    expect(mocks.findMany).not.toHaveBeenCalled();
  });

  it("stores the verdict and tells the leaders about a confident mismatch", async () => {
    mocks.findMany.mockResolvedValue([issue("POS-1")]);
    mocks.generate.mockResolvedValue({ claimedArea: "mobile", actualArea: "backend", confidence: 0.9, reasoning: "Sửa API tính tiền." });
    const result = await runAiTypeCheck();
    expect(mocks.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ jiraKey: "POS-1", mismatch: true, claimedArea: "mobile", actualArea: "backend", model: "openai:test" }),
    });
    expect(mocks.notify).toHaveBeenCalledWith(
      "lead1",
      expect.objectContaining({ type: "ai", title: "POS-1 có thể bị ghi sai loại", eventKey: "ai-type-check:POS-1:lead1" })
    );
    expect(result.stats).toMatchObject({ checked: 1, mismatches: 1 });
  });

  it("records a matching task without notifying", async () => {
    mocks.findMany.mockResolvedValue([issue("POS-2")]);
    mocks.generate.mockResolvedValue({ claimedArea: "mobile", actualArea: "mobile", confidence: 0.95, reasoning: "" });
    await runAiTypeCheck();
    expect(mocks.create).toHaveBeenCalledWith({ data: expect.objectContaining({ mismatch: false }) });
    expect(mocks.notify).not.toHaveBeenCalled();
  });

  it("skips the AI call and records when there is no commit or PR", async () => {
    mocks.findMany.mockResolvedValue([{ ...issue("POS-3"), branchLinks: [{ branch: { branch: "x", prTitle: null } }] }]);
    mocks.commits.mockResolvedValue([]);
    await runAiTypeCheck();
    expect(mocks.generate).not.toHaveBeenCalled();
    expect(mocks.create).toHaveBeenCalledWith({ data: expect.objectContaining({ mismatch: false, model: "none" }) });
  });

  it("keeps going and reports when the AI fails for one task", async () => {
    mocks.findMany.mockResolvedValue([issue("POS-4"), issue("POS-5")]);
    mocks.generate
      .mockRejectedValueOnce(new Error("AI unavailable"))
      .mockResolvedValueOnce({ claimedArea: "ui", actualArea: "ui", confidence: 0.9, reasoning: "" });
    const result = await runAiTypeCheck();
    expect(result.stats).toMatchObject({ checked: 1 });
    expect(result.errors?.[0]).toContain("POS-4");
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(mocks.recordFailure).toHaveBeenCalledWith("type-check", "POS-4", expect.any(Error), expect.any(Date));
    expect(mocks.clearFailure).toHaveBeenCalledWith("type-check", "POS-5");
  });

  it("leaves out tasks still waiting after an earlier failure", async () => {
    mocks.findMany.mockResolvedValue([]);
    const now = new Date("2026-12-03T02:00:00Z");
    await runAiTypeCheck(now);
    expect(mocks.findMany.mock.calls[0][0].where).toMatchObject({
      aiFailures: { none: { kind: "type-check", nextAttemptAt: { gt: now } } },
    });
  });
});

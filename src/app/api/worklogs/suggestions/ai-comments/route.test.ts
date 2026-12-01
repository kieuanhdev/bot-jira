import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  hasOpenAiConfig: vi.fn(),
  collect: vi.fn(),
  generateJson: vi.fn(),
  logInfo: vi.fn(),
  logWarn: vi.fn(),
  logError: vi.fn(),
}));

vi.mock("@/lib/session", () => ({ getSession: mocks.session }));
vi.mock("@/lib/env", () => ({ hasOpenAiConfig: mocks.hasOpenAiConfig }));
vi.mock("@/lib/logger", () => ({
  logger: { info: mocks.logInfo, warn: mocks.logWarn, error: mocks.logError },
}));
vi.mock("@/lib/worklogs/suggestions", () => ({ collectWorklogSuggestions: mocks.collect }));
vi.mock("@/lib/ai/generate-json", () => ({ generateJson: mocks.generateJson }));

import { AiUnavailableError } from "@/lib/ai/errors";
import { POST } from "./route";

function post(body: unknown) {
  return POST(
    new Request("http://localhost/api/worklogs/suggestions/ai-comments", {
      method: "POST",
      body: JSON.stringify(body),
    })
  );
}

const day = (activities: unknown[]) => ({
  payload: { workDate: "2026-12-03", items: [{ jiraKey: "POS-1", summary: "Khuyến mãi" }] },
  activities,
});

const withCommit = {
  jiraKey: "POS-1",
  sources: ["commit"],
  commits: [{ at: new Date("2026-12-03T03:00:00Z"), message: "fix: tính lại tổng" }],
  prTitles: [],
  comments: [],
};

describe("POST /api/worklogs/suggestions/ai-comments", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.session.mockResolvedValue({ user: { id: "user-1" } });
    mocks.hasOpenAiConfig.mockReturnValue(true);
  });

  it("rejects anonymous users", async () => {
    mocks.session.mockResolvedValue(null);
    expect((await post({})).status).toBe(401);
  });

  it("returns 503 when AI is not configured", async () => {
    mocks.hasOpenAiConfig.mockReturnValue(false);
    expect((await post({})).status).toBe(503);
    expect(mocks.collect).not.toHaveBeenCalled();
  });

  it("skips the AI call when no task has commits, PRs or comments", async () => {
    mocks.collect.mockResolvedValue(day([{ ...withCommit, sources: ["in_progress"], commits: [] }]));
    const res = await post({ date: "2026-12-03" });
    expect(await res.json()).toEqual({ workDate: "2026-12-03", comments: {} });
    expect(mocks.generateJson).not.toHaveBeenCalled();
  });

  it("returns the AI descriptions for the requested day", async () => {
    mocks.collect.mockResolvedValue(day([withCommit]));
    mocks.generateJson.mockResolvedValue({ "POS-1": "Sửa cách tính tổng khuyến mãi." });
    const res = await post({ date: "2026-12-03" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ workDate: "2026-12-03", comments: { "POS-1": "Sửa cách tính tổng khuyến mãi." } });
    expect(mocks.collect).toHaveBeenCalledWith("user-1", "2026-12-03");
    expect(mocks.generateJson.mock.calls[0][0]).toContain("tính lại tổng");
  });

  it("answers 502 without leaking details when the AI is unavailable", async () => {
    mocks.collect.mockResolvedValue(day([withCommit]));
    mocks.generateJson.mockRejectedValue(new AiUnavailableError("timeout", { provider: "openai:test" }));
    const res = await post({});
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "AI không phản hồi, thử lại" });
  });
});

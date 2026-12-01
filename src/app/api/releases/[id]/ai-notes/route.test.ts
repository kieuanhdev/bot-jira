import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  can: vi.fn(),
  hasOpenAiConfig: vi.fn(),
  findRelease: vi.fn(),
  releaseTasks: vi.fn(),
  generateJson: vi.fn(),
}));

vi.mock("@/lib/session", () => ({ getSession: mocks.session }));
vi.mock("@/lib/permissions", () => ({ can: mocks.can }));
vi.mock("@/lib/env", () => ({ hasOpenAiConfig: mocks.hasOpenAiConfig }));
vi.mock("@/lib/prisma", () => ({ prisma: { releaseTask: { findMany: mocks.releaseTasks } } }));
vi.mock("@/lib/releases/repository", () => ({ findReleaseById: mocks.findRelease }));
vi.mock("@/lib/ai/generate-json", () => ({ generateJson: mocks.generateJson }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { AiUnavailableError } from "@/lib/ai/errors";
import { POST } from "./route";

const call = () => POST(new Request("http://localhost/api/releases/r1/ai-notes", { method: "POST" }), {
  params: Promise.resolve({ id: "r1" }),
});

const issue = (jiraKey: string, patch = {}) => ({
  issue: { jiraKey, summary: `Tiêu đề ${jiraKey}`, description: null, type: "Bug", labels: [], deletedAt: null, ...patch },
});

describe("POST /api/releases/[id]/ai-notes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.session.mockResolvedValue({ user: { id: "u1" } });
    mocks.can.mockReturnValue(true);
    mocks.hasOpenAiConfig.mockReturnValue(true);
    mocks.findRelease.mockResolvedValue({ id: "r1", version: "1.2.0" });
  });

  it("requires the release.manage permission", async () => {
    mocks.can.mockReturnValue(false);
    expect((await call()).status).toBe(403);
    expect(mocks.can).toHaveBeenCalledWith(expect.anything(), "release.manage");
  });

  it("returns 409 for a release without tasks", async () => {
    mocks.releaseTasks.mockResolvedValue([issue("A-1", { deletedAt: new Date() })]);
    expect((await call()).status).toBe(409);
    expect(mocks.generateJson).not.toHaveBeenCalled();
  });

  it("returns the rendered changelog", async () => {
    mocks.releaseTasks.mockResolvedValue([issue("A-1"), issue("A-2", { type: "Task" })]);
    mocks.generateJson.mockResolvedValue({ "A-1": { category: "fix", text: "Sửa lỗi tính tiền" } });
    const res = await call();
    expect(res.status).toBe(200);
    expect((await res.json()).notes).toBe(
      ["## Phiên bản 1.2.0", "", "### Sửa lỗi", "- Sửa lỗi tính tiền (A-1)", "", "### Khác", "- Tiêu đề A-2 (A-2)"].join("\n")
    );
  });

  it("answers 502 when the AI is unavailable", async () => {
    mocks.releaseTasks.mockResolvedValue([issue("A-1")]);
    mocks.generateJson.mockRejectedValue(new AiUnavailableError("timeout", { provider: "x" }));
    const res = await call();
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "AI không phản hồi, thử lại" });
  });
});

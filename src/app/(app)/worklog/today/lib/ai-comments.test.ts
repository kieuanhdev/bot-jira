import { describe, expect, it } from "vitest";
import { applyAiComments } from "./ai-comments";

const line = (jiraKey: string | null, comment: string, aiComment = false) => ({
  id: jiraKey ?? "manual",
  comment,
  aiComment,
  suggestion: jiraKey ? { jiraKey, suggestedComment: "draft" } : null,
});

describe("applyAiComments", () => {
  it("replaces the app's draft, an empty description and an earlier AI text", () => {
    const { lines, applied } = applyAiComments(
      [line("A-1", "draft"), line("A-2", "  "), line("A-3", "old ai", true)],
      { "A-1": "Sửa API", "A-2": "Thêm màn hình", "A-3": "Rà soát PR" }
    );
    expect(applied).toBe(3);
    expect(lines.map((l) => [l.comment, l.aiComment])).toEqual([
      ["Sửa API", true],
      ["Thêm màn hình", true],
      ["Rà soát PR", true],
    ]);
  });

  it("keeps text the user typed, manual lines and lines without an AI comment", () => {
    const input = [line("A-1", "tự viết"), line(null, ""), line("A-2", "draft")];
    const { lines, applied } = applyAiComments(input, { "A-1": "x", "A-9": "y" });
    expect(applied).toBe(0);
    expect(lines).toEqual(input);
  });
});

import { describe, expect, it } from "vitest";
import {
  MAX_WORKLOG_COMMENT_LENGTH,
  MAX_WORKLOG_COMMENT_TASKS,
  buildWorklogCommentPrompt,
  parseWorklogComments,
  worklogCommentTasks,
} from "./worklog-comment-prompt";
import type { SuggestionActivity } from "@/lib/worklogs/suggest";

const at = (h: number) => new Date(Date.UTC(2026, 11, 3, h));

const activity = (jiraKey: string, patch: Partial<SuggestionActivity> = {}): SuggestionActivity => ({
  jiraKey,
  sources: ["commit"],
  commits: [],
  prTitles: [],
  comments: [],
  ...patch,
});

describe("worklogCommentTasks", () => {
  it("keeps only tasks with commits, PRs or comments, cleaned and in time order", () => {
    const tasks = worklogCommentTasks(
      [
        activity("POS-1", {
          commits: [
            { at: at(5), message: "POS-1 fix: tính lại tổng khuyến mãi\n\nchi tiết" },
            { at: at(2), message: "feat(pos): thêm API khuyến mãi" },
            { at: at(6), message: "Merge branch 'main'" },
            { at: at(7), message: "fix: Tính lại tổng khuyến mãi" },
          ],
        }),
        activity("POS-2", { sources: ["in_progress"] }),
        activity("POS-3", { prTitles: ["POS-3 Màn hình báo cáo"], comments: ["Đã review xong"] }),
      ],
      new Map([["POS-1", "Khuyến mãi theo đơn"]])
    );
    expect(tasks).toEqual([
      {
        jiraKey: "POS-1",
        summary: "Khuyến mãi theo đơn",
        commits: ["thêm API khuyến mãi", "tính lại tổng khuyến mãi"],
        prTitles: [],
        comments: [],
      },
      { jiraKey: "POS-3", summary: "", commits: [], prTitles: ["Màn hình báo cáo"], comments: ["Đã review xong"] },
    ]);
  });

  it("caps the number of tasks per call", () => {
    const many = Array.from({ length: 20 }, (_, i) => activity(`A-${i}`, { comments: [`việc ${i}`] }));
    expect(worklogCommentTasks(many, new Map())).toHaveLength(MAX_WORKLOG_COMMENT_TASKS);
  });
});

describe("buildWorklogCommentPrompt", () => {
  it("fences the evidence and lists every task", () => {
    const prompt = buildWorklogCommentPrompt([
      { jiraKey: "POS-1", summary: "Khuyến mãi", commits: ["thêm API"], prTitles: [], comments: [] },
    ]);
    expect(prompt).toContain("<tasks>\n## POS-1\nTiêu đề task: Khuyến mãi\nCommit:\n- thêm API\n</tasks>");
    expect(prompt).toContain('{"items": [{"jiraKey": "...", "comment": "..."}]}');
  });
});

describe("parseWorklogComments", () => {
  it("keeps asked keys only, trims and caps the text", () => {
    const long = "x".repeat(MAX_WORKLOG_COMMENT_LENGTH + 50);
    const result = parseWorklogComments(
      {
        items: [
          { jiraKey: "pos-1", comment: "  Sửa   API  " },
          { jiraKey: "POS-2", comment: long },
          { jiraKey: "OTHER-1", comment: "không hỏi" },
          { jiraKey: "POS-1", comment: "trùng" },
          { jiraKey: "POS-3", comment: "" },
        ],
      },
      ["POS-1", "POS-2", "POS-3"]
    );
    expect(result["POS-1"]).toBe("Sửa API");
    expect(result["POS-2"]).toHaveLength(MAX_WORKLOG_COMMENT_LENGTH);
    expect(Object.keys(result)).toEqual(["POS-1", "POS-2"]);
  });

  it("throws when the shape is wrong or nothing is usable", () => {
    expect(() => parseWorklogComments({ comments: [] }, ["A-1"])).toThrow();
    expect(() => parseWorklogComments({ items: [{ jiraKey: "B-1", comment: "x" }] }, ["A-1"])).toThrow();
  });
});

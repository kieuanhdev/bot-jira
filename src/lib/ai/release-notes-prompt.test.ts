import { describe, expect, it } from "vitest";
import {
  MAX_RELEASE_NOTES_TASKS,
  buildReleaseNotesPrompt,
  fallbackCategory,
  parseReleaseNotes,
  renderReleaseNotes,
  type ReleaseNoteTask,
} from "./release-notes-prompt";

const task = (jiraKey: string, patch: Partial<ReleaseNoteTask> = {}): ReleaseNoteTask => ({
  jiraKey,
  summary: `Tiêu đề ${jiraKey}`,
  description: "",
  type: "Task",
  labels: [],
  ...patch,
});

describe("fallbackCategory", () => {
  it("maps Jira types and flow labels", () => {
    expect(fallbackCategory({ type: "Bug", labels: [] })).toBe("fix");
    expect(fallbackCategory({ type: "Task", labels: ["flow-defect"] })).toBe("fix");
    expect(fallbackCategory({ type: "Task", labels: ["flow-feature"] })).toBe("feature");
    expect(fallbackCategory({ type: "Story", labels: [] })).toBe("feature");
    expect(fallbackCategory({ type: "Task", labels: ["flow-debt"] })).toBe("improvement");
    expect(fallbackCategory({ type: "Task", labels: [] })).toBe("other");
  });
});

describe("buildReleaseNotesPrompt", () => {
  it("fences the tasks and caps how many are sent", () => {
    const tasks = Array.from({ length: MAX_RELEASE_NOTES_TASKS + 5 }, (_, i) => task(`A-${i}`));
    const prompt = buildReleaseNotesPrompt("1.2.0", tasks);
    expect(prompt).toContain("phiên bản 1.2.0");
    expect(prompt).toContain("<tasks>\n## A-0\nLoại: Task\nTiêu đề: Tiêu đề A-0");
    expect(prompt).toContain(`## A-${MAX_RELEASE_NOTES_TASKS - 1}\n`);
    expect(prompt).not.toContain(`## A-${MAX_RELEASE_NOTES_TASKS}\n`);
  });
});

describe("parseReleaseNotes", () => {
  it("keeps asked keys, normalises the category and trims the text", () => {
    const result = parseReleaseNotes(
      {
        items: [
          { jiraKey: "a-1", category: "fix", text: "  Sửa   lỗi tính tiền " },
          { jiraKey: "A-2", category: "weird", text: "Thêm báo cáo" },
          { jiraKey: "B-9", category: "fix", text: "không hỏi" },
          { jiraKey: "A-3", category: "fix", text: "" },
        ],
      },
      ["A-1", "A-2", "A-3"]
    );
    expect(result).toEqual({
      "A-1": { category: "fix", text: "Sửa lỗi tính tiền" },
      "A-2": { category: "other", text: "Thêm báo cáo" },
    });
  });

  it("throws when nothing is usable", () => {
    expect(() => parseReleaseNotes({ notes: "x" }, ["A-1"])).toThrow();
    expect(() => parseReleaseNotes({ items: [] }, ["A-1"])).toThrow();
  });
});

describe("renderReleaseNotes", () => {
  it("lists every task, using the AI line or the Jira title", () => {
    const md = renderReleaseNotes(
      "1.2.0",
      [task("A-1", { type: "Bug" }), task("A-2"), task("A-3", { labels: ["flow-feature"] })],
      { "A-2": { category: "feature", text: "Thêm xuất Excel" } }
    );
    expect(md).toBe(
      [
        "## Phiên bản 1.2.0",
        "",
        "### Tính năng mới",
        "- Thêm xuất Excel (A-2)",
        "- Tiêu đề A-3 (A-3)",
        "",
        "### Sửa lỗi",
        "- Tiêu đề A-1 (A-1)",
      ].join("\n")
    );
  });
});

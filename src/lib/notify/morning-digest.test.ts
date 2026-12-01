import { describe, expect, it } from "vitest";
import { buildMorningDigest, type DigestItemInput } from "./morning-digest";

const NOW = new Date("2026-12-04T02:40:00Z");

function item(over: Partial<DigestItemInput> = {}): DigestItemInput {
  return {
    section: "self",
    kind: "sla",
    eventKey: `k:${Math.random()}`,
    severity: "warning",
    title: "Task A-1 vượt quá SLA",
    ...over,
  };
}

describe("buildMorningDigest", () => {
  it("title counts all items and carries dd/mm", () => {
    const d = buildMorningDigest([item(), item(), item({ section: "lead", kind: "activity_stale" })], NOW);
    expect(d.title).toBe("Tóm tắt sáng 04/12: 3 mục cần chú ý");
  });

  it("renders self before lead and omits an empty section", () => {
    const onlyLead = buildMorningDigest([item({ section: "lead", kind: "standardization" })], NOW);
    expect(onlyLead.body).toContain("Với tư cách lead");
    expect(onlyLead.body).not.toContain("Việc của bạn");

    const both = buildMorningDigest(
      [item({ section: "lead", kind: "standardization" }), item({ section: "self", kind: "sla" })],
      NOW
    );
    expect(both.body.indexOf("Việc của bạn")).toBeLessThan(both.body.indexOf("Với tư cách lead"));
  });

  it("caps each kind at 5 lines", () => {
    const items = Array.from({ length: 8 }, (_, i) =>
      item({ section: "lead", kind: "activity_stale", title: `T-${i}` })
    );
    const { body } = buildMorningDigest(items, NOW);
    expect(body.split("\n").filter((l) => l.startsWith("• "))).toHaveLength(5);
    expect(body).toContain("… và 3 mục khác");
  });

  it("severity is the maximum", () => {
    expect(buildMorningDigest([item({ severity: "info" }), item({ severity: "warning" })], NOW).severity).toBe("warning");
    expect(buildMorningDigest([item({ severity: "warning" }), item({ severity: "danger" })], NOW).severity).toBe("danger");
    expect(buildMorningDigest([item({ severity: "info" })], NOW).severity).toBe("info");
  });

  it("clips long lines to 160 chars and links to /my-work", () => {
    const d = buildMorningDigest([item({ title: "x".repeat(400) })], NOW);
    const line = d.body.split("\n").find((l) => l.startsWith("• "))!;
    expect(line.length).toBeLessThanOrEqual(160);
    expect(d.link).toBe("/my-work");
  });

  it("uses first body line and kind headings", () => {
    const d = buildMorningDigest(
      [
        item({ kind: "sla", body: "dòng 1\ndòng 2" }),
        item({ section: "lead", kind: "worklog_digest", title: "Worklog P" }),
        item({ section: "lead", kind: "worklog_escalate", title: "An thiếu log" }),
        item({ kind: "worklog_missing", title: "Hôm qua log thiếu" }),
      ],
      NOW
    );
    expect(d.body).toContain("Task quá SLA");
    expect(d.body).toContain("Digest worklog dự án");
    expect(d.body).toContain("Thiếu log 2 ngày");
    expect(d.body).toContain("Thiếu worklog");
    expect(d.body).toContain("dòng 1");
    expect(d.body).not.toContain("dòng 2");
  });
});

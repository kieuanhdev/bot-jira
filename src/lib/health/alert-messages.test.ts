import { describe, expect, it } from "vitest";
import { buildAlertMessage, buildRecoveryMessage } from "./alert-messages";

describe("buildAlertMessage", () => {
  it("returns null for no conditions", () => {
    expect(buildAlertMessage([], "2026-12-04")).toBeNull();
  });

  it("passes a single condition through with the legacy eventKey", () => {
    expect(buildAlertMessage([{ key: "worker-down", title: "Worker down", body: "b" }], "2026-12-04")).toEqual({
      title: "Worker down",
      body: "b",
      eventKey: "health:worker-down:2026-12-04:alert",
    });
  });

  it("folds several conditions into one message with a stable sorted eventKey", () => {
    const m = buildAlertMessage(
      [
        { key: "jira-stale:B", title: "Jira B stale", body: "x" },
        { key: "jira-failed:A", title: "Jira A failing", body: "y" },
        { key: "worker-down", title: "Worker down", body: "z" },
      ],
      "2026-12-04"
    )!;
    expect(m.title).toBe("Cảnh báo hệ thống (3)");
    expect(m.body.split("\n")).toEqual(["• Jira B stale: x", "• Jira A failing: y", "• Worker down: z"]);
    expect(m.eventKey).toBe("health:alert:2026-12-04:jira-failed:A,jira-stale:B,worker-down");
  });
});

describe("buildRecoveryMessage", () => {
  it("returns null for no resolved keys", () => {
    expect(buildRecoveryMessage([], "2026-12-04")).toBeNull();
  });

  it("keeps the legacy copy for a single jira-stale key", () => {
    expect(buildRecoveryMessage(["jira-stale:CICM"], "2026-12-04")).toEqual({
      title: "Đồng bộ Jira đã phục hồi: CICM",
      body: "Dự án CICM đã đồng bộ thành công trở lại.",
      eventKey: "health:jira-stale:CICM:2026-12-04:recovered",
    });
  });

  it("labels the three key shapes in a combined message", () => {
    const m = buildRecoveryMessage(["worker-down", "jira-failed:MR", "outbox-backlog"], "2026-12-04")!;
    expect(m.title).toBe("Đã phục hồi: Đồng bộ Jira MR, outbox-backlog, Worker nền");
    expect(m.eventKey).toBe("health:recovered:2026-12-04:jira-failed:MR,outbox-backlog,worker-down");
  });
});

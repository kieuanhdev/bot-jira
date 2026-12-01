import { describe, expect, it } from "vitest";
import { shouldNotifyCi } from "./ci-notify-policy";

describe("shouldNotifyCi", () => {
  it("never notifies for pending", () => {
    expect(shouldNotifyCi("pending", null)).toBeNull();
    expect(shouldNotifyCi("pending", "failed")).toBeNull();
  });

  it("always notifies failures and cancellations", () => {
    expect(shouldNotifyCi("failed", null)).toBe("failed");
    expect(shouldNotifyCi("failed", "failed")).toBe("failed");
    expect(shouldNotifyCi("cancelled", "success")).toBe("cancelled");
  });

  it("stays quiet for success unless the previous build failed or was cancelled", () => {
    expect(shouldNotifyCi("success", null)).toBeNull();
    expect(shouldNotifyCi("success", "success")).toBeNull();
    expect(shouldNotifyCi("success", "pending")).toBeNull();
    expect(shouldNotifyCi("success", "failed")).toBe("recovered");
    expect(shouldNotifyCi("success", "cancelled")).toBe("recovered");
  });
});

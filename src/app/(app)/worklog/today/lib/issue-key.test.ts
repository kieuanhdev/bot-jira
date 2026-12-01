import { describe, expect, it } from "vitest";
import { typedIssueKey } from "./issue-key";

describe("typedIssueKey", () => {
  it("normalizes a typed key", () => {
    expect(typedIssueKey(" pos-123 ")).toBe("POS-123");
    expect(typedIssueKey("EIMQLHD-7")).toBe("EIMQLHD-7");
  });

  it("rejects text that is not a key", () => {
    expect(typedIssueKey("")).toBeNull();
    expect(typedIssueKey("login bug")).toBeNull();
    expect(typedIssueKey("POS-")).toBeNull();
    expect(typedIssueKey("123-POS")).toBeNull();
  });
});

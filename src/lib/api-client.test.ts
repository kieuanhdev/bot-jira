import { describe, expect, it } from "vitest";
import { describeErrorBody } from "./api-client";

describe("describeErrorBody", () => {
  it("lists every blocking worklog violation", () => {
    expect(
      describeErrorBody({
        error: "first",
        violations: [
          { level: "block", message: "A." },
          { level: "warn", message: "ignored" },
          { level: "block", message: "B." },
        ],
      })
    ).toBe("A. B.");
  });

  it("shows validation issues instead of invalid_body", () => {
    expect(describeErrorBody({ error: "invalid_body", issues: [{ path: "comment", message: "Required" }] })).toBe(
      "comment: Required"
    );
  });

  it("falls back to error, then null", () => {
    expect(describeErrorBody({ error: "forbidden" })).toBe("forbidden");
    expect(describeErrorBody({})).toBeNull();
  });
});

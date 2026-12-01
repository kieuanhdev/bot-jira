import { describe, expect, it } from "vitest";
import { prioritizeAssignees } from "./prioritize-assignees";

describe("prioritizeAssignees", () => {
  it("puts frequent names first in rank order, rest unchanged", () => {
    expect(prioritizeAssignees(["a", "b", "c", "d"], ["c", "a"])).toEqual(["c", "a", "b", "d"]);
  });
  it("ignores frequent names not in the list and matches case-insensitively", () => {
    expect(prioritizeAssignees(["Alice", "bob"], ["ghost", "BOB"])).toEqual(["bob", "Alice"]);
  });
  it("returns input when there is no history", () => {
    const all = ["a", "b"];
    expect(prioritizeAssignees(all, [])).toBe(all);
  });
  it("does not duplicate", () => {
    expect(prioritizeAssignees(["a", "b"], ["a", "A"])).toEqual(["a", "b"]);
  });
});

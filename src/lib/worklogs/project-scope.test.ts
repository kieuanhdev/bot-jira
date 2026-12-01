import { describe, expect, it } from "vitest";
import { narrowToSelectedProjects } from "./project-scope";

const all = [
  { key: "AAA", name: "A" },
  { key: "BBB", name: "B" },
  { key: "CCC", name: "C" },
];

describe("narrowToSelectedProjects", () => {
  it("keeps only the selected projects", () => {
    expect(narrowToSelectedProjects(all, ["bbb", "CCC"]).map((p) => p.key)).toEqual(["BBB", "CCC"]);
  });
  it("returns everything when nothing is selected", () => {
    expect(narrowToSelectedProjects(all, [])).toBe(all);
  });
  it("returns everything when the selection matches nothing permitted", () => {
    expect(narrowToSelectedProjects(all, ["ZZZ"])).toBe(all);
  });
  it("keeps an explicitly requested project reachable", () => {
    expect(narrowToSelectedProjects(all, ["AAA"], "CCC").map((p) => p.key)).toEqual(["AAA", "CCC"]);
  });
});

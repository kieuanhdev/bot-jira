import { describe, expect, it } from "vitest";
import { MIN_HISTORY_SAMPLES, historicalUpperFromCycles } from "./historical-cycle-time";

describe("historicalUpperFromCycles", () => {
  it("returns null with too little history", () => {
    expect(historicalUpperFromCycles(Array(MIN_HISTORY_SAMPLES - 1).fill(2))).toBeNull();
  });

  it("takes P85 rounded to half a day", () => {
    const cycles = [1, 1, 2, 2, 2, 3, 3, 3, 4, 8];
    expect(historicalUpperFromCycles(cycles)).toEqual({ p85Days: 4, samples: 10 });
  });

  it("ignores non-positive samples", () => {
    const cycles = [...Array(MIN_HISTORY_SAMPLES - 1).fill(2), 0, -1, Number.NaN];
    expect(historicalUpperFromCycles(cycles)).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { sequentialStartTimes } from "./started-at";

const H = 3600;

describe("sequentialStartTimes", () => {
  it("chains lines from 09:00 Vietnam time", () => {
    expect(sequentialStartTimes("2026-12-01", 0, [2 * H, 1 * H, 30 * 60])).toEqual([
      "2026-12-01T02:00:00.000Z", // 09:00 +07
      "2026-12-01T04:00:00.000Z", // 11:00 +07
      "2026-12-01T05:00:00.000Z", // 12:00 +07
    ]);
  });

  it("starts after the time already logged that day", () => {
    expect(sequentialStartTimes("2026-12-01", 3 * H, [1 * H, 1 * H])).toEqual([
      "2026-12-01T05:00:00.000Z", // 12:00 +07
      "2026-12-01T06:00:00.000Z", // 13:00 +07
    ]);
  });

  it("caps starts at 18:00 so lines past the day do not hit the after-hours rule", () => {
    expect(sequentialStartTimes("2026-12-01", 8 * H, [1 * H, 2 * H, 1 * H])).toEqual([
      "2026-12-01T10:00:00.000Z", // 17:00 +07
      "2026-12-01T11:00:00.000Z", // 18:00 +07
      "2026-12-01T11:00:00.000Z", // capped at 18:00 +07
    ]);
  });

  it("treats unparsed durations as zero", () => {
    expect(sequentialStartTimes("2026-12-01", 0, [0, 1 * H])).toEqual([
      "2026-12-01T02:00:00.000Z",
      "2026-12-01T02:00:00.000Z",
    ]);
  });

  it("keeps the Vietnam calendar day", () => {
    const [start] = sequentialStartTimes("2026-01-31", 0, [H]);
    expect(start).toBe("2026-01-31T02:00:00.000Z");
  });
});

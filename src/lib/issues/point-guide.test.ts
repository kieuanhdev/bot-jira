import { describe, expect, it } from "vitest";
import {
  getPointGuide,
  pointDurationLabel,
  pointTooltip,
  referenceEstimateSeconds,
} from "./point-guide";

describe("point guide", () => {
  it("covers every Fibonacci point with ordered bounds", () => {
    for (const p of [1, 2, 3, 5, 8, 13]) {
      const g = getPointGuide(p);
      expect(g).not.toBeNull();
      expect(g!.lowerDays).toBeLessThan(g!.upperDays);
      expect(g!.upperDays).toBeLessThan(g!.warnDays);
    }
  });

  it("formats the duration range in days and hours", () => {
    expect(pointDurationLabel(getPointGuide(1)!)).toBe("0.5–1 ngày làm việc (4h–8h)");
    expect(pointDurationLabel(getPointGuide(5)!)).toBe("2.5–4 ngày làm việc (20h–32h)");
  });

  it("tooltip states the baseline is not exact hours", () => {
    expect(pointTooltip(3)).toContain("3 điểm ≈ 1.5–2.5 ngày");
    expect(pointTooltip(3)).toContain("không phải số giờ chính xác");
  });

  it("reference estimate uses the upper cycle time at 8h/day", () => {
    expect(referenceEstimateSeconds(1)).toBe(8 * 3600);
    expect(referenceEstimateSeconds(2)).toBe(12 * 3600);
    expect(referenceEstimateSeconds(13)).toBe(72 * 3600);
  });

  it("returns null for missing or off-scale points", () => {
    expect(referenceEstimateSeconds(null)).toBeNull();
    expect(referenceEstimateSeconds(4)).toBeNull();
    expect(getPointGuide(undefined)).toBeNull();
  });
});

import { sizeHints } from "./point-guide";

describe("sizeHints", () => {
  it("suggests splitting an estimate above one day", () => {
    expect(sizeHints({ originalSeconds: 9 * 3600 })[0]).toContain("tách thành sub-task");
    expect(sizeHints({ originalSeconds: 8 * 3600 })).toEqual([]);
  });

  it("flags time far above the points baseline", () => {
    // 1 point ~ 8h, 1.5x = 12h
    expect(sizeHints({ points: 1, spentSeconds: 13 * 3600 })[0]).toContain("vượt xa mốc 1 điểm");
    expect(sizeHints({ points: 1, spentSeconds: 12 * 3600 })).toEqual([]);
    expect(sizeHints({ points: 1, spentSeconds: 10 * 3600, plannedSeconds: 3 * 3600 })).toHaveLength(1);
  });

  it("stays quiet without points", () => {
    expect(sizeHints({ spentSeconds: 100 * 3600 })).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import {
  DEFAULT_ESTIMATE_ADJUSTMENT,
  estimateAdjustmentError,
  estimateAdjustmentPayload,
} from "./estimate-adjust";

describe("estimate adjustment", () => {
  it("defaults to auto with no extra fields", () => {
    expect(estimateAdjustmentPayload(DEFAULT_ESTIMATE_ADJUSTMENT)).toEqual({ adjustEstimate: "auto" });
    expect(estimateAdjustmentError(DEFAULT_ESTIMATE_ADJUSTMENT)).toBeNull();
  });

  it("leave carries no value", () => {
    expect(estimateAdjustmentPayload({ mode: "leave", value: "4h", reason: "x" })).toEqual({ adjustEstimate: "leave" });
  });

  it("new sends newEstimate and the reason only when given", () => {
    expect(estimateAdjustmentPayload({ mode: "new", value: " 4h ", reason: " scope tăng " })).toEqual({
      adjustEstimate: "new",
      newEstimate: "4h",
      estimateReason: "scope tăng",
    });
    expect(estimateAdjustmentPayload({ mode: "new", value: "4h", reason: "" })).toEqual({
      adjustEstimate: "new",
      newEstimate: "4h",
    });
  });

  it("manual sends reduceBy", () => {
    expect(estimateAdjustmentPayload({ mode: "manual", value: "1h", reason: "" })).toEqual({
      adjustEstimate: "manual",
      reduceBy: "1h",
    });
  });

  it("requires a valid duration for new and manual", () => {
    expect(estimateAdjustmentError({ mode: "new", value: "", reason: "" })).not.toBeNull();
    expect(estimateAdjustmentError({ mode: "manual", value: "abc", reason: "" })).not.toBeNull();
    expect(estimateAdjustmentError({ mode: "new", value: "2h", reason: "" })).toBeNull();
    expect(estimateAdjustmentError({ mode: "manual", value: "30m", reason: "" })).toBeNull();
  });
});

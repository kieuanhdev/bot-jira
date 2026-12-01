import { parseJiraDuration, type AdjustEstimateMode } from "./schema";

/** How a worklog changes the task's Remaining Estimate, mirroring Jira's Log work form. */
export type EstimateAdjustment = {
  mode: AdjustEstimateMode;
  /** Duration for "new" (Set to) and "manual" (Reduce by). */
  value: string;
  /** Why the remaining time grew; required by the server when "new" exceeds the current remaining. */
  reason: string;
};

export const DEFAULT_ESTIMATE_ADJUSTMENT: EstimateAdjustment = { mode: "auto", value: "", reason: "" };

export const ESTIMATE_MODE_OPTIONS: Array<{ mode: AdjustEstimateMode; label: string; hint: string }> = [
  { mode: "auto", label: "Tự động điều chỉnh", hint: "Remaining = Remaining − số giờ vừa log. Dùng khi tiến độ đúng kế hoạch." },
  { mode: "leave", label: "Giữ nguyên", hint: "Không đổi Remaining. Dùng cho họp, hỗ trợ team, không ảnh hưởng tiến độ." },
  { mode: "new", label: "Đặt giá trị mới", hint: "Ghi đè Remaining. Dùng khi phình scope hoặc gặp sự cố, cần báo PM." },
  { mode: "manual", label: "Giảm đi một khoảng", hint: "Remaining − số giờ nhập. Dùng khi làm nhanh hơn dự kiến." },
];

/** Error message for an incomplete adjustment, or null when it can be submitted. */
export function estimateAdjustmentError(adjustment: EstimateAdjustment): string | null {
  if (adjustment.mode === "new" && !parseJiraDuration(adjustment.value)) {
    return "Nhập Remaining mới theo cú pháp Jira, ví dụ 4h.";
  }
  if (adjustment.mode === "manual" && !parseJiraDuration(adjustment.value)) {
    return "Nhập khoảng giảm theo cú pháp Jira, ví dụ 1h.";
  }
  return null;
}

/** Worklog request fields for an adjustment. */
export function estimateAdjustmentPayload(adjustment: EstimateAdjustment): {
  adjustEstimate: AdjustEstimateMode;
  newEstimate?: string;
  reduceBy?: string;
  estimateReason?: string;
} {
  const value = adjustment.value.trim();
  const reason = adjustment.reason.trim();
  if (adjustment.mode === "new") {
    return { adjustEstimate: "new", newEstimate: value, ...(reason ? { estimateReason: reason } : {}) };
  }
  if (adjustment.mode === "manual") return { adjustEstimate: "manual", reduceBy: value };
  return { adjustEstimate: adjustment.mode };
}

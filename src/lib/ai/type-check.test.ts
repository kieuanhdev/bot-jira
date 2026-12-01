import { describe, expect, it } from "vitest";
import { buildTypeCheckPrompt, isTypeMismatch, parseTypeCheck } from "./type-check";

describe("parseTypeCheck", () => {
  it("parses a clean answer and clamps confidence", () => {
    expect(parseTypeCheck({ claimedArea: "ui", actualArea: "LOGIC", confidence: 1.4, reasoning: "sửa điều kiện" })).toEqual({
      claimedArea: "ui",
      actualArea: "logic",
      confidence: 1,
      reasoning: "sửa điều kiện",
    });
  });

  it("maps unknown areas to other and defaults confidence", () => {
    const result = parseTypeCheck({ claimedArea: "frontend", actualArea: 5 });
    expect(result.claimedArea).toBe("other");
    expect(result.actualArea).toBe("other");
    expect(result.confidence).toBe(0.5);
  });

  it("rejects non-objects", () => {
    expect(() => parseTypeCheck("x")).toThrow();
  });
});

describe("isTypeMismatch", () => {
  it("flags a confident difference", () => {
    expect(isTypeMismatch({ claimedArea: "mobile", actualArea: "backend", confidence: 0.85 })).toBe(true);
  });

  it("ignores low confidence, equal areas and unknowns", () => {
    expect(isTypeMismatch({ claimedArea: "mobile", actualArea: "backend", confidence: 0.6 })).toBe(false);
    expect(isTypeMismatch({ claimedArea: "ui", actualArea: "ui", confidence: 0.95 })).toBe(false);
    expect(isTypeMismatch({ claimedArea: "other", actualArea: "backend", confidence: 0.95 })).toBe(false);
    expect(isTypeMismatch({ claimedArea: "ui", actualArea: "other", confidence: 0.95 })).toBe(false);
  });
});

describe("buildTypeCheckPrompt", () => {
  it("includes the task, evidence and the allowed areas", () => {
    const prompt = buildTypeCheckPrompt({
      key: "POS-1",
      type: "Bug",
      labels: ["mobile"],
      summary: "Bug UI nút thanh toán",
      description: "Nút lệch",
      commits: ["fix: tính lại tổng tiền khi có khuyến mãi\n\nchi tiết"],
      pullRequests: ["POS-1 fix promotion total"],
    });
    expect(prompt).toContain("POS-1");
    expect(prompt).toContain("Bug UI nút thanh toán");
    expect(prompt).toContain("- fix: tính lại tổng tiền khi có khuyến mãi");
    expect(prompt).not.toContain("chi tiết");
    expect(prompt).toContain("ui | logic | backend | mobile");
  });

  it("states when there is no evidence", () => {
    const prompt = buildTypeCheckPrompt({ key: "POS-2", summary: "s", commits: [], pullRequests: [] });
    expect(prompt).toContain("(không có)");
  });
});

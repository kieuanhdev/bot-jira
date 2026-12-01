export const BUG_TEMPLATE_SECTIONS = [
  { code: "severity", label: "Severity", patterns: [/severity/i, /mức độ nghiêm trọng/i] },
  { code: "priority", label: "Priority", patterns: [/priority/i, /độ ưu tiên/i] },
  { code: "env", label: "Env", patterns: [/\benv\b/i, /environment/i, /môi trường/i] },
  { code: "steps", label: "Steps", patterns: [/steps?/i, /các bước/i] },
  { code: "actual", label: "Actual", patterns: [/actual/i, /thực tế/i] },
  { code: "expected", label: "Expected", patterns: [/expected/i, /mong đợi/i, /kỳ vọng/i] },
  { code: "repro", label: "Repro", patterns: [/repro/i, /reproduce/i, /tái hiện/i] },
  { code: "attachment", label: "Attachment", patterns: [/attachment/i, /đính kèm/i, /screenshot/i] },
] as const;

export function isBugType(type: string | null | undefined): boolean {
  const value = (type ?? "").trim().toLowerCase();
  return value === "bug" || value === "defect";
}

export function missingBugSections(input: {
  type?: string | null;
  description?: string | null;
  priority?: string | null;
  hasAttachment?: boolean;
}): string[] {
  if (!isBugType(input.type)) return [];
  const text = input.description ?? "";
  const missing: string[] = [];
  for (const section of BUG_TEMPLATE_SECTIONS) {
    if (section.code === "priority" && input.priority?.trim()) continue;
    if (section.code === "attachment" && input.hasAttachment) continue;
    if (section.patterns.some((pattern) => pattern.test(text))) continue;
    missing.push(section.label);
  }
  return missing;
}

export function bugReturnComment(missing: string[]): string {
  const lines = missing.map((label) => `- ${label}`);
  return [
    "Bot trả bug về tester vì thiếu các mục bắt buộc:",
    ...lines,
    "",
    "Cần bổ sung Severity/Priority, Env, Steps, Actual/Expected, Repro và Attachment trước khi chuyển lại cho dev.",
  ].join("\n");
}

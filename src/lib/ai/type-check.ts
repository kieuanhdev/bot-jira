// "Task ghi sai loại": ask the model which area a finished task really touched
// (from its description, commits and PR titles) and compare with the area the
// task claims in its title/type/labels. The mismatch verdict is computed here,
// not trusted from the model, so a hesitant answer never raises a false alarm.

/** What a task can be about. `ui` is visual only; behaviour changes are `logic`. */
export const TASK_AREAS = ["ui", "logic", "backend", "mobile", "web", "database", "infra", "other"] as const;
export type TaskArea = (typeof TASK_AREAS)[number];

const AREA_HELP: Record<TaskArea, string> = {
  ui: "giao diện thuần hiển thị: layout, màu, chữ, căn chỉnh, responsive",
  logic: "logic nghiệp vụ hoặc hành vi (tính toán, điều kiện, luồng xử lý) ở phía client hoặc chung",
  backend: "API, service, xử lý phía server",
  mobile: "ứng dụng di động (iOS/Android/Flutter/React Native)",
  web: "ứng dụng web phía trình duyệt",
  database: "schema, migration, truy vấn dữ liệu",
  infra: "hạ tầng, CI/CD, cấu hình, deploy",
  other: "không thuộc nhóm nào ở trên hoặc không đủ thông tin",
};

export type TypeCheckInput = {
  key: string;
  type?: string;
  labels?: string[];
  summary: string;
  description?: string;
  commits: string[];
  pullRequests: string[];
  branches?: string[];
};

export type TypeCheckOutput = {
  /** Area the title/type/labels say the task is about. */
  claimedArea: TaskArea;
  /** Area the commits and PRs show the work really touched. */
  actualArea: TaskArea;
  confidence: number;
  reasoning: string;
};

const MAX_ITEMS = 15;
const MAX_LINE = 200;
const MAX_DESCRIPTION = 1500;

function lines(items: string[] | undefined): string {
  const clean = (items ?? [])
    .map((item) => item.split(/\r?\n/)[0]?.trim() ?? "")
    .filter(Boolean)
    .slice(0, MAX_ITEMS)
    .map((item) => `- ${item.slice(0, MAX_LINE)}`);
  return clean.length > 0 ? clean.join("\n") : "(không có)";
}

export function buildTypeCheckPrompt(input: TypeCheckInput): string {
  const areas = TASK_AREAS.map((area) => `- ${area}: ${AREA_HELP[area]}`).join("\n");
  return `Bạn là tech lead kiểm tra xem một task Jira có được phân loại đúng không.

Các nhóm (area) hợp lệ:
${areas}

Task:
Key: ${input.key}
Loại Jira: ${input.type || "unknown"}
Nhãn: ${(input.labels ?? []).join(", ") || "(không có)"}
Tiêu đề: ${input.summary}
Mô tả:
${(input.description ?? "").trim().slice(0, MAX_DESCRIPTION) || "(không có mô tả)"}

Commit:
${lines(input.commits)}

Pull request:
${lines(input.pullRequests)}

Nhánh:
${lines(input.branches)}

Việc cần làm:
1. claimedArea: nhóm mà TIÊU ĐỀ, loại Jira và nhãn nói task thuộc về (ví dụ "Bug UI" => ui, "Lỗi app mobile" => mobile).
2. actualArea: nhóm mà COMMIT và PR cho thấy phần việc thực sự đã sửa. Chỉ dựa vào bằng chứng; thiếu bằng chứng thì chọn other và để confidence thấp.
3. Không đoán theo cảm tính. Nếu commit/PR mơ hồ, hạ confidence.

Chỉ trả về MỘT đối tượng JSON (không markdown, không văn bản thừa) đúng các khóa:
{
  "claimedArea": "<một trong: ${TASK_AREAS.join(" | ")}>",
  "actualArea": "<một trong: ${TASK_AREAS.join(" | ")}>",
  "confidence": <số từ 0 đến 1, độ chắc chắn của actualArea>,
  "reasoning": "<một hai câu tiếng Việt nêu bằng chứng từ commit/PR>"
}`;
}

function toArea(value: unknown): TaskArea {
  const text = typeof value === "string" ? value.trim().toLowerCase() : "";
  return (TASK_AREAS as readonly string[]).includes(text) ? (text as TaskArea) : "other";
}

export function parseTypeCheck(obj: unknown): TypeCheckOutput {
  if (!obj || typeof obj !== "object") throw new Error("AI did not return an object");
  const raw = obj as Record<string, unknown>;
  const confidence = Number(raw.confidence);
  return {
    claimedArea: toArea(raw.claimedArea),
    actualArea: toArea(raw.actualArea),
    confidence: Number.isFinite(confidence) ? Math.min(1, Math.max(0, confidence)) : 0.5,
    reasoning: String(raw.reasoning ?? "").slice(0, 600),
  };
}

/** Confidence below this never raises a mismatch. */
export const MISMATCH_MIN_CONFIDENCE = 0.7;

/**
 * A real mismatch: both areas are known, they differ, and the model is sure
 * about what the work really was. `other` on either side is "cannot tell".
 */
export function isTypeMismatch(result: Pick<TypeCheckOutput, "claimedArea" | "actualArea" | "confidence">): boolean {
  if (result.claimedArea === "other" || result.actualArea === "other") return false;
  return result.claimedArea !== result.actualArea && result.confidence >= MISMATCH_MIN_CONFIDENCE;
}

export const AREA_LABELS: Record<TaskArea, string> = {
  ui: "Giao diện (UI)",
  logic: "Logic",
  backend: "Backend",
  mobile: "Mobile",
  web: "Web",
  database: "Database",
  infra: "Hạ tầng",
  other: "Khác",
};

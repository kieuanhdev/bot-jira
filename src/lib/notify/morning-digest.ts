/** Pure builder for the single morning notification each user receives. */

export type DigestSection = "self" | "lead";
export type DigestKind =
  | "sla"
  | "worklog_missing"
  | "activity_stale"
  | "standardization"
  | "worklog_digest"
  | "worklog_escalate";
export type DigestSeverity = "info" | "warning" | "danger";

export type DigestItemInput = {
  section: DigestSection;
  kind: DigestKind;
  eventKey: string;
  severity: DigestSeverity;
  title: string;
  body?: string;
  link?: string;
};

const MAX_LINES_PER_KIND = 5;
const MAX_LINE_LENGTH = 160;

const SECTION_HEADINGS: Record<DigestSection, string> = {
  self: "Việc của bạn",
  lead: "Với tư cách lead",
};

const KIND_ORDER: DigestKind[] = [
  "sla",
  "worklog_missing",
  "activity_stale",
  "standardization",
  "worklog_digest",
  "worklog_escalate",
];

const KIND_HEADINGS: Record<DigestKind, string> = {
  sla: "Task quá SLA",
  worklog_missing: "Thiếu worklog",
  activity_stale: "Task không hoạt động",
  standardization: "Task chưa chuẩn",
  worklog_digest: "Digest worklog dự án",
  worklog_escalate: "Thiếu log 2 ngày",
};

const SEVERITY_RANK: Record<DigestSeverity, number> = { info: 0, warning: 1, danger: 2 };

function clip(text: string): string {
  return text.length > MAX_LINE_LENGTH ? `${text.slice(0, MAX_LINE_LENGTH - 3)}...` : text;
}

function lineFor(item: DigestItemInput): string {
  const firstBodyLine = item.body?.split("\n").find((l) => l.trim() !== "")?.trim();
  return clip(`• ${item.title}${firstBodyLine ? ` — ${firstBodyLine}` : ""}`);
}

export function buildMorningDigest(
  items: DigestItemInput[],
  now: Date
): { title: string; body: string; severity: DigestSeverity; link: string } {
  const blocks: string[] = [];
  for (const section of ["self", "lead"] as const) {
    const inSection = items.filter((i) => i.section === section);
    if (inSection.length === 0) continue;
    const lines: string[] = [`${SECTION_HEADINGS[section]}:`];
    for (const kind of KIND_ORDER) {
      const ofKind = inSection.filter((i) => i.kind === kind);
      if (ofKind.length === 0) continue;
      lines.push(`${KIND_HEADINGS[kind]} (${ofKind.length})`);
      for (const it of ofKind.slice(0, MAX_LINES_PER_KIND)) lines.push(lineFor(it));
      if (ofKind.length > MAX_LINES_PER_KIND) {
        lines.push(`… và ${ofKind.length - MAX_LINES_PER_KIND} mục khác`);
      }
    }
    blocks.push(lines.join("\n"));
  }

  const severity = items.reduce<DigestSeverity>(
    (max, i) => (SEVERITY_RANK[i.severity] > SEVERITY_RANK[max] ? i.severity : max),
    "info"
  );
  const local = new Date(now.getTime() + 7 * 3_600_000); // Asia/Ho_Chi_Minh (UTC+7, no DST)
  const dd = String(local.getUTCDate()).padStart(2, "0");
  const mm = String(local.getUTCMonth() + 1).padStart(2, "0");
  return {
    title: `Tóm tắt sáng ${dd}/${mm}: ${items.length} mục cần chú ý`,
    body: blocks.join("\n\n"),
    severity,
    link: "/my-work",
  };
}

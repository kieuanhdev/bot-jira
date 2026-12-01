import { APP_TIMEZONE } from "@/lib/date";
import { workDateKey } from "@/lib/date/working-calendar";
import type { JiraWorklog } from "@/lib/jira/types";

export type WorklogSource = "sync" | "app" | "webhook";

export type MappedWorklog = {
  id: string;
  jiraKey: string;
  projectKey: string;
  authorJira: string;
  userId: string | null;
  startedAt: Date;
  workDate: string;
  timeSpentSeconds: number;
  comment: string;
  createdAtJira: Date;
  updatedAtJira: Date;
  source: WorklogSource;
};

export function projectKeyFromIssue(jiraKey: string): string {
  const key = jiraKey.trim().toUpperCase();
  const dash = key.indexOf("-");
  return dash > 0 ? key.slice(0, dash) : key;
}

export function mapJiraWorklog(
  raw: JiraWorklog & { issueKey?: string },
  options: {
    jiraKey: string;
    userId?: string | null;
    source?: WorklogSource;
    tz?: string;
    now?: Date;
  }
): MappedWorklog | null {
  const id = raw.id ? String(raw.id) : "";
  if (!id) return null;
  const started = raw.started ? new Date(raw.started) : null;
  if (!started || Number.isNaN(started.getTime())) return null;
  const seconds = typeof raw.timeSpentSeconds === "number" ? raw.timeSpentSeconds : 0;
  if (seconds <= 0) return null;
  const jiraKey = (options.jiraKey || raw.issueKey || "").trim().toUpperCase();
  if (!jiraKey) return null;
  const created = raw.created ? new Date(raw.created) : started;
  const updated = raw.updated ? new Date(raw.updated) : created;
  const tz = options.tz ?? APP_TIMEZONE;
  return {
    id,
    jiraKey,
    projectKey: projectKeyFromIssue(jiraKey),
    authorJira: raw.author?.name || raw.author?.key || raw.author?.displayName || "unknown",
    userId: options.userId ?? null,
    startedAt: started,
    workDate: workDateKey(started, tz),
    timeSpentSeconds: seconds,
    comment: typeof raw.comment === "string" ? raw.comment : "",
    createdAtJira: Number.isNaN(created.getTime()) ? started : created,
    updatedAtJira: Number.isNaN(updated.getTime()) ? started : updated,
    source: options.source ?? "sync",
  };
}

export type DailyEntry = {
  id: string;
  jiraKey: string;
  seconds: number;
  comment: string;
  startedAt: Date;
  deletedAt?: Date | null;
};

export type DailyTotal = {
  workDate: string;
  seconds: number;
  entries: DailyEntry[];
};

export function groupActiveEntries(entries: Array<DailyEntry & { workDate: string }>): DailyTotal[] {
  const byDate = new Map<string, DailyTotal>();
  for (const entry of entries) {
    if (entry.deletedAt) continue;
    const current = byDate.get(entry.workDate) ?? { workDate: entry.workDate, seconds: 0, entries: [] };
    current.seconds += entry.seconds;
    current.entries.push(entry);
    byDate.set(entry.workDate, current);
  }
  return [...byDate.values()].sort((a, b) => a.workDate.localeCompare(b.workDate));
}

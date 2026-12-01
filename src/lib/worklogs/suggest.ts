/**
 * Pure helpers behind the end-of-day log form: decide which commits are the
 * user's, turn a day's activity into a draft description, and spread the
 * hours still owed for the day across the suggested tasks. Nothing here talks
 * to Jira or the database.
 */

export type SuggestionSource =
  | "commit"
  | "pull_request"
  | "transition"
  | "comment"
  | "in_progress"
  | "logged"
  | "sprint_common";

export const SOURCE_LABELS: Record<SuggestionSource, string> = {
  commit: "Có commit",
  pull_request: "Có PR",
  transition: "Chuyển trạng thái",
  comment: "Bạn comment",
  in_progress: "Đang In Progress",
  logged: "Đã log hôm nay",
  sprint_common: "Issue chung sprint",
};

const EVIDENCE_SOURCES: SuggestionSource[] = ["commit", "pull_request", "transition", "comment"];

/** Hours at or above which a line without technical evidence is worth a second look. */
export const EVIDENCE_WARN_SECONDS = 4 * 60 * 60;

/** True when the day's activity on a task has commits, a PR, a status change or the user's own comment. */
export function hasWorkEvidence(sources: SuggestionSource[]): boolean {
  return sources.some((source) => EVIDENCE_SOURCES.includes(source));
}

/**
 * Cross-check from the Log Work rules: a long log with no commit, PR, transition
 * or comment that day needs a note (meetings, R&D and support are legitimate,
 * but should say what proves the time). Shared sprint issues are exempt.
 */
export function needsEvidenceNote(sources: SuggestionSource[], plannedSeconds: number): boolean {
  if (sources.includes("sprint_common")) return false;
  return plannedSeconds >= EVIDENCE_WARN_SECONDS && !hasWorkEvidence(sources);
}

export type CommitActivity = { at: Date; message: string };

export type SuggestionActivity = {
  jiraKey: string;
  sources: SuggestionSource[];
  commits: CommitActivity[];
  prTitles: string[];
  comments: string[];
};

export const ROUND_SECONDS = 15 * 60;
const MIN_SPAN_SECONDS = 30 * 60;
const DEFAULT_WEIGHT_SECONDS = 60 * 60;
const MAX_DESCRIPTION = 300;

function normalizeName(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/gi, "d")
    .trim()
    .toLowerCase();
}

/** Letters and digits only, so "Nguyen Kieu Anh", "nguyen.kieu_anh" and "nguyenkieuanh" compare equal. */
function compactName(value: string): string {
  return normalizeName(value).replace(/[^a-z0-9]/g, "");
}

/**
 * Names a commit author may carry for this user: Jira username aliases, the
 * display name, the email and its local part. Compared without accents/case.
 */
export function commitAuthorNames(input: {
  aliases: string[];
  displayName?: string | null;
  email?: string | null;
}): Set<string> {
  const names = new Set<string>();
  const add = (value: string) => {
    names.add(normalizeName(value));
    names.add(compactName(value));
  };
  for (const alias of input.aliases) if (alias) add(alias);
  if (input.displayName) add(input.displayName);
  if (input.email) {
    add(input.email);
    add(input.email.split("@")[0]);
  }
  names.delete("");
  return names;
}

export function isOwnCommit(
  author: { name?: string | null; emailAddress?: string | null } | null | undefined,
  names: Set<string>
): boolean {
  if (!author) return false;
  for (const value of [author.name, author.emailAddress]) {
    if (!value) continue;
    const normalized = normalizeName(value);
    const local = normalized.split("@")[0];
    if (names.has(normalized) || names.has(local) || names.has(compactName(value)) || names.has(compactName(local))) {
      return true;
    }
  }
  return false;
}

/** First line of a commit message without the issue key prefix or a conventional-commit type. */
export function cleanCommitMessage(message: string, jiraKey?: string): string {
  let line = (message.split(/\r?\n/)[0] ?? "").trim();
  line = line.replace(/^\[?[A-Z][A-Z0-9]+-\d+\]?[\s:.\-–]*/u, "");
  if (jiraKey) line = line.replace(new RegExp(`\\b${jiraKey}\\b[\\s:.\\-–]*`, "gi"), "");
  line = line.replace(/^(feat|fix|chore|refactor|docs|test|style|perf|build|ci)(\([^)]*\))?!?:\s*/i, "");
  return line.trim();
}

function isMergeMessage(message: string): boolean {
  return /^merge\b/i.test(message.trim());
}

/**
 * Draft description from the day's activity: commit messages first, then PR
 * titles, then the user's own comments. Empty when there is nothing concrete,
 * so the user writes it instead of submitting filler.
 */
export function draftDescription(activity: SuggestionActivity): string {
  const parts: string[] = [];
  const seen = new Set<string>();
  const push = (text: string) => {
    const clean = text.trim().replace(/\s+/g, " ");
    const key = clean.toLowerCase();
    if (clean.length < 4 || seen.has(key)) return;
    seen.add(key);
    parts.push(clean);
  };

  const commits = [...activity.commits]
    .filter((commit) => !isMergeMessage(commit.message))
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  for (const commit of commits) push(cleanCommitMessage(commit.message, activity.jiraKey));
  if (parts.length === 0) for (const title of activity.prTitles) push(cleanCommitMessage(title, activity.jiraKey));
  if (parts.length === 0) for (const comment of activity.comments) push(comment.split(/\r?\n/)[0] ?? "");

  const joined = parts.join("; ");
  return joined.length > MAX_DESCRIPTION ? `${joined.slice(0, MAX_DESCRIPTION - 1).trimEnd()}…` : joined;
}

/**
 * How much of the day a task seems to have taken, before scaling: the span
 * between its first and last commit (at least 30 minutes), or one hour for a
 * task with other activity. Tasks already logged or shared sprint issues get 0.
 */
export function activityWeight(activity: SuggestionActivity): number {
  // Already logged on this day: the user has accounted for it, so do not pre-tick it again.
  if (activity.sources.includes("logged")) return 0;
  const commits = activity.commits.filter((commit) => !isMergeMessage(commit.message));
  if (commits.length > 0) {
    const times = commits.map((commit) => commit.at.getTime());
    const span = (Math.max(...times) - Math.min(...times)) / 1000;
    return Math.max(MIN_SPAN_SECONDS, span + MIN_SPAN_SECONDS);
  }
  const active = activity.sources.some((source) =>
    ["pull_request", "transition", "comment", "in_progress"].includes(source)
  );
  return active ? DEFAULT_WEIGHT_SECONDS : 0;
}

/**
 * Split `budgetSeconds` (hours still owed today) across tasks by weight,
 * rounded to 15 minutes, every weighted task getting at least 15 minutes and
 * the total landing exactly on the rounded budget.
 */
export function splitHours(
  items: Array<{ jiraKey: string; weight: number }>,
  budgetSeconds: number
): Map<string, number> {
  const result = new Map<string, number>(items.map((item) => [item.jiraKey, 0]));
  const weighted = items.filter((item) => item.weight > 0);
  const budget = Math.floor(Math.max(0, budgetSeconds) / ROUND_SECONDS) * ROUND_SECONDS;
  if (weighted.length === 0 || budget <= 0) return result;

  const slots = budget / ROUND_SECONDS;
  const chosen = weighted.length > slots
    ? [...weighted].sort((a, b) => b.weight - a.weight).slice(0, slots)
    : weighted;
  const totalWeight = chosen.reduce((sum, item) => sum + item.weight, 0);

  let assigned = 0;
  for (const item of chosen) {
    const share = Math.max(1, Math.floor(((item.weight / totalWeight) * budget) / ROUND_SECONDS));
    result.set(item.jiraKey, share * ROUND_SECONDS);
    assigned += share;
  }
  // Hand leftover (or take back excess) slots by weight so the total is exact.
  const order = [...chosen].sort((a, b) => b.weight - a.weight);
  let index = 0;
  while (assigned !== slots && index < order.length * slots + order.length) {
    const item = order[index % order.length];
    const current = result.get(item.jiraKey) ?? 0;
    if (assigned < slots) {
      result.set(item.jiraKey, current + ROUND_SECONDS);
      assigned += 1;
    } else if (current > ROUND_SECONDS) {
      result.set(item.jiraKey, current - ROUND_SECONDS);
      assigned -= 1;
    }
    index += 1;
  }
  return result;
}

/** `5400` -> `1h 30m`, the Jira duration syntax the form submits. */
export function secondsToJiraDuration(seconds: number): string {
  if (seconds <= 0) return "";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.round((seconds % 3600) / 60);
  return [hours ? `${hours}h` : "", minutes ? `${minutes}m` : ""].filter(Boolean).join(" ");
}

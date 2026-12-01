// Central, typed access to environment variables.
// Read process.env once at module load; consumers import these helpers.

import { z } from "zod";

const warned = new Set<string>();

function warnInvalid(name: string, fallback: unknown): void {
  if (warned.has(name)) return;
  warned.add(name);
  console.warn(`[env] Invalid value for ${name}; using default ${JSON.stringify(fallback)}.`);
}

/** Read `name`, validate with `schema`; unset/empty or invalid values give `fallback` (invalid also warns once). */
function parseVar<T>(name: string, schema: z.ZodType<T, string>, fallback: T): T {
  const v = process.env[name];
  if (v === undefined || v === "") return fallback;
  return schema.catch(() => {
    warnInvalid(name, fallback);
    return fallback;
  }).parse(v);
}

const intSchema = z.coerce.number() as unknown as z.ZodType<number, string>;
const membershipModeSchema = z
  .string()
  .transform((s) => s.toLowerCase())
  .pipe(z.enum(["sync", "shadow", "snapshot"]));

function str(name: string, fallback = ""): string {
  return parseVar(name, z.string(), fallback);
}

function int(name: string, fallback: number): number {
  return parseVar(name, intSchema, fallback);
}

/** A number that may have decimals (same parser as `int`, named for intent). */
function num(name: string, fallback: number): number {
  return parseVar(name, intSchema, fallback);
}

function bool(name: string, fallback = false): boolean {
  const schema = z.string().transform((s) => ["1", "true", "yes", "on"].includes(s.toLowerCase()));
  return parseVar(name, schema, fallback);
}

/** Comma-separated list from `name` (trimmed, empties dropped). */
function csvList(
  name: string,
  opts: { upper?: boolean; lower?: boolean; dedupe?: boolean } = {},
  fallback = ""
): string[] {
  let items = str(name, fallback)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (opts.upper) items = items.map((s) => s.toUpperCase());
  if (opts.lower) items = items.map((s) => s.toLowerCase());
  return opts.dedupe ? Array.from(new Set(items)) : items;
}

/** "KEY:value,KEY2:value2" map; keys are upper-cased, entries whose value `parseValue` rejects (null) are skipped. */
function kvMap<V>(name: string, parseValue: (raw: string) => V | null): Record<string, V> {
  const out: Record<string, V> = {};
  for (const part of str(name).split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const idx = trimmed.indexOf(":");
    if (idx === -1) continue;
    const key = trimmed.slice(0, idx).trim().toUpperCase();
    const value = parseValue(trimmed.slice(idx + 1).trim());
    if (key && value !== null) out[key] = value;
  }
  return out;
}

/**
 * Fail-fast validation of required production secrets (REF-017).
 * Enforces NEXTAUTH_SECRET and CRED_ENCRYPTION_KEY when NODE_ENV is production,
 * but allows build-time phase (phase-production-build) and dev/test to proceed.
 */
export function validateProductionSecrets(): void {
  if (process.env.NODE_ENV !== "production") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;

  const missing: string[] = [];
  if (!process.env.NEXTAUTH_SECRET || process.env.NEXTAUTH_SECRET.trim() === "") {
    missing.push("NEXTAUTH_SECRET");
  }
  if (!process.env.CRED_ENCRYPTION_KEY || process.env.CRED_ENCRYPTION_KEY.trim() === "") {
    missing.push("CRED_ENCRYPTION_KEY");
  }

  if (missing.length > 0) {
    throw new Error(
      `[FATAL] Missing required production secret(s): ${missing.join(", ")}. In production runtime, NEXTAUTH_SECRET and CRED_ENCRYPTION_KEY must be configured.`
    );
  }
}

// Run boot validation immediately on module evaluation
validateProductionSecrets();

export const env = {
  nodeEnv: str("NODE_ENV", "development"),
  databaseUrl: str("DATABASE_URL"),
  nextAuthSecret: str("NEXTAUTH_SECRET"),
  nextAuthUrl: str("NEXTAUTH_URL", "http://localhost:3100"),

  // Jira Server / Data Center
  jiraBaseUrl: str("JIRA_BASE_URL"),
  jiraUser: str("JIRA_USER"),
  // When JIRA_TOKEN is not set, sync/webhook/system calls use the stored Jira token of
  // this app user (matched on User.jiraUsername, case-insensitive) instead of an arbitrary one.
  jiraSyncUsername: str("JIRA_SYNC_USERNAME"),
  // Sync each project with whichever stored Jira account can read it.
  jiraAutoDiscover: bool("JIRA_AUTO_DISCOVER", true),
  jiraToken: str("JIRA_TOKEN"),
  // "Bearer" (default) or "basic". This Jira DC accepts a raw Bearer token.
  jiraAuth: str("JIRA_AUTH", "Bearer"),
  // Comma-separated bootstrap project keys for initial seeding and fallback.
  // Runtime project catalog is dynamically stored in JiraProject table.
  jiraProjectKeys: str("JIRA_PROJECT_KEYS", "CICM,EDM,EMA,EPM,ETM,MHRM,MR"),
  // Optional extra JQL filter applied to the default poll query.
  jiraJqlExtra: str("JIRA_JQL_EXTRA"),
  // Optional preferred/fallback points field. Normal writes resolve Story/Task Points
  // from each issue's Jira edit metadata so projects may use different field ids.
  jiraPointsFieldId: str("JIRA_POINTS_FIELD_ID"),
  // Timeout for one Jira HTTP request.
  jiraRequestTimeoutMs: int("JIRA_REQUEST_TIMEOUT_MS", 60000),
  // Incremental sync overlaps its previous cursor to avoid losing updates that
  // share a timestamp or arrive while a page is being processed.
  jiraSyncOverlapSeconds: int("JIRA_SYNC_OVERLAP_SECONDS", 300),
  // Maximum pages fetched in one Jira sync run (default 300 = 15,000 issues).
  jiraSyncMaxPages: Math.max(50, int("JIRA_SYNC_MAX_PAGES", 300)),
  // Expire timeout for Jira sync job in pg-boss (default 15 minutes = 900s).
  jiraSyncExpireSeconds: Math.max(120, int("JIRA_SYNC_EXPIRE_SECONDS", 900)),
  // Heartbeat interval for Jira sync job in pg-boss to detect crashed workers (>= 10s, default 60s).
  jiraHeartbeatSeconds: Math.max(10, int("JIRA_HEARTBEAT_SECONDS", 60)),
  // Cache freshness SLA surfaced by the Board and release gates.
  jiraFreshnessMinutes: int("JIRA_FRESHNESS_MINUTES", 5),
  // Maximum Jira projects synced concurrently by one worker (bounded 1..4).
  jiraPollConcurrency: Math.max(1, Math.min(4, int("JIRA_POLL_CONCURRENCY", 2))),
  // Board columns per project, matching the project's Jira board. Format:
  //   PROJECT_COLUMNS=EPM:Backlog|Selected for Development|In Progress|Waiting For Deploy|ToDo Test|Done,MR:...
  // Each entry is "KEY:col1|col2|...". Columns are raw workflow status names,
  // shown in this order. Projects not listed here use an auto-derived set.
  jiraProjectColumns: str("JIRA_PROJECT_COLUMNS"),
  // Explicit projectKey -> boardId mapping. Format: "EPM:101,ETM:102,ECM:103"
  jiraProjectBoardIds: str("JIRA_PROJECT_BOARD_IDS"),
  // Optional Backlog column name override by board ID or project key.
  // Format: "101:Product Queue,102:Backlog,EPM:Product Backlog"
  jiraBoardBacklogColumns: str("JIRA_BOARD_BACKLOG_COLUMNS"),
  // Board Membership Performance and Cache Policy
  jiraBoardMembershipMode: parseVar("JIRA_BOARD_MEMBERSHIP_MODE", membershipModeSchema, "snapshot"),
  jiraBoardMembershipFreshTtlSeconds: int("JIRA_BOARD_MEMBERSHIP_FRESH_TTL_SECONDS", 300),
  jiraBoardMembershipStaleTtlSeconds: int("JIRA_BOARD_MEMBERSHIP_STALE_TTL_SECONDS", 1800),
  jiraBoardMembershipMaxIssues: int("JIRA_BOARD_MEMBERSHIP_MAX_ISSUES", 5000),

  // Jira Issue Link Dependency Config
  jiraDependencyLinkType: str("JIRA_DEPENDENCY_LINK_TYPE", "Blocks"),
  jiraDependencyInwardLabel: str("JIRA_DEPENDENCY_INWARD_LABEL", "is blocked by"),
  jiraDependencyMaxDepth: int("JIRA_DEPENDENCY_MAX_DEPTH", 10),
  jiraDependencyMaxIssues: int("JIRA_DEPENDENCY_MAX_ISSUES", 500),

  // Bitbucket Server / Data Center
  bitbucketBaseUrl: str("BITBUCKET_BASE_URL"),
  bitbucketUser: str("BITBUCKET_USER"),
  bitbucketToken: str("BITBUCKET_TOKEN"),
  bitbucketRequestTimeoutMs: int("BITBUCKET_REQUEST_TIMEOUT_MS", 15000),
  // Comma-separated project/repo slugs, e.g. "team/app1,team/app2"
  bitbucketRepos: str("BITBUCKET_REPOS"),
  // Also scan every repo that any stored Bitbucket account can read.
  bitbucketAutoDiscover: bool("BITBUCKET_AUTO_DISCOVER", true),
  // Default base branch considered "merged into" for the branch check.
  bitbucketBaseBranch: str("BITBUCKET_BASE_BRANCH", "main"),

  // Sentry
  sentryOrg: str("SENTRY_ORG"),
  sentryProject: str("SENTRY_PROJECT"),
  sentryToken: str("SENTRY_TOKEN"),
  // Sentry base url override (self-hosted). Empty => https://sentry.io
  sentryBaseUrl: str("SENTRY_BASE_URL", "https://sentry.io"),
  // M2 — Sentry project slug -> Jira project mapping, e.g.
  //   "mobile-app:EPM,employee-app:MHRM". When empty, imported issues are
  //   filed into the first entry of JIRA_PROJECT_KEYS (single-project mode).
  sentryProjectMappings: str("SENTRY_PROJECT_MAPPINGS"),
  // New Sentry issues wait in the admin review queue until someone approves
  // them; false restores the old behaviour of filing every issue automatically.
  sentryImportRequireApproval: bool("SENTRY_IMPORT_REQUIRE_APPROVAL", true),

  // AI / LLM. LLM_PROVIDER names the active provider (only "openai").
  llmProvider: str("LLM_PROVIDER", "openai"),
  // OpenAI-compatible API (OpenAI, Azure OpenAI, vLLM, LM Studio, litellm…).
  openaiBaseUrl: str("OPENAI_BASE_URL", "https://api.openai.com/v1"),
  openaiApiKey: str("OPENAI_API_KEY"),
  openaiModel: str("OPENAI_MODEL", "gpt-4o-mini"),
  // Ask the gateway for JSON mode (response_format json_object). Turned off
  // automatically for the process when the gateway rejects the field.
  aiJsonMode: bool("AI_JSON_MODE", true),
  // Per-request limits for the gateway. AI_TIMEOUT_MS unset (0) keeps the
  // built-in timeouts (25s background, 30s interactive). When raising it for a
  // slow local model, a job tries twice per task: keep batch × 2 × timeout
  // under the job expiry (ai-score 300s) or raise AI_CONCURRENCY.
  aiTimeoutMs: int("AI_TIMEOUT_MS", 0),
  aiMaxTokens: int("AI_MAX_TOKENS", 1536),
  aiTemperature: num("AI_TEMPERATURE", 0.2),
  // Background AI jobs (ai-score, ai-type-check): tasks per run and how many
  // run at once. A local GPU server can usually take 2-4 parallel requests.
  aiBatchSize: int("AI_BATCH_SIZE", 5),
  aiConcurrency: int("AI_CONCURRENCY", 1),
  // Comma-separated allowed point values, e.g. "1,2,3,5,8,13"
  pointScale: str("POINT_SCALE", "1,2,3,5,8,13"),
  // When true, the ai-score cron auto-scores new unscored issues.
  aiAutoScore: bool("AI_AUTO_SCORE", false),
  // When true, the ai-type-check cron asks the LLM whether finished tasks were classified correctly.
  aiTypeCheck: bool("AI_TYPE_CHECK", false),

  // Stale detection — legacy global threshold (kept for backward compat).
  staleDays: int("STALE_DAYS", 7),

  // M8 — per-status SLA thresholds (release-policy.md §11.2).
  staleBacklogDays: int("STALE_BACKLOG_DAYS", 30),
  staleTodoDays: int("STALE_TODO_DAYS", 14),
  staleInProgressDays: int("STALE_IN_PROGRESS_DAYS", 5),
  staleReviewDays: int("STALE_REVIEW_DAYS", 2),
  staleQaDays: int("STALE_QA_DAYS", 2),
  staleBlockedDays: int("STALE_BLOCKED_DAYS", 3),
  staleUnknownDays: int("STALE_UNKNOWN_DAYS", 7),
  // Re-notify after this many days if the task is still stale and unchanged.
  staleReminderDays: int("STALE_REMINDER_DAYS", 7),

  // Release policy (M2-02)
  releaseDoneCategories: str("RELEASE_DONE_CATEGORIES", "done"),
  releaseBlockingPriorities: str("RELEASE_BLOCKING_PRIORITIES", "Blocker,Critical"),
  releaseDataFreshnessMinutes: int("RELEASE_DATA_FRESHNESS_MINUTES", 5),
  sentryBlockingLevels: str("SENTRY_BLOCKING_LEVELS", "fatal"),
  // REL-03 — manual approval policy. Comma-separated required approval types
  // (e.g. "qa,release_manager"). Empty => no manual approval gate (default).
  releaseRequiredApprovals: str("RELEASE_REQUIRED_APPROVALS"),
  // REL-04 — CI gate. When enabled, a release is not ready until CI is green on
  // the release's commit. Default off so existing deployments are unchanged;
  // enable per the rollout once CI webhooks are wired.
  ciGateEnabled: bool("CI_GATE_ENABLED", false),

  // Polling
  pollIntervalMs: int("POLL_INTERVAL_MS", 60000),

  // M4 — bulk operations. Max concurrent Jira/Bitbucket calls per operation.
  bulkConcurrency: int("BULK_CONCURRENCY", 4),
  // M4 — default branch name template for bulk branch creation.
  bulkBranchTemplate: str("BULK_BRANCH_TEMPLATE", "{project}-{number}"),

  // Web Push (VAPID)
  vapidPublicKey: str("VAPID_PUBLIC_KEY"),
  vapidPrivateKey: str("VAPID_PRIVATE_KEY"),
  // The "from" address for push notifications.
  vapidSubject: str("VAPID_SUBJECT", "mailto:admin@team.local"),

  // OPS-03 — Health/freshness alerting. When a background job has no success
  // record (or a failed record older than the grace window) the alert worker
  // raises one deduped alert. These thresholds are independent of the SLA used
  // to block releases.
  alertStaleCursorMinutes: int("ALERT_STALE_CURSOR_MINUTES", 10),
  alertRecoveryGraceMs: int("ALERT_RECOVERY_GRACE_MS", 5 * 60_000),

  // M5 — Webhook verification. Each source has its own shared secret; the
  // endpoint returns 401 when the signature check fails (or when no secret is
  // configured and the source mandates verification).
  jiraWebhookSecret: str("JIRA_WEBHOOK_SECRET"),
  sentryWebhookSecret: str("SENTRY_WEBHOOK_SECRET"),
  // Bearer token the host-side Sentry analysis runner presents to /api/runner/sentry/*.
  sentryRunnerToken: str("SENTRY_RUNNER_TOKEN"),
  bitbucketWebhookSecret: str("BITBUCKET_WEBHOOK_SECRET"),
  ciWebhookSecret: str("CI_WEBHOOK_SECRET"),
  // Cap on the raw payload stored in IntegrationEvent (bytes).
  webhookMaxPayloadBytes: int("WEBHOOK_MAX_PAYLOAD_BYTES", 64 * 1024),
  // M5 — notification delivery retry policy.
  notifyMaxAttempts: int("NOTIFY_MAX_ATTEMPTS", 5),
  notifyBackoffBaseMs: int("NOTIFY_BACKOFF_BASE_MS", 5_000),

  // M6 — Chat integration. The first adapter is Discord (ADR-005); the
  // vendor-neutral ChatProvider contract lets Slack/Teams be added later.
  // CHAT_PROVIDER selects the adapter ("discord" only for now).
  chatProvider: str("CHAT_PROVIDER", "discord"),
  // Discord bot token (used for channel alerts and private DM delivery).
  discordBotToken: str("DISCORD_BOT_TOKEN"),
  // Optional default channel for team alerts. Notifications use each user's
  // private destination configured in Settings.
  discordChannelId: str("DISCORD_CHANNEL_ID"),
  // Base URL of the public deployment (used to build web deep-links in chat).
  publicBaseUrl: str("PUBLIC_BASE_URL", "http://localhost:3100"),

  // Admin bootstrap (used by seed script)
  adminEmail: str("ADMIN_EMAIL", "admin@team.local"),
  adminPassword: str("ADMIN_PASSWORD", "admin123"),
  adminName: str("ADMIN_NAME", "Admin"),

  // Master key for encrypting per-user Jira/Bitbucket credentials at rest.
  credEncryptionKey: str("CRED_ENCRYPTION_KEY"),
};

export const pointScale: number[] = env.pointScale
  .split(",")
  .map((s) => parseInt(s.trim(), 10))
  .filter((n) => Number.isFinite(n));

/** Midpoint of the configured point scale, used as the AI fallback. */
export const defaultPoint: number =
  pointScale.length > 0
    ? pointScale[Math.floor((pointScale.length - 1) / 2)]
    : 3;

export const bitbucketRepoList: string[] = csvList("BITBUCKET_REPOS");

/** Jira project keys (mobile projects) to sync + show, in display order. */
export const jiraProjectList: string[] = csvList(
  "JIRA_PROJECT_KEYS",
  { upper: true, dedupe: true },
  "CICM,EDM,EMA,EPM,ETM,MHRM,MR"
);

/**
 * Manually configured board columns per project (matching the project's Jira
 * board), parsed from JIRA_PROJECT_COLUMNS. A project absent from this map has
 * no manual columns and the board falls back to auto-deriving them.
 */
export const projectColumns: Record<string, string[]> = kvMap("JIRA_PROJECT_COLUMNS", (raw) => {
  const cols = raw
    .split("|")
    .map((c) => c.trim())
    .filter(Boolean);
  return cols.length > 0 ? cols : null;
});

/**
 * Explicit projectKey -> boardId mapping parsed from JIRA_PROJECT_BOARD_IDS.
 * Format: "EPM:101,ETM:102,ECM:103"
 */
export const projectBoardIds: Record<string, number> = kvMap("JIRA_PROJECT_BOARD_IDS", (raw) => {
  const id = Number.parseInt(raw, 10);
  return Number.isInteger(id) && id > 0 ? id : null;
});

/**
 * Board ID or project key -> Backlog column name override parsed from JIRA_BOARD_BACKLOG_COLUMNS.
 * Format: "101:Product Queue,102:Backlog,EPM:Product Backlog"
 */
export const boardBacklogColumns: Record<string, string> = kvMap(
  "JIRA_BOARD_BACKLOG_COLUMNS",
  (raw) => raw || null
);

/**
 * @deprecated Use `isCatalogProject` from `@/lib/jira/project-catalog` or format validation instead.
 * Kept for backward compatibility during rollout.
 */
export function isKnownProject(key: string): boolean {
  return jiraProjectList.includes(key.toUpperCase());
}

export function hasJiraConfig(): boolean {
  return Boolean(env.jiraBaseUrl && env.jiraUser && env.jiraToken);
}

export function hasBitbucketConfig(): boolean {
  return Boolean(env.bitbucketBaseUrl && env.bitbucketToken);
}

export function hasSentryConfig(): boolean {
  return Boolean(env.sentryOrg && env.sentryProject && env.sentryToken);
}

/** Webhook-only mode: a signing secret is enough to receive Sentry issues. */
export function hasSentryWebhookConfig(): boolean {
  return Boolean(env.sentryWebhookSecret);
}

/** Jira status category keys that count as "done" for release gates. */
export const releaseDoneCategories: string[] = csvList("RELEASE_DONE_CATEGORIES", { lower: true }, "done");

/** Jira priority names that block a release (case-insensitive comparison). */
export const releaseBlockingPriorities: string[] = csvList(
  "RELEASE_BLOCKING_PRIORITIES",
  {},
  "Blocker,Critical"
);

/** Sentry levels that block a release (case-insensitive comparison). */
export const sentryBlockingLevels: string[] = csvList("SENTRY_BLOCKING_LEVELS", { lower: true }, "fatal");

/** REL-03 — required approval types (empty => manual approval gate is vacuous). */
export const releaseRequiredApprovals: string[] = csvList("RELEASE_REQUIRED_APPROVALS", { lower: true });

export function hasOpenAiConfig(): boolean {
  return Boolean(env.openaiBaseUrl && env.openaiApiKey && env.openaiModel);
}

/** Whether the LLM provider has the config it needs. */
export function hasLLMConfig(): boolean {
  return hasOpenAiConfig();
}

// M2 — re-export the Sentry project-mapping helpers so consumers can import
// them from the env module alongside the raw config string.
export {
  parseSentryMappings,
  resolveJiraProject,
  invalidSentryMappings,
  type SentryMapping,
} from "@/lib/sentry/mapping";

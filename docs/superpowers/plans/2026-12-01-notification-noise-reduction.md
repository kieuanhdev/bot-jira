# Notification Noise Reduction Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cut notification volume: one morning digest per user instead of five job streams, one health message per cycle, and CI success messages only when they follow a failure.

**Architecture:** Morning jobs stop calling `notifyUser` and call `queueDigestItem` (rows in a new `MorningDigestItem` table). A new `morning-digest` job at 09:40 groups unsent rows per user and sends one `notifyUser`. Health-alert batches per cycle; CI uses a pure policy function. Job schedules (08:30/08:45/09:30/09:35) and each job's own dedupe/cadence logic are unchanged.

**Tech Stack:** Next.js (see AGENTS.md: read `node_modules/next/dist/docs/` before Next code), Prisma + Postgres, pg-boss (`src/lib/queue`), Vitest.

**Spec:** Requirements pasted by the user on 2026-12-01 ("gom thành một tin mỗi người mỗi sáng: phần của mình + phần lead, giữ nguyên lịch job") plus the notification audit in this session. No separate spec file.

## Global Constraints

- Keep job schedules of `stale-detect` (`30 8`), `standardization-scan` (`45 8`), `worklog-review-morning` (`30 9`), `worklog-escalate` (`35 9`) exactly as in `src/lib/queue/schedules.ts`.
- All user-facing copy is Vietnamese; code, identifiers, commit messages English.
- Do not touch `.env.example`, `AGENTS.md`, `.kilo/`, `autoimprove/`. Do not apply migrations to any shared/prod DB; run `npx prisma migrate dev` only against the local dev DB.
- Not in scope (stay direct, unchanged): `worklog-eod` evening reminder (`worklog-reminders.ts:87`), `token-alerts`, `notify-watchers` (assign/comment/transition), bulk-assign, release-published/ready, Sentry webhook (already only blocking + `created`), AI notifications.
- Digest notification: `type: "stale"`, link `/my-work`, `eventKey` `morning:<workDateKey>:<maxCreatedAtMillis>`.
- Run `npx tsc --noEmit` and `npx vitest run` for touched dirs before every commit.

## Review Focus

- User has items in only one section (self or lead) → digest shows only that section, no empty headers.
- A user is the lead of 3 projects with 40 stale tasks → per-kind lines capped at 5, remainder as "… và N mục khác"; body stays under ~1500 chars.
- A job re-runs (retry, forced run) the same morning → `queueDigestItem` is idempotent per `(userId, eventKey)`, no duplicate lines.
- Digest job runs twice the same day after new items arrive → second run still delivers (eventKey includes max createdAt), already-sent rows are never resent.
- `notifyUser` throws for one user → that user's rows stay unsent (retried next run), other users still flush.
- Worklog "already sent" checks previously read `prisma.notification` by old eventKey; after migration they must still prevent re-queueing the next day/retry.
- CI: first-ever build on a branch that succeeds → no notification; failure then success → one "recovered" notification; failed → failed → each failure notifies.
- Health: three new conditions in one cycle → one message listing all three; nothing resolved and nothing new → no message.

---

### Task 1: MorningDigestItem model and pure digest builder

**Files:**
- Modify: `prisma/schema.prisma` (add model; add `morningDigestItems MorningDigestItem[]` to `User`)
- Create: `prisma/migrations/20261204090000_morning_digest_item/migration.sql` (via `prisma migrate dev --name morning_digest_item`)
- Create: `src/lib/notify/morning-digest.ts`
- Test: `src/lib/notify/morning-digest.test.ts`

**Interfaces:**
- Produces:
  - model `MorningDigestItem { id cuid; userId; section String ("self"|"lead"); kind String; eventKey String; severity String @default("info"); title String; body String @default(""); link String?; createdAt DateTime @default(now()); sentAt DateTime? }` with `@@unique([userId, eventKey])`, `@@index([sentAt, userId])`, relation to `User` with `onDelete: Cascade`.
  - `export type DigestSection = "self" | "lead"`
  - `export type DigestKind = "sla" | "worklog_missing" | "activity_stale" | "standardization" | "worklog_digest" | "worklog_escalate"`
  - `export type DigestItemInput = { section: DigestSection; kind: DigestKind; eventKey: string; severity: "info" | "warning" | "danger"; title: string; body?: string; link?: string }`
  - `export function buildMorningDigest(items: DigestItemInput[], now: Date): { title: string; body: string; severity: "info" | "warning" | "danger"; link: string }`

- [ ] **Step 1: Write failing tests** in `morning-digest.test.ts`:
  - `"title counts all items and carries dd/mm"`: 3 items, `now = 2026-12-04` → title `Tóm tắt sáng 04/12: 3 mục cần chú ý`.
  - `"renders self before lead, omits empty section"`: only lead items → body contains `Với tư cách lead` and not `Việc của bạn`; mixed → `Việc của bạn` index < `Với tư cách lead` index.
  - `"caps each kind at 5 lines"`: 8 `activity_stale` items → body has exactly 5 `• ` lines for that kind plus `… và 3 mục khác`.
  - `"severity is the maximum"`: info+warning → `warning`; with a danger → `danger`.
  - `"clips long lines to 160 chars"`; `"link is /my-work"`.
  - Kind headings: `sla` "Task quá SLA", `worklog_missing` "Thiếu worklog", `activity_stale` "Task không hoạt động", `standardization` "Task chưa chuẩn", `worklog_digest` "Digest worklog dự án", `worklog_escalate` "Thiếu log 2 ngày".
- [ ] **Step 2:** Run `npx vitest run src/lib/notify/morning-digest.test.ts` → FAIL (module missing).
- [ ] **Step 3:** Add the Prisma model, run `npx prisma migrate dev --name morning_digest_item` (local DB only), implement `buildMorningDigest` as a pure function. Line format `• ${title}` plus ` — ${firstLineOfBody}` when body exists, clipped to 160 chars; section order self, lead; kind order as in the `DigestKind` union.
- [ ] **Step 4:** Run the test file → PASS; `npx tsc --noEmit` clean.
- [ ] **Step 5: Commit** `feat(notify): add MorningDigestItem model and digest builder`.

### Task 2: Digest store and flush

**Files:**
- Create: `src/lib/notify/morning-digest-store.ts`
- Test: `src/lib/notify/morning-digest-store.test.ts` (mock `@/lib/prisma` and `./index` `notifyUser` the way `src/lib/notify/index.test.ts` does)

**Interfaces:**
- Consumes: `DigestItemInput`, `buildMorningDigest` (Task 1); `notifyUser` from `@/lib/notify`; `workDateKey` from `@/lib/date/working-calendar`.
- Produces:
  - `queueDigestItem(userId: string, item: DigestItemInput): Promise<boolean>`: creates a row, returns `true` if new, `false` if `(userId, eventKey)` already exists (catch Prisma `P2002`).
  - `digestItemExists(userId: string, eventKey: string): Promise<boolean>`
  - `flushMorningDigest(now?: Date): Promise<{ users: number; items: number; failed: number }>`

- [ ] **Step 1: Write failing tests:**
  - `queueDigestItem returns false on duplicate (userId, eventKey)`.
  - `flushMorningDigest sends one notifyUser per user with sentAt=null rows and marks only those rows sent` (assert call args: `type "stale"`, `link "/my-work"`, `eventKey` matches `/^morning:\d{4}-\d{2}-\d{2}:\d+$/`).
  - `flushMorningDigest leaves rows unsent when notifyUser throws and still flushes other users` (`failed === 1`).
  - `flushMorningDigest ignores rows with sentAt set`.
  - `flushMorningDigest with no pending rows returns {users:0,items:0,failed:0}` and never calls notifyUser.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Flush: `findMany({ where: { sentAt: null }, orderBy: { createdAt: "asc" } })`, group by `userId`, per user call `notifyUser` with `buildMorningDigest` output, then `updateMany({ where: { id: { in: ids } }, data: { sentAt: now } })`; wrap each user in try/catch (`logSwallowed` from `@/lib/logger`). `eventKey = morning:${workDateKey(now)}:${maxCreatedAt.getTime()}`.
- [ ] **Step 4:** Run → PASS; typecheck.
- [ ] **Step 5: Commit** `feat(notify): morning digest store and flush`.

### Task 3: Register `morning-digest` job at 09:40

**Files:**
- Modify: `src/lib/queue/job-names.ts` (add to the names list near line 28 and the timeout map near line 66, value `300`)
- Modify: `src/lib/queue/schedules.ts` (add `{ name: "morning-digest", cron: "40 9 * * 1-5", options: { tz: APP_TIMEZONE, singletonSeconds: 3600, expireInSeconds: 300, retryLimit: 1, retryDelay: 60 } }` after `worklog-escalate`)
- Modify: `src/lib/queue/registry.ts` (worker next to `worklog-escalate`, line ~212: `recordRun("morning-digest", async () => { const r = await flushMorningDigest(); return { ok: true, stats: r }; })`)
- Modify: `src/lib/health/freshness-labels.ts:34` and `src/app/(app)/admin/overview/jobs/use-job-rows.ts:50`: label `"Tóm tắt thông báo sáng"`
- Test: `src/lib/queue/registry-schedules.test.ts` (extend expected lists around lines 35 and 83)

**Interfaces:** Consumes `flushMorningDigest` (Task 2). Produces job name `"morning-digest"`.

- [ ] **Step 1:** Update `registry-schedules.test.ts` expectations to include `morning-digest` (cron `40 9 * * 1-5`, `expireInSeconds: 300`); run → FAIL.
- [ ] **Step 2:** Make the five edits above.
- [ ] **Step 3:** Run `npx vitest run src/lib/queue` → PASS; typecheck (the job-names map is likely exhaustive and will flag a miss).
- [ ] **Step 4: Commit** `feat(queue): schedule morning-digest job`.

### Task 4: Route stale-detect, activity-stale, standardization-scan through the digest

**Files:**
- Modify: `src/lib/queue/workers/stale-detect.ts:147` (self section, kind `sla`, severity `danger` when `severity === "high"` else `warning`, same title/body/link, `eventKey: eventId`)
- Modify: `src/lib/queue/workers/activity-stale.ts:56` (lead, kind `activity_stale`, severity `warning`)
- Modify: `src/lib/queue/workers/standardization-scan.ts:74` (lead, kind `standardization`, severity `warning`)
- Test: `src/lib/queue/workers/stale-detect.test.ts` (update mocks: assert `queueDigestItem` called instead of `notifyUser`); add `activity-stale.test.ts` and `standardization-scan.test.ts` only if absent, one test each asserting `queueDigestItem(leaderId, {section:"lead", kind:..., eventKey})`.

**Interfaces:** Consumes `queueDigestItem(userId, DigestItemInput)` (Task 2).

- [ ] **Step 1:** Update/add tests as above; run `npx vitest run src/lib/queue/workers/stale-detect.test.ts` → FAIL.
- [ ] **Step 2:** Replace each `notifyUser(...)` with `queueDigestItem(userId, {...})`, keeping titles, bodies, links and eventKeys byte-identical. Keep ComplianceNotice and alert-state dedupe untouched. Remove now-unused `notifyUser` imports (keep `usersByJiraUsernames` in stale-detect).
- [ ] **Step 3:** Run the three test files → PASS; typecheck.
- [ ] **Step 4: Commit** `refactor(workers): queue SLA, stale and standardization alerts into morning digest`.

### Task 5: Route worklog reminders through the digest

**Files:**
- Modify: `src/lib/queue/workers/worklog-reminders.ts`: line 131 (personal morning reminder → self, `worklog_missing`, `warning`), line 194 (lead digest → lead, `worklog_digest`, `info`), line 237 (escalation → lead, `worklog_escalate`, `danger`). **Leave line 87 (`worklog-eod`) unchanged.**
- Test: `src/lib/queue/workers/worklog-reminders.test.ts`

**Interfaces:** Consumes `queueDigestItem`, `digestItemExists` (Task 2).

- [ ] **Step 1: Update tests:**
  - morning reminder queues a self `worklog_missing` item with eventKey `worklog-morning:<userId>:<previous>`.
  - second run the same day does not queue again (`digestItemExists` true → `alreadySent`).
  - lead digest queues one lead `worklog_digest` item per leader per project.
  - escalate queues one lead `worklog_escalate` item per leader and does not re-queue when a `worklogFlag` for `(userId, previous, "consecutive")` already exists.
  - EOD reminder still calls `notifyUser` directly.
  Run → FAIL.
- [ ] **Step 2:** Implement: replace the three `notifyUser` calls; in the morning job set `alreadySent` from `digestItemExists(user.id, eventKey)`; in escalate replace the `prisma.notification.findFirst` check by `prisma.worklogFlag.findUnique({ where: { userId_workDate_kind: { userId: user.id, workDate: previous, kind: "consecutive" } } })`. Keep titles/bodies/links/eventKeys unchanged.
- [ ] **Step 3:** Run the test file → PASS; typecheck.
- [ ] **Step 4: Commit** `refactor(worklog): queue morning reminders, digests and escalations into morning digest`.

### Task 6: Health-alert one message per cycle

**Files:**
- Create: `src/lib/health/alert-messages.ts`
- Modify: `src/lib/queue/workers/health-alert.ts` (the alert block ~line 132 and the recovery block ~line 150–205; remove the separate "Hệ thống hoạt động bình thường" message)
- Test: `src/lib/health/alert-messages.test.ts`; update `src/lib/queue/workers/health-alert.test.ts`

**Interfaces:**
- Produces:
  - `buildAlertMessage(conditions: { key: string; title: string; body: string }[], date: string): { title: string; body: string; eventKey: string } | null` (null when empty; one condition → its own title/body; several → title `Cảnh báo hệ thống (N)` and one `• title: body` line each; `eventKey = health:alert:${date}:${sortedKeys.join(",")}`).
  - `buildRecoveryMessage(resolvedKeys: string[], date: string): { title: string; body: string; eventKey: string } | null` (null when empty; `jira-stale:X` / `jira-failed:X` → `Đồng bộ Jira ${X}`, `worker-down` → `Worker nền`, other keys → the key; title `Đã phục hồi: ${labels.join(", ")}`; `eventKey = health:recovered:${date}:${sortedKeys.join(",")}`).

- [ ] **Step 1: Write failing tests:** null on empty input for both; single condition passes through; three conditions → one message with three lines and a stable sorted eventKey; recovery labels for the three key shapes. In `health-alert.test.ts` assert exactly one `notifyAll` call for three new keys and one for resolved keys, and zero calls when nothing changes. Run → FAIL.
- [ ] **Step 2:** Implement the pure builders; in `health-alert.ts` replace the per-key loops with one `notifyAll` for new keys (severity `warning`, type `system`) and one for resolved keys (severity `success`); keep the `alerted` / `recovered` counters as the number of keys covered, keep persisting active keys unchanged.
- [ ] **Step 3:** Run `npx vitest run src/lib/health src/lib/queue/workers/health-alert.test.ts` → PASS; typecheck.
- [ ] **Step 4: Commit** `feat(health): batch alert and recovery notifications per cycle`.

### Task 7: CI notifies on failure or recovery only

**Files:**
- Create: `src/lib/queue/workers/webhooks/ci-notify-policy.ts`
- Modify: `src/lib/queue/workers/webhooks/ci.ts` (~line 50–85)
- Test: `src/lib/queue/workers/webhooks/ci-notify-policy.test.ts`; extend the existing ci webhook test if present (`ls src/lib/queue/workers/webhooks/*.test.ts`)

**Interfaces:**
- Produces: `shouldNotifyCi(status: "pending" | "success" | "failed" | "cancelled", previousStatus: string | null): "failed" | "cancelled" | "recovered" | null` (`pending` → null; `failed`/`cancelled` → same value; `success` → `"recovered"` only when `previousStatus` is `failed` or `cancelled`, else null).

- [ ] **Step 1: Write failing tests** for the truth table: pending→null; failed→"failed" (any previous); cancelled→"cancelled"; success with previous null/success/pending → null; success with previous failed/cancelled → "recovered". Run → FAIL.
- [ ] **Step 2:** Implement the policy. In `ci.ts`, **before** the upsert, load `previous = prisma.ciBuildStatus.findFirst({ where: { provider, repo, branch, NOT: { externalId }, status: { not: "pending" } }, orderBy: { receivedAt: "desc" }, select: { status: true } })`. Call `notifyAll` only when `shouldNotifyCi` is non-null; for `"recovered"` use title `CI ${repo} / ${branch} đã xanh trở lại` and severity `success`; failed/cancelled copy unchanged. Return `notified` accordingly.
- [ ] **Step 3:** Run the new test and the existing webhook tests → PASS; typecheck.
- [ ] **Step 4: Commit** `feat(ci): notify on failure or recovery only`.

### Task 8: Verification

- [ ] **Step 1:** `npx tsc --noEmit && npx vitest run && npm run lint` all green.
- [ ] **Step 2:** Local smoke: with the dev DB, run `queueDigestItem` for one lead from two kinds (via a throwaway script in the scratchpad, not committed), trigger `morning-digest` with the admin "run job" action, confirm exactly one notification appears on `/notifications` and the rows have `sentAt` set.
- [ ] **Step 3:** Report in the final message: migration `20261204090000_morning_digest_item` must be applied by the deploy process; SLA alerts now arrive about 09:40 instead of 08:30.

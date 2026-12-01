# Frequent assignees first — implementation plan

Goal: in every assignee picker, people the current user most often assigns tasks to appear at the top.

Signal (decided): `IssueCache` rows where `reporterJira` ∈ aliases of the current user's `jiraUsername`, grouped by `assigneeJira`, ordered by count desc. No migration. Approximation: reporter is treated as the assigner.

## Task 1 — Server helper + endpoint
- New `src/lib/issues/frequent-assignees.ts`:
  `getFrequentAssignees(userId: string, projectKey?: string, limit = 10): Promise<string[]>`
  - Load `User.jiraUsername`; expand with `jiraUsernameAliases` (`@/lib/user-creds`). Return `[]` if none.
  - `prisma.issueCache.groupBy({ by: ["assigneeJira"], where: { deletedAt: null, reporterJira: { in: aliases }, assigneeJira: { not: null }, ...(projectKey && { projectKey }) }, _count: { _all: true }, orderBy: { _count: { assigneeJira: "desc" } }, take: limit })`.
  - Exclude the user's own aliases (already covered by "Gán cho tôi").
  - Small per-(user, project) in-memory cache, 60s TTL, same pattern as `userSearchCache` in `src/app/api/bulk/create/assignees/route.ts`.
- New route `GET /api/issues/frequent-assignees?project=KEY` (session required, 401 otherwise; project optional). Returns `{ assignees: string[] }`.
- Do NOT touch `/api/issues/filters` (its cache is per project scope, not per user).
- Tests: helper (ordering, alias expansion, own-name exclusion, no jiraUsername) and route (401, shape).

## Task 2 — Client hook + query key
- Add `issueKeys.frequentAssignees(project)` in `src/lib/query-keys.ts`.
- New hook `useFrequentAssignees(project)` in `src/hooks/`, `staleTime` 5 min.
- Pure util `prioritizeAssignees(all: string[], frequent: string[]): string[]` (frequent first in rank order, then the rest A→Z, no duplicates, case-insensitive match). Unit test it.

## Task 3 — Board / detail pickers (string-list based)
Apply `prioritizeAssignees` to the `assignees` list passed into:
- `src/app/(app)/board/quick-panel/quick-panel-fields.tsx` (`AssigneePicker`)
- `src/app/(app)/issue/[key]/issue-detail-actions.tsx`
- board list row / bulk bar (`board-list-row.tsx`, `board-list-bulk-bar.tsx`) if they render the list in order.
Best place: where `assignees` is produced (`use-board-filter-options.ts`, `use-issue-detail-controller.ts`) so consumers stay unchanged. Check that the filter-bar assignee filter should NOT be reordered (keep A→Z there; only pickers that assign).

## Task 4 — `AssigneeCombobox` (create / bulk create)
`src/components/task-fields/assignee-combobox.tsx`:
- On focus with empty query, show a "Hay assign" group from `useFrequentAssignees` (display name + avatar like existing rows; resolve displayName via the assignees search or fall back to username).
- With a typed query (≥2 chars), keep Jira search but stable-sort results so frequent assignees come first.
- Keep existing keyboard/Escape/clear behaviour and skeleton loading state.

## Verification
- `npm test` for new/changed units, `npm run lint`, `npx tsc --noEmit`.
- Manual: as a user who has reported tasks assigned to X, open board quick panel, issue detail, create-task form; X is first, "Gán cho tôi" still present.
- Empty state: user with no history sees unchanged order.

## Out of scope
- New assign-event logging / migration (possible later for accuracy).
- Changing `/api/issues/filters` caching.

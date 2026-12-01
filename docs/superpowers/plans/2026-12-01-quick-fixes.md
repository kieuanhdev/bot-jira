# Quick fixes 2026-12 — gỡ digest & lệnh chat, cảnh báo token Jira, lịch nhắc PR, trang Log work

> Tạo: 2026-12-01 · Người viết plan: Claude · Người code: agy (qua `scripts/agent/run-plan.sh`)
> Nhánh: `fix/quick-fixes-2026-12` · Kết quả: 1 nhánh, mỗi task 1 commit, cuối cùng dev tự mở 1 PR.

## Quyết định đã chốt (developer đã duyệt)

| # | Vấn đề | Quyết định |
|---|---|---|
| D1 | "Daily digest" (deliveryMode/digestHour) lưu nhưng không có tác dụng | **Gỡ** khỏi UI, API, schema zod, hook. **Giữ** cột DB `deliveryMode`/`digestHour` (không migration, không sửa `schema.prisma`). |
| D2 | Lệnh chat Discord gần như không dùng được | **Gỡ toàn bộ phần lệnh** (parser, handler, execute, confirm, identity link, webhook inbound). **Giữ** gửi thông báo ra Discord (webhook cá nhân / DM bot / kênh chung). **Giữ** bảng DB (`ChatIdentity`, `ChatMessage`, `ChatMessageConfirmation`), không migration. |
| D3 | Token Jira chết vẫn bị nhắc log work | Khi token không còn hợp lệ: **ngừng nhắc log work** cho người đó và gửi **1 thông báo "kết nối lại"** (không lặp mỗi ngày). Thêm **cảnh báo trước 7 ngày** khi token sắp hết hạn, đọc từ API PAT của Jira DC; nếu Jira không hỗ trợ thì bỏ qua im lặng. |
| D4 | `notify-unmerged-prs` chạy cả T7/CN | Chỉ chạy **T2–T6** (`20 17 * * 1-5`). |
| D5 | Trang Log work | (a) Làm mới toàn bộ dữ liệu worklog sau khi ghi. (b) Giờ bắt đầu của các dòng **nối tiếp nhau** thay vì cùng 09:00. (c) Ô thêm dòng thủ công có **tìm issue**. |
| — | Thông báo buổi sáng dồn dập | **Ngoài phạm vi** (để sau). Không đụng `stale-detect`, `standardization-scan`, lead digest, escalate. |

## Global Constraints

- Ngôn ngữ: code/identifier tiếng Anh; chuỗi hiển thị cho người dùng tiếng Việt, theo giọng văn hiện có.
- Theo `AGENTS.md`: đây là Next.js 16 — đọc `node_modules/next/dist/docs/` trước khi đụng API mới của Next. UI theo `design-system/team-task-web/MASTER.md` (Skeleton cho loading, token màu ngữ nghĩa, lucide-react, `cursor-pointer`, transition 150–200ms).
- **Không** migration, **không** sửa `prisma/schema.prisma`, **không** cài package, **không** sửa `.env*`, `Dockerfile`, `compose.yaml`, `AGENTS.md`, `CLAUDE.md`, `autoimprove/`, `.kilo/`, `prisma/migrations/`.
- Không làm yếu test. Chỉ được xóa test của **file bị xóa** trong task, hoặc sửa assertion mà task **ghi rõ**.
- Mỗi task chỉ làm đúng phạm vi của nó. Thấy vấn đề khác → ghi vào `HANDOFF.md`, không sửa.

### Giới hạn an toàn cho worker agy

- Không `git push`, không PR, không merge, không `reset --hard`, không `checkout -- .`, không xóa branch.
- Không `prisma migrate`, `db:deploy`, `db:seed`. Không gọi Jira/Bitbucket/Discord thật.
- **Dừng lại và báo** (ghi `BLOCKED.md`, không commit) khi: cần đổi DB/schema; cần sửa file cấm; một test có sẵn fail mà task không nhắc; phát hiện code ngoài danh sách dưới đây vẫn phụ thuộc vào thứ đang gỡ và không rõ cách xử lý.

## Review Focus

1. Gỡ sạch nhưng **không gãy** luồng gửi thông báo Discord (D2) và form cài đặt thông báo (D1).
2. Không còn import tới file đã xóa; `npm run build` qua (route bị xóa không còn được tham chiếu).
3. D3: lỗi mạng/5xx khi kiểm tra token **không** được coi là token chết (tránh báo nhầm). Chống lặp thông báo đúng như mô tả.
4. D5: giờ bắt đầu tính theo giờ Việt Nam (`+07:00`), không lệch ngày.

---

## Task 1 — Gỡ chế độ Daily digest (D1)

Files:
- Xóa `src/app/(app)/settings/notification-preferences/delivery-mode-card.tsx`.
- `src/app/(app)/settings/notification-preferences.tsx`: bỏ import/render `DeliveryModeCard` (~dòng 23, 335), bỏ `handleDeliveryModeChange`, `handleDigestHourChange` (~157–166), bỏ `deliveryMode`/`digestHour` khỏi giá trị mặc định (~66–67).
- `src/app/(app)/settings/lib/notification-type-details.ts`: bỏ 2 field `deliveryMode?`, `digestHour?` (~10–11).
- `src/hooks/use-settings.ts`: bỏ `deliveryMode?`, `digestHour?` (~77–78).
- `src/lib/api/schemas/notify.ts`: bỏ `deliveryMode`, `digestHour` (~22–23). Nếu schema là `.strict()` thì client cũ gửi lên sẽ bị 400 — **không** để vậy: dùng schema không strict (bỏ qua key thừa). Kiểm tra `src/lib/api/schemas/notify.test.ts`, chỉ sửa assertion nói về 2 field này.
- `src/app/api/notify/preferences/route.ts`: GET không trả `deliveryMode`/`digestHour` (~60–61, 150–151); PUT/POST không đọc/ghi 2 field này (~97–134). Cột DB giữ nguyên, để default.
- `src/app/api/notify/preferences/route.test.ts`: chỉ sửa/xóa các assertion về `deliveryMode`/`digestHour`.
- `README.md` dòng 27: bỏ cụm ", digest mode".

**Không đụng** digest của Discord (`buildChatDigest`, `chatDigestGroupPrefix`, `CHAT_DIGEST_WINDOW_MS` trong `src/lib/notify/chat-delivery.ts`, `deliver-notifications.ts`) — đó là gom tin Discord, khác chức năng.

Steps:
- [x] Sau khi sửa: `grep -rn "deliveryMode\|digestHour" src` chỉ còn lại (nếu có) trong test đã cập nhật hoặc không còn gì.
- [x] Chạy test của `src/app/api/notify/preferences`, `src/lib/api/schemas/notify.test.ts`.
- [x] Commit: `refactor(notify): remove the unused daily digest delivery mode`

QA tay: Settings → Thông báo không còn thẻ "Cách nhận thông báo"/digest; bật/tắt từng loại thông báo vẫn lưu được.

## Task 2 — Gỡ lệnh chat Discord, giữ gửi thông báo (D2)

Xóa (kèm file `.test.ts` tương ứng):
- `src/lib/chat/commands.ts`, `execute.ts`, `confirmation.ts`, `correlation.ts`, `authorization.ts`, `types.ts`, `identity.ts`, thư mục `src/lib/chat/handlers/`, `src/lib/chat/handlers.test.ts`.
- `src/app/api/webhooks/chat/route.ts` (+ test nếu có).
- `src/app/api/chat/` (cả `identity/route.ts`, `identity/link`, `identity/unlink`).

Trước khi xóa, chạy `grep -rn` cho từng module trên ngoài `src/lib/chat/` để chắc không còn ai import. Đã biết: `@/lib/chat/authorization` **không** được `src/lib/sentry/runner-auth.ts` import (đã kiểm tra) — vẫn grep lại. Nếu phát hiện phụ thuộc khác ngoài danh sách → dừng và báo.

Sửa:
- `src/lib/chat/discord.ts`: bỏ `verifyDiscordSignature` và `normalizeDiscordInbound` (chỉ dùng cho inbound) cùng test của chúng trong `discord.test.ts`; sửa comment đầu file (~dòng 13) không còn nhắc `/api/webhooks/chat`. `discordProvider.reply` chỉ được gọi từ webhook inbound — bỏ `reply` khỏi `discordProvider` và khỏi interface `ChatProvider`. Giữ mọi hàm gửi (`sendDiscordWebhook`, `sendDiscordDirectMessage`, `discordProvider`, `renderText`, `resolveAbsoluteUrl`, `hasDiscordConfig`, …).
- `src/lib/chat/index.ts`: bỏ type `InboundMessage` và phần comment về commands/identity nếu không còn dùng; giữ `ChatProvider` (chỉ còn `name` và `send`).
- `src/lib/chat/discord-integration.ts`: bỏ khối `tx.chatIdentity.upsert(...)` (~63–74). Thay kiểm tra trùng ID (~39–45) bằng: `tx.discordIntegration.findFirst({ where: { discordUserId, userId: { not: args.userId } } })` → nếu có thì vẫn throw `"This Discord User ID is already linked to another account"`. Cập nhật test liên quan (`src/app/api/discord/integration/route.test.ts`, test của discord-integration nếu có) cho đúng hành vi mới.
- `src/proxy.ts` (~74–75): bỏ ngoại lệ `/api/chat`. `src/proxy.test.ts:82`: đổi assertion `/api/chat/identity/link` sang một path loại trừ khác vẫn còn tồn tại, hoặc xóa riêng dòng đó (thay đổi được phép).
- `src/lib/env.ts`: bỏ `discordWebhookSecret` nếu không còn chỗ đọc. **Không** sửa `.env.example` (file cấm) — ghi vào HANDOFF để dev tự bỏ `DISCORD_WEBHOOK_SECRET`.
- `src/app/(app)/settings/chat-linking.tsx`: rà chuỗi hiển thị, bỏ mọi câu nhắc tới "lệnh"/command nếu có. Giữ nguyên 2 kiểu nhận thông báo `webhook` / `user_id`.
- `README.md`: dòng bảng #11 → "Chat (Discord) — nhận cảnh báo"; bỏ dòng `POST /api/webhooks/chat` (~175); câu về `DISCORD_WEBHOOK_SECRET` (~200) ghi "không còn dùng".
- Không sửa `prisma/schema.prisma` (giữ model và comment).

Steps:
- [x] `grep -rn "lib/chat/\(commands\|execute\|handlers\|confirmation\|correlation\|authorization\|identity\|types\)\|webhooks/chat\|api/chat/" src` → rỗng.
- [x] Chạy test: `src/lib/chat`, `src/lib/notify`, `src/app/api/discord`, `src/proxy.test.ts`, `src/lib/queue/workers/deliver-notifications.test.ts`.
- [x] Commit: `refactor(chat): drop Discord chat commands, keep Discord notifications`

QA tay: Settings → Chat lưu được webhook và User ID; "Gửi thử"/thông báo mới vẫn tới Discord; lưu cùng 1 User ID cho 2 tài khoản vẫn báo lỗi trùng.

## Task 3 — Nhắc PR chưa merge chỉ T2–T6 (D4)

- `src/lib/queue/schedules.ts:36`: cron `notify-unmerged-prs` → `"20 17 * * 1-5"`.
- `src/lib/queue/registry-schedules.test.ts`: cập nhật dòng 59 (cron) và dòng 107 (`{ cron: "20 17 * * 1-5", label: "T2-T6 17:20" }`). Dòng 99 (`formatCronSchedule("20 17 * * *")`) là test của formatter, **giữ nguyên**.
- [x] Chạy `src/lib/queue/registry-schedules.test.ts`.
- [x] Commit: `fix(queue): send unmerged PR reminders on weekdays only`

## Task 4 — Module kiểm tra sức khỏe token Jira (D3, phần thư viện)

Tạo `src/lib/jira/token-health.ts` (+ `token-health.test.ts`, mock `fetch`/client như các test trong `src/lib/jira/client-transport.test.ts`):

```ts
export type JiraTokenValidity = "valid" | "invalid" | "unknown";
export async function checkJiraTokenValidity(auth: JiraAuth): Promise<JiraTokenValidity>;
export type ExpiringJiraToken = { id: string; name: string; expiringAt: Date };
export async function listExpiringJiraTokens(auth: JiraAuth, now: Date, withinDays = 7): Promise<ExpiringJiraToken[]>;
```

- `checkJiraTokenValidity`: gọi `jiraWith(auth).me()`. Thành công → `"valid"`. `JiraRequestError` (`src/lib/jira/errors.ts`) có `status` 401 hoặc 403 → `"invalid"`. Mọi lỗi khác (mạng, timeout, 5xx, 429) → `"unknown"`.
- `listExpiringJiraTokens`:
  - Chỉ chạy khi `auth.authMode === "Bearer"`; ngược lại trả `[]`.
  - Gọi `GET /rest/pat/latest/tokens` (Jira DC Personal Access Tokens API; mỗi phần tử có `id`, `name`, `createdAt`, `expiringAt` dạng ISO, có thể thiếu `expiringAt` nếu token không hết hạn). Nếu `jiraWith` chưa có hàm phù hợp, thêm `listPersonalAccessTokens()` vào object trả về của `jiraWith` trong `src/lib/jira/client.ts` dùng `boundRequestOnce` (không retry).
  - Trả các token có `expiringAt` trong khoảng `(now, now + withinDays]`, sắp theo `expiringAt` tăng dần.
  - **Mọi** lỗi (404 do Jira cũ, 403, mạng, JSON lạ) → trả `[]`, không throw, log ở mức debug/warn bằng `src/lib/logger.ts` theo cách các module khác làm.
- Test: valid / 401 / 403 / 500 / lỗi mạng; danh sách token: rỗng, không có `expiringAt`, đã hết hạn (bỏ qua), trong 7 ngày (lấy), sau 7 ngày (bỏ qua), 404 → `[]`, basic auth → `[]` và không gọi fetch.
- [x] Commit: `feat(jira): add token validity and expiry checks`

## Task 5 — Dùng token health trong nhắc log work (D3, phần worker)

File: `src/lib/queue/workers/worklog-reminders.ts` (+ test hiện có của file này nếu có; nếu chưa có thì thêm test cho hàm helper mới, mock `token-health`).

- `reminderUsers()` select thêm `jiraUserEnc`, `jiraTokenEnc`, `jiraAuth`, `jiraUsername`, `jiraVerifiedAt`; dựng `JiraAuth` bằng `userJiraAuth` (`src/lib/user-creds.ts`).
- Helper mới trong file (hoặc `src/lib/worklogs/token-alerts.ts` nếu file worker quá dài):
  `async function ensureJiraTokenUsable(user, now): Promise<boolean>`
  - `checkJiraTokenValidity(auth)`; `"invalid"` → gửi (nếu chưa gửi) rồi trả `false`; `"valid"`/`"unknown"` → `true`.
  - Thông báo token chết: `notifyUser(user.id, { type: "system", severity: "danger", title: "Kết nối Jira của bạn đã hết hạn", body: "Token Jira không còn dùng được nên web tạm dừng nhắc log work. Vào Cài đặt để nhập token mới.", link: "/settings", eventKey })` với `eventKey = \`jira-token-invalid:${user.id}:${user.jiraVerifiedAt?.toISOString() ?? "never"}\``. Kiểm tra `prisma.notification.findFirst({ where: { userId, type: "system", eventKey } })` trước, giống mẫu `already` đang có → mỗi "lần chết" chỉ báo 1 lần; khi người dùng lưu token mới, `jiraVerifiedAt` đổi nên lần chết sau sẽ báo lại.
- `runWorklogReminderEod` và vòng người dùng của `runWorklogReviewMorning`: gọi helper trước khi tính giờ; `false` → `continue` (không gửi nhắc log work). Đếm thêm `tokenInvalid` vào `stats`.
- Cảnh báo sắp hết hạn: **chỉ trong `runWorklogReviewMorning`** (T2–T6 09:30), với người có token `"valid"`: `listExpiringJiraTokens(auth, now)`; với mỗi token: `eventKey = \`jira-token-expiring:${user.id}:${token.id}\``, chưa gửi thì `notifyUser({ type: "system", severity: "warning", title: \`Token Jira "${token.name}" hết hạn ngày ${dd/MM/yyyy theo giờ VN}\`, body: "Nếu đây là token bạn đang dùng cho web này, hãy tạo token mới trên Jira và cập nhật trong Cài đặt trước ngày đó.", link: "/settings", eventKey })`. Dùng helper format ngày có sẵn trong `src/lib/date` / `src/lib/format/time.ts` nếu có, theo `APP_TIMEZONE`. Đếm `tokenExpiring` vào `stats`.
- Không đổi phần lead digest / escalate (ngoài phạm vi).
- Các lời gọi Jira chạy tuần tự từng người là chấp nhận được (team vài chục người).
- [x] Test: người token invalid → không nhắc log, nhận 1 thông báo, chạy lần 2 không nhận thêm; token unknown → vẫn nhắc như cũ; token sắp hết hạn → 1 thông báo/token, chạy lại không lặp.
- [x] Commit: `feat(worklog): pause reminders and warn when the Jira token is dead or expiring`

Ghi chú khi làm: thông báo token dùng type `"worklog"` thay cho `"system"` như dự kiến ban đầu, vì `"system"` nằm trong `DEFAULT_DISABLED_NOTIFICATION_TYPES` nên hầu hết người dùng sẽ không nhận được. Helper nằm ở `src/lib/worklogs/token-alerts.ts`.

QA tay (dev): với Jira công ty, gọi thử `GET /rest/pat/latest/tokens` bằng PAT để xác nhận endpoint tồn tại; nếu 404 thì phần cảnh báo trước 7 ngày sẽ không bao giờ bắn (đúng thiết kế).

## Task 6 — Log work: làm mới sau khi ghi + giờ bắt đầu nối tiếp (D5a, D5b)

File: `src/app/(app)/worklog/today/today-client.tsx`.

- D5a — trong `submit.onSuccess` (~159): đổi `invalidateQueries({ queryKey: ["worklogs", "today"] })` thành `invalidateQueries({ queryKey: ["worklogs"] })` (giống `declareLeave`/`undoLeave`). Vì `lines` lấy từ `drafts[workDate] ?? linesFrom(data)`, draft hiện tại vẫn giữ các dòng lỗi — **giữ** hành vi đó; chỉ dữ liệu server (`loggedSeconds`, badge "Ngày này đã log") được làm mới.
- D5b — thay `startedFor(workDate)` cố định 09:00 bằng hàm thuần mới, tách ra `src/app/(app)/worklog/today/lib/started-at.ts` (+ test):
  ```ts
  export function sequentialStartTimes(workDate: string, alreadyLoggedSeconds: number, durations: number[]): string[]
  ```
  - Mốc đầu = `${workDate}T09:00:00+07:00` + `alreadyLoggedSeconds` (dòng mới xếp sau phần đã log trong ngày).
  - Dòng i bắt đầu = mốc đầu + tổng `durations[0..i-1]`. Trả ISO string.
  - Không để vượt ngày: nếu thời điểm bắt đầu vượt `23:00` giờ VN của `workDate` thì kẹp về `23:00` (Jira chỉ cần ngày đúng).
  - `durations` lấy từ `parseJiraDuration(line.timeSpent) ?? 0` theo đúng thứ tự `selected`; `alreadyLoggedSeconds = data?.loggedSeconds ?? 0`.
  - Test: không có log trước (09:00, 11:00, …), có 3h đã log (bắt đầu 12:00), tràn → kẹp 23:00, đúng ngày theo múi giờ VN khi chạy với `TZ=UTC` và `TZ=Asia/Ho_Chi_Minh`.
- Không đổi API `/api/worklogs/batch`.
- Ghi chú khi làm: kẹp giờ bắt đầu ở **18:00** (không phải 23:00), vì `evaluateWorklogPolicy` chặn log bắt đầu sau 18:00 nếu không tick OT. Các dòng còn trong bản nháp lấy lại dữ liệu gợi ý mới nhất theo mã issue sau khi làm mới.
- [x] Chạy test file mới + test liên quan tới worklog today nếu có.
- [x] Commit: `fix(worklog): refresh log-work data after submit and chain start times`

QA tay: log 2 dòng 1h → số "Đã log" và thanh tiến độ tăng ngay, không cần tải lại; trên Jira 2 worklog bắt đầu nối tiếp; tab My work → bảng chấm công tuần cập nhật.

## Task 7 — Log work: tìm issue khi thêm dòng thủ công (D5c)

- Tạo `src/app/(app)/worklog/today/issue-key-picker.tsx`: combobox dùng `Command`/`Popover` theo mẫu các combobox trong `src/components/task-fields/` và dữ liệu từ hook có sẵn `useIssueSearch(q)` (`src/hooks/use-branches.ts`, gọi `/api/issues/search?q=`).
  - Props: `value: string`, `onChange(jiraKey: string)`.
  - Gõ ≥2 ký tự → hiện tối đa 8 kết quả: key (mono), summary (truncate), status badge. Chọn → `onChange(item.jiraKey)`.
  - Vẫn cho phép gõ tay key rồi Enter/blur (giữ hành vi cũ: tự upper-case) khi không có kết quả hoặc issue chưa có trong cache.
  - Loading dùng `Skeleton`; không có kết quả → dòng gợi ý ngắn "Không thấy — nhập đúng mã issue rồi nhấn Enter"; Escape đóng popup và không xóa giá trị; `aria-label="Mã issue"`.
- `today-client.tsx` (~452–457): thay `<Input …>` của dòng không có `item` bằng `IssueKeyPicker`.
- Không thêm package. Không đổi `/api/issues/search`.
- [x] Typecheck + eslint file mới. Nếu thư mục có test component (vitest + jsdom), thêm test chọn kết quả và gõ tay; nếu dự án không test component kiểu này thì bỏ qua và ghi vào HANDOFF.
- [x] Commit: `feat(worklog): search issues when adding a manual log line`

QA tay: "Thêm dòng" → gõ một phần summary → chọn issue → key điền đúng, ghi được; gõ tay key không có trong cache vẫn ghi được; kiểm tra light + dark.

---

## Phụ lục A — Lệnh chạy

```bash
PLAN=docs/superpowers/plans/2026-12-01-quick-fixes.md \
BRANCH=fix/quick-fixes-2026-12 \
RUN_DIR=.agent_run/quick-fixes \
TASKS_SPEC="1|build,qa 2|build,qa 3| 4| 5| 6|qa,tz 7|build,qa" \
scripts/agent/run-plan.sh
```

## Phụ lục B — Task bị bỏ qua

(trống)

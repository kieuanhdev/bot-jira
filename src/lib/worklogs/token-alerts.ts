import { prisma } from "@/lib/prisma";
import { notifyUser } from "@/lib/notify";
import { toDateKey } from "@/lib/date";
import { userJiraAuth } from "@/lib/user-creds";
import { checkJiraTokenValidity, listExpiringJiraTokens } from "@/lib/jira/token-health";
import { JIRA_TOKEN_SETTINGS_HREF } from "@/lib/jira/token-settings-link";

/**
 * Token alerts go out as "worklog" notifications: they replace the log-work
 * reminder, and "worklog" is on by default while "system" is opt-in.
 */
const ALERT_TYPE = "worklog";

export type TokenAlertUser = {
  id: string;
  jiraUserEnc: string | null;
  jiraTokenEnc: string | null;
  jiraAuth: string | null;
  jiraVerifiedAt: Date | null;
};

async function notifyOnce(
  userId: string,
  eventKey: string,
  message: { severity: "danger" | "warning"; title: string; body: string }
): Promise<boolean> {
  const already = await prisma.notification.findFirst({ where: { userId, type: ALERT_TYPE, eventKey } });
  if (already) return false;
  await notifyUser(userId, { type: ALERT_TYPE, link: JIRA_TOKEN_SETTINGS_HREF, eventKey, ...message });
  return true;
}

/**
 * Whether reminders that need the user's Jira token should go to this user.
 * A token Jira rejects (401/403) gets one "reconnect" notification per broken
 * token (a new token sets a new jiraVerifiedAt) and pauses the reminders.
 * Unknown results (Jira down, undecryptable credential) keep the old behaviour.
 */
export async function ensureJiraTokenUsable(
  user: TokenAlertUser
): Promise<{ usable: boolean; alerted: boolean; valid: boolean }> {
  const auth = userJiraAuth(user);
  if (!auth) return { usable: true, alerted: false, valid: false };
  const validity = await checkJiraTokenValidity(auth);
  if (validity !== "invalid") return { usable: true, alerted: false, valid: validity === "valid" };

  const eventKey = `jira-token-invalid:${user.id}:${user.jiraVerifiedAt?.toISOString() ?? "never"}`;
  const alerted = await notifyOnce(user.id, eventKey, {
    severity: "danger",
    title: "Kết nối Jira của bạn đã hết hạn",
    body: "Token Jira không còn dùng được nên web tạm dừng nhắc log work. Vào Cài đặt để nhập token mới.",
  });
  return { usable: false, alerted, valid: false };
}

function formatDateVn(date: Date): string {
  return toDateKey(date).split("-").reverse().join("/");
}

/** Warns once per personal access token that expires within 7 days. Returns how many warnings were sent. */
export async function warnExpiringJiraTokens(user: TokenAlertUser, now: Date): Promise<number> {
  const auth = userJiraAuth(user);
  if (!auth) return 0;
  let sent = 0;
  for (const token of await listExpiringJiraTokens(auth, now)) {
    const delivered = await notifyOnce(user.id, `jira-token-expiring:${user.id}:${token.id}`, {
      severity: "warning",
      title: `Token Jira "${token.name}" hết hạn ngày ${formatDateVn(token.expiringAt)}`,
      body: "Nếu đây là token bạn đang dùng cho web này, hãy tạo token mới trên Jira và cập nhật trong Cài đặt trước ngày đó.",
    });
    if (delivered) sent += 1;
  }
  return sent;
}

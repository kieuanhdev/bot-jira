import { prisma } from "@/lib/prisma";
import { notifyUser } from "@/lib/notify";
import { previousWorkingDay, workDateKey } from "@/lib/date/working-calendar";
import { loadWorkingCalendar } from "./context";
import { getDailyTotals } from "./daily";
import { formatClock } from "./policy";

/**
 * Sends one sample of each worklog notification (end-of-day, morning review,
 * escalation) to a single user, using their real logged hours. Each call uses
 * a fresh event key, so an admin can resend as often as needed while testing.
 */
export async function sendWorklogSamplesToUser(userId: string, now = new Date()): Promise<number> {
  const calendar = await loadWorkingCalendar();
  const today = workDateKey(now);
  const previous = previousWorkingDay(today, calendar);
  const totals = await getDailyTotals(userId, previous, today);
  const loggedOn = (date: string) => totals.find((row) => row.workDate === date)?.seconds ?? 0;
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { displayName: true } });
  const name = user?.displayName ?? "Bạn";
  const stamp = now.getTime();

  const samples = [
    {
      kind: "eod",
      severity: "warning" as const,
      title: `[Thử] Hôm nay bạn mới log ${formatClock(loggedOn(today))}/8h`,
      body: "Mở form log nhanh để ghi nốt trước khi hết ngày.",
      link: "/worklog/today",
    },
    {
      kind: "morning",
      severity: "warning" as const,
      title: `[Thử] Ngày ${previous} bạn mới log ${formatClock(loggedOn(previous))}`,
      body: "Nhắc lần 2: bổ sung worklog cho ngày làm việc trước.",
      link: "/worklog/today",
    },
    {
      kind: "escalate",
      severity: "danger" as const,
      title: `[Thử] ${name} thiếu log 2 ngày làm việc`,
      body: `Mẫu thông báo lead nhận khi một thành viên thiếu giờ ngày ${previousWorkingDay(previous, calendar)} và ${previous}.`,
      link: `/worklog/team?date=${previous}`,
    },
  ];

  for (const sample of samples) {
    await notifyUser(userId, {
      type: "worklog",
      severity: sample.severity,
      title: sample.title,
      body: sample.body,
      link: sample.link,
      eventKey: `worklog-test:${sample.kind}:${userId}:${stamp}`,
    });
  }
  return samples.length;
}

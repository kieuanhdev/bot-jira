import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { allowedLogDates } from "@/lib/date/working-calendar";
import { getTodaySummary } from "@/lib/worklogs/daily";
import { loadWorkingCalendar } from "@/lib/worklogs/context";

export async function GET() {
  const session = await getSession();
  if (!session?.user?.id) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const now = new Date();
  const [summary, calendar] = await Promise.all([
    getTodaySummary(session.user.id, now),
    loadWorkingCalendar(),
  ]);
  return NextResponse.json({ ...summary, logDates: allowedLogDates(now, calendar) });
}

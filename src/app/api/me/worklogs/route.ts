import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { addDaysToKey, isDateKey } from "@/lib/date";
import { getDailyTotals, weekDates } from "@/lib/worklogs/daily";

export async function GET(req: Request) {
  const session = await getSession();
  if (!session?.user?.id) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const url = new URL(req.url);
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  const dates = from && to && isDateKey(from) && isDateKey(to)
    ? expandDates(from, to)
    : await weekDates();
  const totals = await getDailyTotals(session.user.id, dates[0], dates[dates.length - 1]);
  const byDate = new Map(totals.map((day) => [day.workDate, day]));
  const days = dates.map((workDate) => byDate.get(workDate) ?? { workDate, seconds: 0, entries: [] });
  return NextResponse.json({ from: dates[0], to: dates[dates.length - 1], days });
}

function expandDates(from: string, to: string): string[] {
  const dates: string[] = [];
  let cursor = from;
  for (let i = 0; i < 31 && cursor <= to; i++) {
    dates.push(cursor);
    cursor = addDaysToKey(cursor, 1);
  }
  return dates.length > 0 ? dates : [from];
}

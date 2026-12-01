import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { buildWorklogSuggestions } from "@/lib/worklogs/suggestions";

/** Suggested worklog lines for today or the previous working day (`?date=YYYY-MM-DD`). */
export async function GET(req: Request) {
  const session = await getSession();
  if (!session?.user?.id) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const date = new URL(req.url).searchParams.get("date");
  return NextResponse.json(await buildWorklogSuggestions(session.user.id, date));
}

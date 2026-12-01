import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { getFrequentAssignees } from "@/lib/issues/frequent-assignees";

/** Assignees the current user assigns tasks to most often (most frequent first). */
export async function GET(req: Request) {
  const session = await getSession();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const project = new URL(req.url).searchParams.get("project");
  const assignees = await getFrequentAssignees(session.user.id, project);
  return NextResponse.json({ assignees });
}

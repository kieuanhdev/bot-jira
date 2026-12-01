import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { resolveViolationAccess } from "@/lib/violations/access";
import { getViolationsData, parseViolationRange } from "@/lib/violations/service";

/** Violation board: admins/leads see everyone, project leaders see their own projects. */
export async function GET(req: Request) {
  const session = await getSession();
  if (!session?.user?.id) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const access = await resolveViolationAccess(session);
  if (!access) return NextResponse.json({ error: "forbidden" }, { status: 403 });

  const range = parseViolationRange(new URL(req.url).searchParams.get("range"));
  try {
    return NextResponse.json(await getViolationsData(access, range));
  } catch (error) {
    console.error("[Violations API Error]", error);
    return NextResponse.json({ error: "failed_to_fetch_violations" }, { status: 500 });
  }
}

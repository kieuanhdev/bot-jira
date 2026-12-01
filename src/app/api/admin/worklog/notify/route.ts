import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession, isAdmin } from "@/lib/session";
import { readJsonBody } from "@/lib/api/json-body";
import { startBoss } from "@/lib/queue/boss";
import { audit } from "@/lib/audit";
import { sendWorklogSamplesToUser } from "@/lib/worklogs/test-notify";

const BodySchema = z.object({ target: z.enum(["me", "team"]) });

/**
 * Admin-only manual worklog notifications. The fixed schedules (17:30, 09:30,
 * 09:35) keep running; this only adds an on-demand send.
 * - `me`: one sample of each notification to the caller, repeatable.
 * - `team`: queue the end-of-day reminder now for everyone under the minimum
 *   (each person still gets it at most once per day).
 */
export async function POST(req: Request) {
  const session = await getSession();
  if (!session?.user?.id) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!isAdmin(session)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const parsed = await readJsonBody(req, BodySchema);
  if (!parsed.ok) return parsed.response;

  try {
    if (parsed.data.target === "me") {
      const sent = await sendWorklogSamplesToUser(session.user.id);
      await audit({
        actorId: session.user.id,
        actorEmail: session.user.email ?? null,
        action: "admin.worklog.notify_self",
        target: session.user.id,
        source: "web",
      });
      return NextResponse.json({ ok: true, target: "me", sent });
    }

    const boss = await startBoss();
    const jobId = await boss.send("worklog-reminder-eod", { force: true }, {
      singletonKey: "worklog-reminder-eod:manual",
      singletonSeconds: 30,
      retryLimit: 0,
    });
    if (!jobId) {
      return NextResponse.json({ error: "Đang có một lượt gửi chạy, thử lại sau ít giây." }, { status: 409 });
    }
    await audit({
      actorId: session.user.id,
      actorEmail: session.user.email ?? null,
      action: "admin.worklog.notify_team",
      target: "worklog-reminder-eod",
      source: "web",
    });
    return NextResponse.json({ ok: true, target: "team", jobId });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

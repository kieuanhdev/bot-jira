import { NextResponse } from "next/server";
import { getSession, isAdmin } from "@/lib/session";
import { startBoss } from "@/lib/queue/boss";
import { buildScheduleDefinitions } from "@/lib/queue/schedules";
import type { JobName } from "@/lib/queue/job-names";
import { env } from "@/lib/env";
import { audit } from "@/lib/audit";

export async function POST(
  _req: Request,
  props: { params: Promise<{ name: string }> }
) {
  const session = await getSession();
  if (!session?.user) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!isAdmin(session)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const { name } = await props.params;
  const definitions = buildScheduleDefinitions(env.pollIntervalMs);
  const definition = definitions.find((s) => s.name === (name as JobName));

  if (!definition) {
    return NextResponse.json(
      { error: `Job '${name}' is not in manual run allowlist` },
      { status: 400 }
    );
  }

  try {
    const boss = await startBoss();

    // A job that is still running must not be started a second time. The queue
    // counts can trail by up to a minute, so the shared throttle below is the
    // second line of defence.
    const queue = await boss.getQueue(name).catch(() => null);
    if (queue && queue.activeCount > 0) {
      return NextResponse.json({ error: "Job is already queued or running" }, { status: 409 });
    }

    // Same throttle slot and expiry as the scheduled run (no separate key), so a manual
    // run and the scheduled one cannot start together and a long job is not expired early.
    // `force` lets time-gated jobs (worklog reminders) run outside their window when an admin clicks Run.
    const jobId = await boss.send(name, { force: true }, {
      singletonSeconds: definition.options.singletonSeconds,
      expireInSeconds: definition.options.expireInSeconds,
      retryLimit: 0,
    });

    if (!jobId) {
      return NextResponse.json(
        { error: "Job is already queued or running" },
        { status: 409 }
      );
    }

    await audit({
      actorId: session.user.id,
      actorEmail: session.user.email,
      action: "admin.job.run",
      target: name,
      source: "web",
    });

    return NextResponse.json({ ok: true, jobId, name });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { isDateKey } from "@/lib/date";
import { readJsonBody } from "@/lib/api/json-body";
import { SECONDS_PER_HOUR } from "@/lib/format/time";
import { TARGET_SECONDS } from "@/lib/worklogs/policy";

export async function POST(req: Request) {
  const session = await getSession();
  if (!session?.user?.id) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const parsed = await readJsonBody(req, z.object({
    date: z.string(),
    half: z.boolean().optional(),
    offHours: z.number().min(0.5).max(8).optional(),
    remove: z.boolean().optional(),
  }));
  if (!parsed.ok) return parsed.response;
  if (!isDateKey(parsed.data.date)) {
    return NextResponse.json({ error: "Ngày không hợp lệ." }, { status: 400 });
  }
  if (parsed.data.remove) {
    await prisma.leaveDay.deleteMany({ where: { userId: session.user.id, date: parsed.data.date } });
    return NextResponse.json({ ok: true });
  }
  let half = Boolean(parsed.data.half);
  let offSeconds: number | null = null;
  if (parsed.data.offHours !== undefined) {
    const requestedSeconds = Math.round(parsed.data.offHours * SECONDS_PER_HOUR);
    if (requestedSeconds >= TARGET_SECONDS) {
      half = false;
      offSeconds = null;
    } else {
      half = true;
      offSeconds = requestedSeconds;
    }
  }
  const row = await prisma.leaveDay.upsert({
    where: { userId_date: { userId: session.user.id, date: parsed.data.date } },
    create: { userId: session.user.id, date: parsed.data.date, half, offSeconds },
    update: { half, offSeconds },
  });
  return NextResponse.json(row);
}

import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { isDateKey } from "@/lib/date";
import { readJsonBody } from "@/lib/api/json-body";

export async function POST(req: Request) {
  const session = await getSession();
  if (!session?.user?.id) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const parsed = await readJsonBody(req, z.object({
    date: z.string(),
    half: z.boolean().optional(),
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
  const row = await prisma.leaveDay.upsert({
    where: { userId_date: { userId: session.user.id, date: parsed.data.date } },
    create: { userId: session.user.id, date: parsed.data.date, half: Boolean(parsed.data.half) },
    update: { half: Boolean(parsed.data.half) },
  });
  return NextResponse.json(row);
}

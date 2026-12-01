import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { agingWip, cycleTimeBands } from "@/lib/reports/cycle-time";

export async function GET(req: Request) {
  const session = await getSession();
  if (!session?.user?.id) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const projectKey = new URL(req.url).searchParams.get("project")?.toUpperCase() ?? "";
  const done = await prisma.issueCache.findMany({
    where: {
      deletedAt: null,
      statusCategory: "done",
      completedAt: { not: null },
      createdAt: { not: null },
      ...(projectKey ? { projectKey } : {}),
    },
    select: { points: true, type: true, createdAt: true, completedAt: true },
    take: 2000,
    orderBy: { completedAt: "desc" },
  });
  const samples = done.flatMap((issue) => {
    if (!issue.createdAt || !issue.completedAt) return [];
    const cycleDays = Math.max(0, (issue.completedAt.getTime() - issue.createdAt.getTime()) / 86_400_000);
    return [{ points: issue.points, issueType: issue.type || "unknown", cycleDays }];
  });
  const open = await prisma.issueCache.findMany({
    where: { deletedAt: null, statusCategory: { not: "done" }, ...(projectKey ? { projectKey } : {}) },
    select: { createdAt: true },
    take: 2000,
  });
  const ages = open.map((issue) =>
    issue.createdAt ? Math.max(0, (Date.now() - issue.createdAt.getTime()) / 86_400_000) : 0
  );
  return NextResponse.json({ ...cycleTimeBands(samples), aging: agingWip(ages), sampleCount: samples.length });
}

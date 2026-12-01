import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/session";

/** Estimate numbers for the log-work dialog: original, remaining, total logged, and the caller's share. */
export async function GET(_req: Request, ctx: { params: Promise<{ key: string }> }) {
  const session = await getSession();
  if (!session?.user?.id) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { key } = await ctx.params;
  const jiraKey = key.trim().toUpperCase();
  const [issue, mine] = await Promise.all([
    prisma.issueCache.findUnique({
      where: { jiraKey },
      select: { originalEstimateSeconds: true, remainingEstimateSeconds: true, timeSpent: true, points: true },
    }),
    prisma.worklog.aggregate({
      where: { jiraKey, userId: session.user.id, deletedAt: null },
      _sum: { timeSpentSeconds: true },
    }),
  ]);
  return NextResponse.json({
    originalSeconds: issue?.originalEstimateSeconds ?? null,
    remainingSeconds: issue?.remainingEstimateSeconds ?? null,
    spentSeconds: issue?.timeSpent ?? null,
    mineSeconds: mine._sum.timeSpentSeconds ?? 0,
    points: issue?.points ?? null,
  });
}

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/session";

export async function GET() {
  const session = await getSession();
  if (!session?.user?.id) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const leadProjects = await prisma.projectMember.findMany({
    where: { userId: session.user.id, role: "leader" },
    select: { projectKey: true },
  });
  const isAdmin = session.user.role === "admin" || session.user.role === "lead";
  if (!isAdmin && leadProjects.length === 0) return NextResponse.json({ items: [] });
  const requests = await prisma.worklogRequest.findMany({
    where: isAdmin
      ? { status: "pending" }
      : {
          status: "pending",
          OR: leadProjects.map((project) => ({ jiraKey: { startsWith: `${project.projectKey}-` } })),
        },
    orderBy: { createdAt: "asc" },
    take: 100,
    include: { user: { select: { displayName: true } } },
  });
  return NextResponse.json({
    items: requests.map((item) => ({
      id: item.id,
      kind: item.kind,
      jiraKey: item.jiraKey,
      startedAt: item.startedAt,
      timeSpentSeconds: item.timeSpentSeconds,
      comment: item.comment,
      reason: item.reason,
      status: item.status,
      requester: item.user.displayName,
      createdAt: item.createdAt,
    })),
  });
}

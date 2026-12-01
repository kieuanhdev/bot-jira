import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { readJsonBody } from "@/lib/api/json-body";
import { reviewWorklogRequest } from "@/lib/worklogs/review";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session?.user?.id) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const parsed = await readJsonBody(req, z.object({ decision: z.enum(["approved", "rejected"]) }));
  if (!parsed.ok) return parsed.response;
  const request = await prisma.worklogRequest.findUnique({
    where: { id },
    select: { jiraKey: true, userId: true },
  });
  if (!request) return NextResponse.json({ error: "Không thấy yêu cầu." }, { status: 404 });
  if (request.userId === session.user.id && session.user.role !== "admin") {
    return NextResponse.json({ error: "Không thể tự duyệt yêu cầu của chính mình." }, { status: 403 });
  }
  const projectKey = request.jiraKey.split("-")[0];
  const leader = await prisma.projectMember.findFirst({
    where: { userId: session.user.id, projectKey, role: "leader" },
  });
  const isAdmin = session.user.role === "admin" || session.user.role === "lead";
  if (!leader && !isAdmin) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const result = await reviewWorklogRequest({
    requestId: id,
    reviewerId: session.user.id,
    reviewerEmail: session.user.email ?? null,
    decision: parsed.data.decision,
  });
  return NextResponse.json(result.body, { status: result.status });
}

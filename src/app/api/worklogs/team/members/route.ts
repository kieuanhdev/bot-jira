import { NextResponse } from "next/server";
import { z } from "zod";
import { readJsonBody } from "@/lib/api/json-body";
import { audit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/session";

const BodySchema = z.object({
  projectKey: z.string().trim().min(1).max(32),
  userId: z.string().trim().min(1).max(64),
  action: z.enum(["add", "remove", "restore"]),
});

/**
 * Leaders (and admins) adjust a project's worklog team by hand:
 * - add: pin a person who is not detected automatically;
 * - remove: drop a pinned person, or hide an automatically detected one;
 * - restore: bring a hidden person back to the automatic rules.
 * Leaders themselves are managed in settings, never here.
 */
export async function POST(req: Request) {
  const session = await getSession();
  if (!session?.user?.id) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const parsed = await readJsonBody(req, BodySchema);
  if (!parsed.ok) return parsed.response;
  const { userId, action } = parsed.data;
  const projectKey = parsed.data.projectKey.toUpperCase();

  const isAdmin = session.user.role === "admin" || session.user.role === "lead";
  if (!isAdmin) {
    const leader = await prisma.projectMember.findFirst({
      where: { userId: session.user.id, projectKey, role: "leader" },
      select: { userId: true },
    });
    if (!leader) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const [project, target, current] = await Promise.all([
    prisma.jiraProject.findFirst({ where: { key: projectKey, active: true }, select: { key: true } }),
    prisma.user.findUnique({ where: { id: userId }, select: { id: true } }),
    prisma.projectMember.findUnique({
      where: { projectKey_userId: { projectKey, userId } },
      select: { role: true },
    }),
  ]);
  if (!project) return NextResponse.json({ error: "project_not_found" }, { status: 404 });
  if (!target) return NextResponse.json({ error: "user_not_found" }, { status: 404 });
  if (current?.role === "leader") return NextResponse.json({ error: "is_leader" }, { status: 409 });

  const key = { projectKey_userId: { projectKey, userId } };
  if (action === "add") {
    await prisma.projectMember.upsert({
      where: key,
      create: { projectKey, userId, role: "member", assignedById: session.user.id },
      update: { role: "member", assignedById: session.user.id },
    });
  } else if (action === "remove") {
    // A pinned person is simply unpinned; anyone else is hidden from the automatic team.
    if (current?.role === "member") await prisma.projectMember.delete({ where: key });
    else {
      await prisma.projectMember.upsert({
        where: key,
        create: { projectKey, userId, role: "excluded", assignedById: session.user.id },
        update: { role: "excluded", assignedById: session.user.id },
      });
    }
  } else if (current?.role === "excluded") {
    await prisma.projectMember.delete({ where: key });
  }

  await audit({
    actorId: session.user.id,
    actorEmail: session.user.email ?? null,
    action: `project.worklog_member.${action}`,
    source: "web",
    target: projectKey,
    before: { userId, role: current?.role ?? null },
    after: { userId, action },
  });
  return NextResponse.json({ success: true });
}

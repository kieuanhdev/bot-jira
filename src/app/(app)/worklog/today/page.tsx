import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { TodayWorklogClient } from "./today-client";

export const metadata = { title: "Log cuối ngày" };

export default async function TodayWorklogPage() {
  const session = await getSession();
  if (!session?.user?.id) redirect("/login");
  // Same rule as /api/worklogs/team: admins/leads, or a leader of at least one project.
  const privileged = session.user.role === "admin" || session.user.role === "lead";
  const canViewTeam =
    privileged ||
    (await prisma.projectMember.count({ where: { userId: session.user.id, role: "leader" } })) > 0;
  return <TodayWorklogClient canViewTeam={canViewTeam} />;
}

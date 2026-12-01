import { prisma } from "@/lib/prisma";

export type ViolationAccess = { scope: "all" } | { scope: "projects"; projectKeys: string[] };

type SessionLike = { user?: { id?: string; role?: string } } | null | undefined;

/**
 * Who may see the violation board: admins and leads see every project; a project
 * leader sees only the projects they lead. Everyone else gets `null`.
 */
export async function resolveViolationAccess(session: SessionLike): Promise<ViolationAccess | null> {
  const userId = session?.user?.id;
  if (!userId) return null;
  const role = session?.user?.role;
  if (role === "admin" || role === "lead") return { scope: "all" };
  const led = await prisma.projectMember.findMany({
    where: { userId, role: "leader" },
    select: { projectKey: true },
  });
  if (led.length === 0) return null;
  return { scope: "projects", projectKeys: [...new Set(led.map((item) => item.projectKey.toUpperCase()))] };
}

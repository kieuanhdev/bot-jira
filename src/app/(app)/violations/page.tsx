import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { resolveViolationAccess } from "@/lib/violations/access";
import { ViolationsClient } from "./violations-client";

export const metadata = { title: "Án Phạt Tông Môn - Team Task Web" };

export default async function ViolationsPage() {
  const session = await getSession();
  if (!session?.user?.id) redirect("/login");
  // Admins, leads and project leaders only.
  if (!(await resolveViolationAccess(session))) redirect("/leaderboard");
  return <ViolationsClient />;
}

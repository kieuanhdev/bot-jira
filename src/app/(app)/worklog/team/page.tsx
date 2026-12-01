import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { TeamWorklogClient } from "./team-client";

export const metadata = { title: "Worklog nhóm" };

export default async function TeamWorklogPage() {
  const session = await getSession();
  if (!session?.user?.id) redirect("/login");
  return <TeamWorklogClient />;
}

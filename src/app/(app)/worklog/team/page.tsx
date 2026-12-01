import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { TeamWorklogClient } from "./team-client";

export const metadata = { title: "Worklog nhóm" };

export default async function TeamWorklogPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string; project?: string }>;
}) {
  const session = await getSession();
  if (!session?.user?.id) redirect("/login");
  // Links from the morning digest and escalations carry ?date=&project=.
  const { date, project } = await searchParams;
  return <TeamWorklogClient initialDate={date ?? ""} initialProject={(project ?? "").toUpperCase()} />;
}

import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { ApprovalsClient } from "./approvals-client";

export const metadata = { title: "Duyệt worklog" };

export default async function ApprovalsPage() {
  const session = await getSession();
  if (!session?.user?.id) redirect("/login");
  return <ApprovalsClient />;
}

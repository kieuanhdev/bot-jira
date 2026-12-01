import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { TodayWorklogClient } from "./today-client";

export const metadata = { title: "Log cuối ngày" };

export default async function TodayWorklogPage() {
  const session = await getSession();
  if (!session?.user?.id) redirect("/login");
  return <TodayWorklogClient />;
}

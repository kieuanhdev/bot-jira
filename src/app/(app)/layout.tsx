import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { getSession, isAdmin } from "@/lib/session";
import { resolveViolationAccess } from "@/lib/violations/access";
import { userJiraAuth } from "@/lib/user-creds";
import { getCurrentUserGate } from "@/lib/user-gate";
import { Suspense } from "react";
import { UserActivityTracker } from "@/components/activity-tracker";
import { AppShell } from "./app-shell";
import { SessionHydrator } from "./session-hydrator";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const session = await getSession();
  if (!session?.user?.id) redirect("/login");

  // Shared service credentials are only for background synchronization. Every
  // interactive user must link a verified personal Jira account and finish project onboarding.
  // Bitbucket is optional and configured in Settings.
  const [user, cookieStore] = await Promise.all([
    getCurrentUserGate(session.user.id),
    cookies(),
  ]);

  if (!user) {
    redirect("/login");
  }

  // If the admin is impersonating a user who hasn't completed Jira onboarding, do not redirect
  // so the admin does not get stuck in a redirect loop while inspecting that user's state.
  // Admins may also run the app without any Jira link (email/password login) to
  // administer it; Jira-backed actions then fail with "credentials required".
  const adminWithoutJira = isAdmin(session) && !userJiraAuth(user);
  if (
    !session.impersonator &&
    !adminWithoutJira &&
    (!userJiraAuth(user) || !user.jiraVerifiedAt || !user.onboarded)
  ) {
    redirect("/setup-jira");
  }

  const canViewViolations = (await resolveViolationAccess(session)) !== null;
  const defaultCollapsed = cookieStore.get("sidebar_collapsed")?.value === "true";

  return (
    <SessionHydrator session={session as any}>
      <Suspense fallback={null}>
        <UserActivityTracker />
      </Suspense>
      <AppShell
        isAdmin={isAdmin(session)}
        canViewViolations={canViewViolations}
        defaultCollapsed={defaultCollapsed}
        session={session}
      >
        {children}
      </AppShell>
    </SessionHydrator>
  );
}

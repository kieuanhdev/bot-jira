import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { jiraWith } from "@/lib/jira/client";
import { userJiraAuth } from "@/lib/user-creds";
import { bugReturnComment, missingBugSections } from "@/lib/issues/bug-template";

export async function POST(_req: Request, ctx: { params: Promise<{ key: string }> }) {
  const session = await getSession();
  if (!session?.user?.id) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { key } = await ctx.params;
  const jiraKey = key.trim().toUpperCase();
  const issue = await prisma.issueCache.findUnique({
    where: { jiraKey },
    select: { type: true, description: true, priority: true },
  });
  const missing = missingBugSections({
    type: issue?.type,
    description: issue?.description,
    priority: issue?.priority,
  });
  if (missing.length === 0) return NextResponse.json({ error: "Bug đã đủ mục." }, { status: 400 });
  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { jiraUserEnc: true, jiraTokenEnc: true, jiraAuth: true },
  });
  const auth = userJiraAuth(user);
  if (!auth) return NextResponse.json({ error: "Cần token Jira.", code: "JIRA_CREDENTIALS_REQUIRED" }, { status: 428 });
  const client = jiraWith(auth);
  await client.addComment(jiraKey, bugReturnComment(missing));
  const transitions = await client.getTransitions(jiraKey).catch(() => []);
  const back = transitions.find((item) => /reopen|to do|todo|open/i.test(item.name ?? ""));
  if (back) await client.transition(jiraKey, back.id).catch(() => null);
  return NextResponse.json({ commented: true, transitioned: Boolean(back), missing });
}

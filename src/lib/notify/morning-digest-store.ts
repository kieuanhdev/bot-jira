import { prisma } from "@/lib/prisma";
import { logSwallowed } from "@/lib/logger";
import { workDateKey } from "@/lib/date/working-calendar";
import { notifyUser } from "./index";
import { buildMorningDigest, type DigestItemInput, type DigestKind, type DigestSection, type DigestSeverity } from "./morning-digest";

/** Queue an alert for the morning digest. Returns false when (userId, eventKey) is already queued. */
export async function queueDigestItem(userId: string, item: DigestItemInput): Promise<boolean> {
  try {
    await prisma.morningDigestItem.create({
      data: {
        userId,
        section: item.section,
        kind: item.kind,
        eventKey: item.eventKey,
        severity: item.severity,
        title: item.title,
        body: item.body ?? "",
        link: item.link ?? null,
      },
    });
    return true;
  } catch (e) {
    if (e instanceof Error && e.message.includes("P2002")) return false;
    throw e;
  }
}

export async function digestItemExists(userId: string, eventKey: string): Promise<boolean> {
  const found = await prisma.morningDigestItem.findFirst({
    where: { userId, eventKey },
    select: { id: true },
  });
  return Boolean(found);
}

/** Send one notification per user from all unsent digest rows. */
export async function flushMorningDigest(
  now: Date = new Date()
): Promise<{ users: number; items: number; failed: number }> {
  const rows = await prisma.morningDigestItem.findMany({
    where: { sentAt: null },
    orderBy: { createdAt: "asc" },
  });
  const byUser = new Map<string, typeof rows>();
  for (const row of rows) byUser.set(row.userId, [...(byUser.get(row.userId) ?? []), row]);

  let users = 0;
  let items = 0;
  let failed = 0;
  for (const [userId, userRows] of byUser) {
    try {
      const digest = buildMorningDigest(
        userRows.map((r) => ({
          section: r.section as DigestSection,
          kind: r.kind as DigestKind,
          eventKey: r.eventKey,
          severity: r.severity as DigestSeverity,
          title: r.title,
          body: r.body,
          link: r.link ?? undefined,
        })),
        now
      );
      const latest = Math.max(...userRows.map((r) => r.createdAt.getTime()));
      await notifyUser(userId, {
        type: "stale",
        severity: digest.severity,
        title: digest.title,
        body: digest.body,
        link: digest.link,
        eventKey: `morning:${workDateKey(now)}:${latest}`,
      });
      await prisma.morningDigestItem.updateMany({
        where: { id: { in: userRows.map((r) => r.id) } },
        data: { sentAt: now },
      });
      users += 1;
      items += userRows.length;
    } catch (error) {
      failed += 1;
      logSwallowed("morning-digest.flush", error, { userId });
    }
  }
  return { users, items, failed };
}

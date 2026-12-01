import { prisma } from "@/lib/prisma";
import type { WorkerLog } from "../guard";

/** How long each kind of data is kept. AuditLog and the in-app Notification inbox are never pruned. */
export const RETENTION_DAYS = {
  /** Processed webhook payloads. */
  integrationEvents: 30,
  /** Finished notification deliveries (sent, failed or skipped); pending ones stay. */
  notificationOutbox: 30,
  /** Page-view and action log behind the admin activity page. */
  userActivity: 90,
  /** Daily stale-issue snapshots; the newest one per issue is written every day, so it is never old. */
  staleSnapshots: 60,
} as const;

const DAY_MS = 24 * 60 * 60 * 1000;
/** Rows removed per statement, so one run never holds a long lock or floods the WAL. */
const BATCH_SIZE = 5000;
/** Upper bound per table and run (batches); the next daily run continues. */
const MAX_BATCHES = 200;

export function retentionCutoff(now: Date, days: number): Date {
  return new Date(now.getTime() - days * DAY_MS);
}

/** Deletes in batches of ids until nothing is left or the batch cap is hit. */
async function deleteInBatches(
  findIds: (take: number) => Promise<{ id: string }[]>,
  deleteIds: (ids: string[]) => Promise<{ count: number }>
): Promise<number> {
  let deleted = 0;
  for (let batch = 0; batch < MAX_BATCHES; batch++) {
    const rows = await findIds(BATCH_SIZE);
    if (rows.length === 0) break;
    deleted += (await deleteIds(rows.map((r) => r.id))).count;
    if (rows.length < BATCH_SIZE) break;
  }
  return deleted;
}

export async function runPruneRetention(now = new Date()): Promise<WorkerLog> {
  const events = retentionCutoff(now, RETENTION_DAYS.integrationEvents);
  const outbox = retentionCutoff(now, RETENTION_DAYS.notificationOutbox);
  const activity = retentionCutoff(now, RETENTION_DAYS.userActivity);
  const stale = retentionCutoff(now, RETENTION_DAYS.staleSnapshots);

  const integrationEvents = await deleteInBatches(
    (take) =>
      prisma.integrationEvent.findMany({
        where: { receivedAt: { lt: events }, processedAt: { not: null } },
        select: { id: true },
        take,
      }),
    (ids) => prisma.integrationEvent.deleteMany({ where: { id: { in: ids } } })
  );

  const notificationOutbox = await deleteInBatches(
    (take) =>
      prisma.notificationOutbox.findMany({
        where: { createdAt: { lt: outbox }, state: { in: ["sent", "failed", "skipped"] } },
        select: { id: true },
        take,
      }),
    (ids) => prisma.notificationOutbox.deleteMany({ where: { id: { in: ids } } })
  );

  const userActivity = await deleteInBatches(
    (take) =>
      prisma.userActivity.findMany({ where: { createdAt: { lt: activity } }, select: { id: true }, take }),
    (ids) => prisma.userActivity.deleteMany({ where: { id: { in: ids } } })
  );

  const staleSnapshots = await deleteInBatches(
    (take) =>
      prisma.staleSnapshot.findMany({ where: { detectedAt: { lt: stale } }, select: { id: true }, take }),
    (ids) => prisma.staleSnapshot.deleteMany({ where: { id: { in: ids } } })
  );

  return { ok: true, stats: { integrationEvents, notificationOutbox, userActivity, staleSnapshots } };
}

import { prisma } from "@/lib/prisma";
import { shouldNotifyCi } from "./ci-notify-policy";

type CiStatus = "pending" | "success" | "failed" | "cancelled";

type CiWebhookPayload = {
  runId?: string | number;
  run_id?: string | number;
  status?: string;
  testStatus?: string;
  branch?: string;
  commit?: string;
  repo?: string;
  url?: string;
  provider?: string;
  startedAt?: string;
  completedAt?: string;
};

export function normalizeCiStatus(status?: string): CiStatus {
  const normalized = (status ?? "").toLowerCase();
  if (/success|passed|pass|succeeded|ok/.test(normalized)) return "success";
  if (/fail|error|failed/.test(normalized)) return "failed";
  if (/cancel|aborted|stopped/.test(normalized)) return "cancelled";
  return "pending";
}

export async function handleCiWebhook(
  payload: unknown
): Promise<Record<string, unknown>> {
  const webhook = payload as CiWebhookPayload;
  const repo = webhook.repo ?? "default";
  const branch = webhook.branch ?? "";
  const commit = webhook.commit ?? "";
  const runId = String(webhook.runId ?? webhook.run_id ?? "");
  if (!runId || !commit) {
    return { skipped: true, reason: "no runId or commit" };
  }

  const externalId = `${webhook.status ?? "event"}:${repo}:${commit}:${runId}`;
  const status = normalizeCiStatus(webhook.status);
  const provider = webhook.provider ?? "ci";
  const previous = await prisma.ciBuildStatus.findFirst({
    where: { provider, repo, branch, NOT: { externalId }, status: { not: "pending" } },
    orderBy: { receivedAt: "desc" },
    select: { status: true },
  });
  await prisma.ciBuildStatus.upsert({
    where: {
      provider_externalId: { provider: webhook.provider ?? "ci", externalId },
    },
    create: {
      provider: webhook.provider ?? "ci",
      externalId,
      repo,
      branch,
      commitSha: commit,
      status,
      testStatus: webhook.testStatus ?? null,
      url: webhook.url ?? null,
      startedAt: webhook.startedAt ? new Date(webhook.startedAt) : null,
      completedAt: webhook.completedAt ? new Date(webhook.completedAt) : null,
    },
    update: {
      status,
      testStatus: webhook.testStatus ?? null,
      url: webhook.url ?? null,
      completedAt: webhook.completedAt ? new Date(webhook.completedAt) : new Date(),
    },
  });

  let notified = false;
  const outcome = shouldNotifyCi(status, previous?.status ?? null);
  if (outcome) {
    const { notifyAll } = await import("@/lib/notify");
    const where = `${repo}${branch ? ` / ${branch}` : ""}`;
    const title =
      outcome === "recovered"
        ? `CI ${where} đã xanh trở lại`
        : `CI ${where} ${outcome === "failed" ? "thất bại" : "đã bị hủy"}`;
    await notifyAll({
      type: "ci",
      title,
      body: `Commit ${commit.slice(0, 12)} · run ${runId}`,
      link: webhook.url ?? "/release",
      severity: outcome === "recovered" ? "success" : outcome === "failed" ? "danger" : "warning",
      eventKey: `ci:${externalId}`,
    });
    notified = true;
  }
  return { upserted: externalId, status, notified };
}

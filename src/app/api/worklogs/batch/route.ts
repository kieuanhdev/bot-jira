import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/session";
import { readJsonBody } from "@/lib/api/json-body";
import { handleCreateWorklogRequest } from "@/lib/worklogs/route-service";

const LineSchema = z.object({
  jiraKey: z.string().min(1),
  timeSpent: z.string().min(1),
  comment: z.string().optional(),
  startedAt: z.string().min(1),
  idempotencyKey: z.string().min(1),
  adjustEstimate: z.enum(["auto", "leave", "new", "manual"]).optional(),
  newEstimate: z.string().optional(),
  reduceBy: z.string().optional(),
  estimateReason: z.string().optional(),
  overtime: z.boolean().optional(),
  overtimeReason: z.string().optional(),
  requestApproval: z.boolean().optional(),
  approvalReason: z.string().optional(),
});

export async function POST(req: Request) {
  const session = await getSession();
  if (!session?.user?.id) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const parsed = await readJsonBody(req, z.object({ lines: z.array(LineSchema).min(1).max(30) }));
  if (!parsed.ok) return parsed.response;

  const results = [];
  for (const line of parsed.data.lines) {
    const response = await handleCreateWorklogRequest(
      new Request("http://local/api/worklogs/batch", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(line),
      }),
      { params: Promise.resolve({ key: line.jiraKey }) }
    );
    const body = await response.json();
    results.push({ jiraKey: line.jiraKey, status: response.status, body });
  }
  // Always 200: the client reads each line's own status/body. A 422 here would hide every per-line reason.
  const failed = results.filter((item) => item.status >= 400);
  return NextResponse.json({ results, failed: failed.length }, { status: 200 });
}

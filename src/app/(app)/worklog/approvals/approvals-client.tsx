"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ClipboardCheck } from "lucide-react";
import { api } from "@/lib/api-client";
import { formatClock } from "@/lib/worklogs/policy";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

type Item = {
  id: string;
  kind: string;
  jiraKey: string;
  timeSpentSeconds: number;
  comment: string;
  reason: string;
  requester: string;
};

export function ApprovalsClient() {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["worklogs", "requests"],
    queryFn: () => api<{ items: Item[] }>("/api/worklogs/requests"),
  });
  const review = useMutation({
    mutationFn: (input: { id: string; decision: "approved" | "rejected" }) =>
      api(`/api/worklogs/requests/${input.id}`, { method: "POST", body: { decision: input.decision } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["worklogs", "requests"] }),
  });

  return (
    <PageContainer>
      <div className="space-y-6 pb-12">
        <PageHeader icon={ClipboardCheck} title="Duyệt OT và log bù" description="Khi duyệt, worklog được ghi bằng token Jira của người xin." />
        {query.isLoading ? <Skeleton className="h-32 w-full" /> : null}
        {!query.isLoading && (query.data?.items.length ?? 0) === 0 ? (
          <div className="flex items-center gap-3 rounded-lg border border-border p-4 text-sm text-muted-foreground">
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-muted">
              <ClipboardCheck className="h-5 w-5" aria-hidden="true" />
            </span>
            Không có yêu cầu chờ duyệt.
          </div>
        ) : null}
        <div className="space-y-3">
          {query.data?.items.map((item) => (
            <article key={item.id} className="rounded-lg border border-border bg-card p-4 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold">{item.requester} · <span className="font-mono">{item.jiraKey}</span> · {formatClock(item.timeSpentSeconds)}</p>
                <span className="text-xs text-muted-foreground">{item.kind === "late_log" ? "Log bù" : "OT"}</span>
              </div>
              <p className="mt-2">{item.comment}</p>
              <p className="text-muted-foreground">Lý do: {item.reason}</p>
              <div className="mt-3 flex gap-2">
                <Button type="button" size="sm" disabled={review.isPending} onClick={() => review.mutate({ id: item.id, decision: "approved" })}>Duyệt</Button>
                <Button type="button" size="sm" variant="outline" disabled={review.isPending} onClick={() => review.mutate({ id: item.id, decision: "rejected" })}>Từ chối</Button>
              </div>
            </article>
          ))}
        </div>
      </div>
    </PageContainer>
  );
}

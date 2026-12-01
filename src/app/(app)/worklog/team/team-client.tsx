"use client";

import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Users } from "lucide-react";
import { api } from "@/lib/api-client";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

type Cell = { workDate: string; label: string; status: "ok" | "under" | "missing" | "over"; entries: Array<{ jiraKey: string; comment: string }> };
type Row = { userId: string; name: string; cells: Cell[] };

const cellTone = {
  ok: "bg-success/10 text-success",
  under: "bg-warning/15 text-warning",
  missing: "bg-danger/10 text-danger",
  over: "bg-danger/10 text-danger",
};

export function TeamWorklogClient() {
  const [projectKey, setProjectKey] = useState("");
  const [sprintName, setSprintName] = useState("");
  const [open, setOpen] = useState<Cell | null>(null);
  const query = useQuery({
    queryKey: ["worklogs", "team", projectKey],
    queryFn: () => api<{ dates: string[]; projectKey: string; rows: Row[] }>(`/api/worklogs/team${projectKey ? `?project=${projectKey}` : ""}`),
  });
  const createSprint = useMutation({
    mutationFn: () => api("/api/worklogs/sprint-issues", { method: "POST", body: { projectKey: projectKey || query.data?.projectKey, sprintName } }),
  });

  return (
    <PageContainer>
      <div className="space-y-6 pb-12">
        <PageHeader icon={Users} title="Worklog nhóm" description="Chỉ Lead và Admin. Bấm vào ô để xem từng worklog." />
        <div className="flex flex-wrap gap-2">
          <Input value={projectKey} onChange={(event) => setProjectKey(event.target.value.toUpperCase())} placeholder="Mã dự án" className="w-32" />
          <Input value={sprintName} onChange={(event) => setSprintName(event.target.value)} placeholder="Tên sprint" className="w-48" />
          <Button type="button" variant="outline" disabled={!sprintName || createSprint.isPending} onClick={() => createSprint.mutate()}>
            Tạo issue chung Sprint
          </Button>
        </div>
        {query.isLoading ? <Skeleton className="h-48 w-full" /> : null}
        {query.isError ? <p className="text-sm text-muted-foreground">Bạn không có quyền xem worklog nhóm.</p> : null}
        {query.data ? (
          <div className="overflow-auto rounded-lg border border-border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left">
                <tr>
                  <th className="px-3 py-2 font-medium">Thành viên</th>
                  {query.data.dates.map((date) => <th key={date} className="px-3 py-2 font-medium">{date.slice(5)}</th>)}
                </tr>
              </thead>
              <tbody>
                {query.data.rows.map((row) => (
                  <tr key={`${row.userId}-${row.name}`} className="border-t border-border">
                    <td className="px-3 py-2">{row.name}</td>
                    {row.cells.map((cell) => (
                      <td key={cell.workDate} className="px-2 py-2">
                        <button type="button" className={cn("cursor-pointer rounded-md px-2 py-1 text-xs font-semibold", cellTone[cell.status])} onClick={() => setOpen(cell)}>
                          {cell.label}
                        </button>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        {open ? (
          <div className="rounded-lg border border-border bg-card p-4 text-sm">
            <p className="mb-2 font-semibold">{open.workDate}</p>
            {open.entries.length === 0 ? <p className="text-muted-foreground">Không có worklog.</p> : open.entries.map((entry) => (
              <p key={`${entry.jiraKey}-${entry.comment}`} className="py-1"><span className="font-mono">{entry.jiraKey}</span> — {entry.comment}</p>
            ))}
          </div>
        ) : null}
      </div>
    </PageContainer>
  );
}

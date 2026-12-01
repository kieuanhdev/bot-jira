"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, CircleAlert, CircleSlash, Palmtree, Undo2, UserPlus, Users, X } from "lucide-react";
import { api, getErrorMessage } from "@/lib/api-client";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

type CellStatus = "ok" | "under" | "missing" | "over" | "leave";
type Entry = { jiraKey: string; comment: string; timeSpentSeconds: number };
type Cell = { workDate: string; label: string; status: CellStatus; entries: Entry[] };
type Row = {
  userId: string;
  name: string;
  role: "leader" | "member";
  source: "leader" | "manual" | "auto";
  cells: Cell[];
  totalLabel: string;
};
type TeamResponse = {
  projects: Array<{ key: string; name: string }>;
  projectKey: string;
  dates: string[];
  rows: Row[];
  summary: { workDate: string; ok: number; under: number; missing: number; leave: number } | null;
  excluded: Array<{ userId: string; name: string }>;
  candidates: Array<{ userId: string; name: string }>;
};

const WEEKDAYS = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];

/** `2026-11-30` -> `{ weekday: "T2", day: "30/11" }` */
function dayParts(key: string): { weekday: string; day: string } {
  const [y, m, d] = key.split("-").map(Number);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return { weekday: WEEKDAYS[weekday], day: `${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}` };
}

function formatHours(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.round((seconds % 3600) / 60);
  return minutes ? `${hours}h${String(minutes).padStart(2, "0")}` : `${hours}h`;
}

const cellTone: Record<CellStatus, string> = {
  ok: "bg-success/10 text-success",
  under: "bg-warning/15 text-warning",
  missing: "bg-destructive/10 text-destructive",
  over: "bg-info/10 text-info",
  leave: "bg-muted text-muted-foreground",
};

const LEGEND: Array<{ status: CellStatus; label: string }> = [
  { status: "ok", label: "Đủ 7–8h" },
  { status: "under", label: "Dưới 7h" },
  { status: "missing", label: "Chưa log" },
  { status: "over", label: "Trên 8h (OT)" },
  { status: "leave", label: "Nghỉ phép" },
];

export function TeamWorklogClient({
  initialDate = "",
  initialProject = "",
}: {
  initialDate?: string;
  initialProject?: string;
}) {
  const [projectKey, setProjectKey] = useState(initialProject);
  const [sprintName, setSprintName] = useState("");
  const [open, setOpen] = useState<{ name: string; cell: Cell } | null>(null);
  const [candidateId, setCandidateId] = useState("");
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: ["worklogs", "team", projectKey, initialDate],
    queryFn: () => {
      const params = new URLSearchParams();
      if (projectKey) params.set("project", projectKey);
      if (initialDate) params.set("date", initialDate);
      const qs = params.toString();
      return api<TeamResponse>(`/api/worklogs/team${qs ? `?${qs}` : ""}`);
    },
  });
  const data = query.data;
  const activeProject = data?.projectKey ?? projectKey;

  const createSprint = useMutation({
    mutationFn: () =>
      api("/api/worklogs/sprint-issues", { method: "POST", body: { projectKey: activeProject, sprintName } }),
  });

  const changeMember = useMutation({
    mutationFn: (input: { userId: string; action: "add" | "remove" | "restore" }) =>
      api("/api/worklogs/team/members", { method: "POST", body: { projectKey: activeProject, ...input } }),
    onSuccess: () => {
      setCandidateId("");
      setOpen(null);
      return queryClient.invalidateQueries({ queryKey: ["worklogs", "team"] });
    },
  });

  return (
    <PageContainer>
      <div className="space-y-5 pb-12">
        <PageHeader
          icon={Users}
          title="Worklog nhóm"
          description="Giờ log của từng thành viên trong 5 ngày làm việc gần nhất. Bấm vào ô để xem chi tiết."
        />

        <div className="flex flex-wrap items-center gap-3">
          <Select
            value={activeProject || undefined}
            onValueChange={(value) => {
              setProjectKey(value);
              setOpen(null);
            }}
            disabled={!data || data.projects.length === 0}
          >
            <SelectTrigger className="w-64 cursor-pointer" aria-label="Chọn dự án">
              <SelectValue placeholder="Chọn dự án" />
            </SelectTrigger>
            <SelectContent>
              {data?.projects.map((project) => (
                <SelectItem key={project.key} value={project.key}>
                  {project.key} · {project.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {data ? (
            <span className="text-sm text-muted-foreground">{data.rows.length} thành viên</span>
          ) : null}
        </div>

        {data && activeProject ? (
          <div className="space-y-2 rounded-lg border border-border p-3">
            <div className="flex flex-wrap items-center gap-2">
              <Select value={candidateId || undefined} onValueChange={setCandidateId}>
                <SelectTrigger className="w-64 cursor-pointer" aria-label="Chọn người để thêm vào nhóm">
                  <SelectValue placeholder="Thêm thành viên…" />
                </SelectTrigger>
                <SelectContent>
                  {data.candidates.map((user) => (
                    <SelectItem key={user.userId} value={user.userId}>
                      {user.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                type="button"
                variant="outline"
                className="cursor-pointer"
                disabled={!candidateId || changeMember.isPending}
                onClick={() => changeMember.mutate({ userId: candidateId, action: "add" })}
              >
                <UserPlus className="mr-1.5 h-4 w-4" aria-hidden="true" />
                Thêm
              </Button>
            </div>
            {data.excluded.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span>Đã ẩn:</span>
                {data.excluded.map((user) => (
                  <button
                    key={user.userId}
                    type="button"
                    className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-muted px-2 py-0.5 transition-colors duration-150 hover:bg-muted/70"
                    title="Khôi phục vào nhóm"
                    disabled={changeMember.isPending}
                    onClick={() => changeMember.mutate({ userId: user.userId, action: "restore" })}
                  >
                    {user.name}
                    <Undo2 className="h-3 w-3" aria-hidden="true" />
                  </button>
                ))}
              </div>
            ) : null}
            {changeMember.isError ? (
              <p className="text-xs text-destructive">{getErrorMessage(changeMember.error)}</p>
            ) : null}
          </div>
        ) : null}

        {query.isLoading ? (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {Array.from({ length: 4 }, (_, index) => <Skeleton key={index} className="h-16" />)}
            </div>
            <Skeleton className="h-64 w-full" />
          </div>
        ) : null}

        {query.isError ? (
          <p className="text-sm text-muted-foreground">
            {getErrorMessage(query.error).includes("forbidden")
              ? "Chỉ Lead của dự án và Admin xem được trang này."
              : `Không tải được dữ liệu: ${getErrorMessage(query.error)}`}
          </p>
        ) : null}

        {data?.summary ? <SummaryRow summary={data.summary} /> : null}

        {data && data.rows.length === 0 && !query.isLoading ? (
          <div className="flex flex-col items-center gap-2 rounded-lg border border-border py-10 text-center">
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-muted">
              <Users className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
            </span>
            <p className="font-medium">Chưa thấy thành viên nào</p>
            <p className="text-sm text-muted-foreground">
              Nhóm gồm Lead, người đã log work hoặc đang được giao issue trong 30 ngày qua, và người bạn thêm thủ công.
            </p>
          </div>
        ) : null}

        {data && data.rows.length > 0 ? (
          <div className="space-y-2">
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full min-w-[640px] text-sm">
                <thead className="bg-muted/50 text-left">
                  <tr>
                    <th className="sticky left-0 bg-muted/50 px-3 py-2 font-medium">Thành viên</th>
                    {data.dates.map((date) => {
                      const parts = dayParts(date);
                      return (
                        <th key={date} className="px-2 py-2 text-center font-medium">
                          <div className="text-xs text-muted-foreground">{parts.weekday}</div>
                          <div>{parts.day}</div>
                        </th>
                      );
                    })}
                    <th className="px-3 py-2 text-right font-medium">Tổng</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((row) => (
                    <tr key={row.userId} className="border-t border-border">
                      <td className="sticky left-0 bg-card px-3 py-2">
                        <div className="flex items-center gap-2">
                          <span className="font-medium">{row.name}</span>
                          {row.role === "leader" ? <Badge variant="primary-soft">Lead</Badge> : null}
                          {row.source === "manual" ? <Badge variant="secondary">Thêm tay</Badge> : null}
                          {row.role !== "leader" ? (
                            <button
                              type="button"
                              className="ml-auto cursor-pointer rounded p-1 text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground"
                              aria-label={`Bỏ ${row.name} khỏi nhóm`}
                              title="Bỏ khỏi nhóm"
                              disabled={changeMember.isPending}
                              onClick={() => changeMember.mutate({ userId: row.userId, action: "remove" })}
                            >
                              <X className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          ) : null}
                        </div>
                      </td>
                      {row.cells.map((cell) => (
                        <td key={cell.workDate} className="px-2 py-2 text-center">
                          <button
                            type="button"
                            aria-label={`${row.name} ngày ${dayParts(cell.workDate).day}: ${cell.label}`}
                            className={cn(
                              "w-16 cursor-pointer rounded-md px-2 py-1 text-xs font-semibold transition-colors duration-150 hover:ring-2 hover:ring-ring/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                              cellTone[cell.status],
                              open?.cell.workDate === cell.workDate && open?.name === row.name && "ring-2 ring-ring"
                            )}
                            onClick={() => setOpen({ name: row.name, cell })}
                          >
                            {cell.label}
                          </button>
                        </td>
                      ))}
                      <td className="px-3 py-2 text-right font-medium tabular-nums">{row.totalLabel}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
              {LEGEND.map((item) => (
                <span key={item.status} className="flex items-center gap-1.5">
                  <span className={cn("h-3 w-3 rounded-sm", cellTone[item.status])} aria-hidden="true" />
                  {item.label}
                </span>
              ))}
            </div>
          </div>
        ) : null}

        {open ? (
          <div className="rounded-lg border border-border bg-card p-4 text-sm">
            <p className="mb-2 font-semibold">
              {open.name} · {dayParts(open.cell.workDate).weekday} {dayParts(open.cell.workDate).day} · {open.cell.label}
            </p>
            {open.cell.entries.length === 0 ? (
              <p className="text-muted-foreground">Không có worklog.</p>
            ) : (
              <ul className="divide-y divide-border">
                {open.cell.entries.map((entry, index) => (
                  <li key={`${entry.jiraKey}-${index}`} className="flex gap-3 py-1.5">
                    <span className="w-14 shrink-0 tabular-nums text-muted-foreground">{formatHours(entry.timeSpentSeconds)}</span>
                    <span className="shrink-0 font-mono">{entry.jiraKey}</span>
                    <span className="text-muted-foreground">{entry.comment || "(không có mô tả)"}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}

        {data && activeProject ? (
          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
            <Input
              value={sprintName}
              onChange={(event) => setSprintName(event.target.value)}
              placeholder="Tên sprint"
              className="w-48"
            />
            <Button
              type="button"
              variant="outline"
              className="cursor-pointer"
              disabled={!sprintName || createSprint.isPending}
              onClick={() => createSprint.mutate()}
            >
              Tạo issue chung cho sprint ({activeProject})
            </Button>
          </div>
        ) : null}
      </div>
    </PageContainer>
  );
}

function SummaryRow({ summary }: { summary: NonNullable<TeamResponse["summary"]> }) {
  const parts = dayParts(summary.workDate);
  const items = [
    { label: "Đủ giờ", value: summary.ok, icon: CheckCircle2, tone: "text-success" },
    { label: "Dưới 7h", value: summary.under, icon: CircleAlert, tone: "text-warning" },
    { label: "Chưa log", value: summary.missing, icon: CircleSlash, tone: "text-destructive" },
    { label: "Nghỉ phép", value: summary.leave, icon: Palmtree, tone: "text-muted-foreground" },
  ];
  return (
    <div className="space-y-1.5">
      <p className="text-xs text-muted-foreground">
        Ngày {parts.weekday} {parts.day}
      </p>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {items.map((item) => (
          <div key={item.label} className="flex items-center gap-3 rounded-lg border border-border bg-card p-3">
            <item.icon className={cn("h-5 w-5 shrink-0", item.tone)} aria-hidden="true" />
            <div>
              <div className="text-lg font-semibold tabular-nums">{item.value}</div>
              <div className="text-xs text-muted-foreground">{item.label}</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

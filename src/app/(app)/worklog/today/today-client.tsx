"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Clock } from "lucide-react";
import { api } from "@/lib/api-client";
import { safeRandomUUID } from "@/lib/utils";
import { formatClock } from "@/lib/worklogs/policy";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { FeedbackBanner } from "@/components/shared/feedback-banner";

type Suggestion = { jiraKey: string; summary: string; hint: string };
type TodayPayload = {
  loggedSeconds: number;
  targetSeconds: number;
  logDates?: { today: string; previous: string };
};
type Line = {
  jiraKey: string;
  timeSpent: string;
  comment: string;
  idempotencyKey: string;
  overtime: boolean;
  overtimeReason: string;
  adjustEstimate: "auto" | "leave";
};

const QUICK = [
  { label: "0.5h", value: "30m" },
  { label: "1h", value: "1h" },
  { label: "2h", value: "2h" },
  { label: "4h", value: "4h" },
];

function startedFor(workDate: string): string {
  return new Date(`${workDate}T09:00:00+07:00`).toISOString();
}

export function TodayWorklogClient() {
  const queryClient = useQueryClient();
  const [day, setDay] = useState<"today" | "yesterday">("today");
  const [lines, setLines] = useState<Line[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [leaveHalf, setLeaveHalf] = useState(true);

  const suggestions = useQuery({
    queryKey: ["worklogs", "suggestions"],
    queryFn: () => api<{ items: Suggestion[] }>("/api/worklogs/suggestions"),
  });
  const today = useQuery({
    queryKey: ["worklogs", "today"],
    queryFn: () => api<TodayPayload>("/api/me/worklogs/today"),
  });

  const seeded = useMemo(() => {
    if (lines.length > 0 || !suggestions.data) return lines;
    return suggestions.data.items.map((item) => ({
      jiraKey: item.jiraKey,
      timeSpent: "",
      comment: item.hint === "Có commit/PR hôm nay" ? item.summary : "",
      idempotencyKey: safeRandomUUID(),
      overtime: false,
      overtimeReason: "",
      adjustEstimate: item.hint.includes("sprint") ? "leave" as const : "auto" as const,
    }));
  }, [lines, suggestions.data]);

  const visible = lines.length > 0 ? lines : seeded;

  function update(index: number, patch: Partial<Line>) {
    const next = [...visible];
    next[index] = { ...next[index], ...patch };
    setLines(next);
  }

  const submit = useMutation({
    mutationFn: () =>
      api<{ results: Array<{ jiraKey: string; status: number; body: { error?: string } }>; failed: number }>(
        "/api/worklogs/batch",
        {
          method: "POST",
          body: {
            lines: visible
              .filter((line) => line.timeSpent.trim())
              .map((line) => ({
                ...line,
                startedAt: startedFor(
                  day === "today"
                    ? today.data?.logDates?.today ?? new Date().toISOString().slice(0, 10)
                    : today.data?.logDates?.previous ?? new Date().toISOString().slice(0, 10)
                ),
              })),
          },
        }
      ),
    onSuccess: async (result) => {
      const failed = result.results.filter((item) => item.status >= 400);
      setLines(visible.filter((line) => failed.some((item) => item.jiraKey === line.jiraKey)));
      setMessage(failed.length === 0 ? "Đã ghi worklog." : `${failed.length} dòng chưa ghi được. Sửa rồi gửi lại.`);
      await queryClient.invalidateQueries({ queryKey: ["worklogs"] });
    },
  });

  return (
    <PageContainer>
      <div className="space-y-6 pb-12">
        <PageHeader
          icon={Clock}
          title="Log cuối ngày"
          description="Gợi ý task hôm nay. Mỗi dòng một worklog, mô tả bắt buộc, chỉ hôm nay hoặc hôm qua."
        />
        <div className="flex gap-2">
          <Button type="button" variant={day === "today" ? "default" : "outline"} onClick={() => setDay("today")}>
            Hôm nay {today.data?.logDates?.today ? `(${today.data.logDates.today})` : ""}
          </Button>
          <Button type="button" variant={day === "yesterday" ? "default" : "outline"} onClick={() => setDay("yesterday")}>
            Ngày làm việc trước {today.data?.logDates?.previous ? `(${today.data.logDates.previous})` : ""}
          </Button>
        </div>
        <form
          className="flex flex-wrap items-center gap-2 text-sm"
          onSubmit={async (event) => {
            event.preventDefault();
            const date = day === "today" ? today.data?.logDates?.today : today.data?.logDates?.previous;
            if (!date) return;
            await api("/api/worklogs/leave", { method: "POST", body: { date, half: leaveHalf } });
            setMessage(leaveHalf ? `Đã khai nghỉ nửa ngày ${date}. Mục tiêu còn 4h.` : `Đã khai nghỉ cả ngày ${date}.`);
            await queryClient.invalidateQueries({ queryKey: ["worklogs"] });
          }}
        >
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={leaveHalf} onChange={(event) => setLeaveHalf(event.target.checked)} />
            Nghỉ nửa ngày
          </label>
          <Button type="submit" variant="outline" size="sm">Khai nghỉ phép</Button>
        </form>
        {suggestions.isLoading ? <Skeleton className="h-40 w-full" /> : null}
        {!suggestions.isLoading && visible.length === 0 ? (
          <div className="flex items-center gap-3 rounded-lg border border-border bg-card p-4 text-sm text-muted-foreground">
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-muted">
              <Clock className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <p className="font-medium text-foreground">Chưa có task gợi ý</p>
              <p>Thêm một dòng thủ công bên dưới.</p>
            </div>
          </div>
        ) : null}
        <div className="space-y-3">
          {visible.map((line, index) => (
            <div key={line.idempotencyKey} className="grid gap-2 rounded-lg border border-border bg-card p-3 md:grid-cols-[140px_1fr]">
              <Input value={line.jiraKey} onChange={(event) => update(index, { jiraKey: event.target.value.toUpperCase() })} className="font-mono" aria-label="Issue" />
              <div className="space-y-2">
                <div className="flex flex-wrap gap-1">
                  {QUICK.map((option) => (
                    <Button key={option.value} type="button" size="sm" variant="outline" onClick={() => update(index, { timeSpent: option.value })}>
                      {option.label}
                    </Button>
                  ))}
                  <Input value={line.timeSpent} onChange={(event) => update(index, { timeSpent: event.target.value })} placeholder="1h 30m" className="w-28 font-mono" aria-label="Giờ" />
                </div>
                <Textarea value={line.comment} onChange={(event) => update(index, { comment: event.target.value })} placeholder="Mô tả việc đã làm (bắt buộc)" rows={2} />
                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  <input type="checkbox" checked={line.overtime} onChange={(event) => update(index, { overtime: event.target.checked })} />
                  OT
                  {line.overtime ? (
                    <Input value={line.overtimeReason} onChange={(event) => update(index, { overtimeReason: event.target.value })} placeholder="Lý do OT" className="h-8" />
                  ) : null}
                </label>
              </div>
            </div>
          ))}
        </div>
        <Button type="button" variant="outline" onClick={() => setLines([...visible, { jiraKey: "", timeSpent: "", comment: "", idempotencyKey: safeRandomUUID(), overtime: false, overtimeReason: "", adjustEstimate: "auto" }])}>
          Thêm dòng
        </Button>
        {message ? <FeedbackBanner tone="info">{message}</FeedbackBanner> : null}
        {submit.isError ? <FeedbackBanner tone="destructive">Không gửi được. Kiểm tra lại từng dòng.</FeedbackBanner> : null}
        <div className="flex items-center justify-between rounded-lg border border-border bg-muted/40 px-4 py-3 text-sm">
          <span>
            Đã log hôm nay {formatClock(today.data?.loggedSeconds ?? 0)} / {formatClock(today.data?.targetSeconds ?? 8 * 3600)}
          </span>
          <Button type="button" disabled={submit.isPending || visible.every((line) => !line.timeSpent.trim())} onClick={() => submit.mutate()}>
            {submit.isPending ? "Đang ghi..." : "Ghi worklog"}
          </Button>
        </div>
      </div>
    </PageContainer>
  );
}

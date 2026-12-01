"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Clock } from "lucide-react";
import { api } from "@/lib/api-client";
import { formatClock } from "@/lib/worklogs/policy";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

type TodayResponse = {
  loggedSeconds: number;
  targetSeconds: number;
  status: "under" | "ok" | "over";
  entries: Array<{ id: string; jiraKey: string; seconds: number; comment: string }>;
  yesterday: { workDate: string; loggedSeconds: number; shortfallSeconds: number } | null;
};

const tone = {
  under: "border-warning/40 bg-warning/10 text-warning",
  ok: "border-success/40 bg-success/10 text-success",
  over: "border-danger/40 bg-danger/10 text-danger",
};

export function TodayLogPill({ compact = false }: { compact?: boolean }) {
  const query = useQuery({
    queryKey: ["worklogs", "today"],
    queryFn: () => api<TodayResponse>("/api/me/worklogs/today"),
    refetchInterval: 60_000,
  });

  if (query.isLoading) return <Skeleton className={compact ? "h-8 w-8" : "h-8 w-24"} />;
  if (!query.data) return null;
  const data = query.data;
  const label = `${formatClock(data.loggedSeconds)} / ${formatClock(data.targetSeconds)}`;
  const width = Math.min(100, Math.round((data.loggedSeconds / data.targetSeconds) * 100));

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            "inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold transition-colors duration-150",
            tone[data.status]
          )}
          aria-label={`Hôm nay đã log ${label}`}
        >
          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
          {compact ? null : label}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80">
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-sm font-semibold">Hôm nay đã log</p>
            <span className={cn("text-xs font-semibold", tone[data.status])}>{label}</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
            <div className="h-full bg-primary" style={{ width: `${width}%` }} />
          </div>
          {data.entries.length === 0 ? (
            <div className="flex items-center gap-2 rounded-md bg-muted/60 px-3 py-3 text-sm text-muted-foreground">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-muted">
                <Clock className="h-4 w-4" aria-hidden="true" />
              </span>
              Chưa log hôm nay
            </div>
          ) : (
            <ul className="max-h-48 space-y-2 overflow-auto text-sm">
              {data.entries.map((entry) => (
                <li key={entry.id} className="rounded-md border border-border px-2 py-1.5">
                  <div className="flex justify-between gap-2 font-medium">
                    <span className="font-mono text-xs">{entry.jiraKey}</span>
                    <span>{formatClock(entry.seconds)}</span>
                  </div>
                  <p className="text-xs text-muted-foreground">{entry.comment || "Không có mô tả"}</p>
                </li>
              ))}
            </ul>
          )}
          {data.yesterday && (
            <p className="text-xs text-warning">
              Hôm qua: {formatClock(data.yesterday.loggedSeconds)} — thiếu {formatClock(data.yesterday.shortfallSeconds)}
            </p>
          )}
          <Link href="/worklog/today" className="inline-flex text-sm font-semibold text-primary">
            Log thêm
          </Link>
        </div>
      </PopoverContent>
    </Popover>
  );
}

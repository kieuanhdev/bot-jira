"use client";

import { useQuery } from "@tanstack/react-query";
import { CalendarClock } from "lucide-react";
import { api } from "@/lib/api-client";
import { dayTargets, formatClock } from "@/lib/worklogs/policy";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

type Day = { workDate: string; seconds: number };

export function WeekTimesheet() {
  const query = useQuery({
    queryKey: ["worklogs", "week"],
    queryFn: () => api<{ days: Day[] }>("/api/me/worklogs"),
  });
  const min = dayTargets(false).minSeconds;
  return (
    <section className="rounded-lg border border-border bg-card p-4">
      <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
        <CalendarClock className="h-4 w-4 text-primary" aria-hidden="true" />
        Timesheet tuần
      </h2>
      {query.isLoading ? <Skeleton className="h-16 w-full" /> : null}
      {query.data && query.data.days.length === 0 ? (
        <p className="text-sm text-muted-foreground">Chưa có worklog trong tuần này.</p>
      ) : null}
      <div className="grid grid-cols-7 gap-1">
        {query.data?.days.map((day) => (
          <div
            key={day.workDate}
            className={cn(
              "rounded-md px-1 py-2 text-center text-xs",
              day.seconds < min ? "bg-danger/10 text-danger" : "bg-muted text-foreground"
            )}
          >
            <div className="text-2xs text-muted-foreground">{day.workDate.slice(5)}</div>
            <div className="font-semibold">{formatClock(day.seconds)}</div>
          </div>
        ))}
      </div>
    </section>
  );
}

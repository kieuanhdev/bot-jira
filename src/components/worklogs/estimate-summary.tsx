import { cn } from "@/lib/utils";
import { formatClock } from "@/lib/worklogs/policy";

export type EstimateNumbers = {
  originalSeconds: number | null;
  remainingSeconds: number | null;
  spentSeconds: number | null;
  mineSeconds: number;
};

function hours(seconds: number | null | undefined): string {
  return seconds == null ? "—" : formatClock(seconds);
}

/**
 * Estimate, remaining and time already logged on a task, with a bar of
 * spent vs. spent+remaining. `plannedSeconds` (what the user is about to log)
 * is drawn as a lighter segment and flagged when it exceeds the remaining time.
 */
export function EstimateSummary({
  estimate,
  plannedSeconds = 0,
  className,
}: {
  estimate: EstimateNumbers;
  plannedSeconds?: number;
  className?: string;
}) {
  const spent = estimate.spentSeconds ?? 0;
  const remaining = estimate.remainingSeconds;
  const scale = Math.max(spent + (remaining ?? 0), spent + plannedSeconds, estimate.originalSeconds ?? 0, 1);
  const spentPct = Math.min(100, (spent / scale) * 100);
  const plannedPct = Math.min(100 - spentPct, (plannedSeconds / scale) * 100);
  const over = remaining != null && plannedSeconds > remaining;
  const noEstimate = estimate.originalSeconds == null && remaining == null;

  return (
    <div className={cn("space-y-1.5", className)}>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-xs sm:grid-cols-4">
        <div className="flex justify-between gap-2 sm:block">
          <dt className="text-muted-foreground">Estimate</dt>
          <dd className="font-semibold tabular-nums">{hours(estimate.originalSeconds)}</dd>
        </div>
        <div className="flex justify-between gap-2 sm:block">
          <dt className="text-muted-foreground">Còn lại</dt>
          <dd className={cn("font-semibold tabular-nums", over && "text-warning")}>{hours(remaining)}</dd>
        </div>
        <div className="flex justify-between gap-2 sm:block">
          <dt className="text-muted-foreground">Đã log (cả team)</dt>
          <dd className="font-semibold tabular-nums">{hours(estimate.spentSeconds ?? 0)}</dd>
        </div>
        <div className="flex justify-between gap-2 sm:block">
          <dt className="text-muted-foreground">Bạn đã log</dt>
          <dd className="font-semibold tabular-nums">{hours(estimate.mineSeconds)}</dd>
        </div>
      </dl>
      {noEstimate ? (
        <p className="text-xs text-muted-foreground">Task chưa có estimate trên Jira.</p>
      ) : (
        <div
          className="flex h-1.5 overflow-hidden rounded-full bg-muted"
          role="img"
          aria-label={`Đã log ${hours(spent)}, còn lại ${hours(remaining)}`}
        >
          <div className="bg-primary transition-[width] duration-200" style={{ width: `${spentPct}%` }} />
          <div
            className={cn("transition-[width] duration-200", over ? "bg-warning" : "bg-primary/40")}
            style={{ width: `${plannedPct}%` }}
          />
        </div>
      )}
    </div>
  );
}

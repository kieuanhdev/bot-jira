"use client";

import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  ESTIMATE_MODE_OPTIONS,
  type EstimateAdjustment,
} from "@/lib/worklogs/estimate-adjust";
import { formatClock } from "@/lib/worklogs/policy";
import { parseJiraDuration } from "@/lib/worklogs/schema";

/**
 * Remaining Estimate choice for a worklog, like Jira's Log work form: auto,
 * leave, set to a new value, or reduce by an amount. Shows what Remaining will
 * become so the choice is not a guess.
 */
export function EstimateAdjustField({
  value,
  onChange,
  remainingSeconds,
  plannedSeconds = 0,
  disabled,
  className,
}: {
  value: EstimateAdjustment;
  onChange: (next: EstimateAdjustment) => void;
  remainingSeconds: number | null;
  plannedSeconds?: number;
  disabled?: boolean;
  className?: string;
}) {
  const active = ESTIMATE_MODE_OPTIONS.find((option) => option.mode === value.mode) ?? ESTIMATE_MODE_OPTIONS[0];
  const typed = parseJiraDuration(value.value);

  let resulting: number | null = null;
  if (remainingSeconds != null) {
    if (value.mode === "auto") resulting = Math.max(0, remainingSeconds - plannedSeconds);
    else if (value.mode === "leave") resulting = remainingSeconds;
    else if (value.mode === "new" && typed != null) resulting = typed;
    else if (value.mode === "manual" && typed != null) resulting = Math.max(0, remainingSeconds - typed);
  }
  const grows = value.mode === "new" && typed != null && remainingSeconds != null && typed > remainingSeconds;

  return (
    <div className={cn("space-y-1.5", className)}>
      <label className="text-xs font-semibold text-foreground">Remaining Estimate</label>
      <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Cách cập nhật Remaining Estimate">
        {ESTIMATE_MODE_OPTIONS.map((option) => (
          <button
            key={option.mode}
            type="button"
            role="radio"
            aria-checked={value.mode === option.mode}
            title={option.hint}
            disabled={disabled}
            onClick={() => onChange({ ...value, mode: option.mode })}
            className={cn(
              "cursor-pointer rounded-md border px-2 py-1 text-xs transition-colors duration-150",
              value.mode === option.mode
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-background hover:bg-muted"
            )}
          >
            {option.label}
          </button>
        ))}
      </div>
      <p className="text-2xs text-muted-foreground">{active.hint}</p>

      {value.mode === "new" || value.mode === "manual" ? (
        <Input
          value={value.value}
          onChange={(event) => onChange({ ...value, value: event.target.value })}
          placeholder={value.mode === "new" ? "Remaining mới, ví dụ 4h" : "Giảm đi, ví dụ 1h"}
          aria-label={value.mode === "new" ? "Remaining mới" : "Số giờ giảm"}
          disabled={disabled}
          className="h-8 font-mono text-xs"
        />
      ) : null}

      {grows ? (
        <Input
          value={value.reason}
          onChange={(event) => onChange({ ...value, reason: event.target.value })}
          placeholder="Lý do Remaining tăng (bắt buộc), ví dụ phát sinh thêm migration"
          aria-label="Lý do tăng Remaining"
          disabled={disabled}
          className="h-8 text-xs"
        />
      ) : null}

      {resulting != null ? (
        <p className="text-2xs text-muted-foreground">
          Remaining sau khi log: <span className="font-semibold tabular-nums text-foreground">{formatClock(resulting)}</span>
          {remainingSeconds != null ? ` (hiện ${formatClock(remainingSeconds)})` : ""}
        </p>
      ) : remainingSeconds == null && value.mode !== "leave" ? (
        <p className="text-2xs text-muted-foreground">Task chưa có Remaining Estimate trên Jira.</p>
      ) : null}
    </div>
  );
}

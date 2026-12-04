"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ClipboardCheck, Clock, GitCommitHorizontal, Plus, Sparkles, Trash2, Users, Wand2 } from "lucide-react";
import { api, describeErrorBody, getErrorMessage } from "@/lib/api-client";
import { cn, safeRandomUUID } from "@/lib/utils";
import { formatClock } from "@/lib/worklogs/policy";
import { needsEvidenceNote } from "@/lib/worklogs/suggest";
import { parseJiraDuration } from "@/lib/worklogs/schema";
import type { SuggestionItem, SuggestionsPayload } from "@/lib/worklogs/suggestions";
import { sequentialStartTimes } from "./lib/started-at";
import { applyAiComments } from "./lib/ai-comments";
import { IssueKeyPicker } from "./issue-key-picker";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { FeedbackBanner } from "@/components/shared/feedback-banner";
import { EstimateSummary } from "@/components/worklogs/estimate-summary";
import { EstimateAdjustField } from "@/components/worklogs/estimate-adjust-field";
import {
  DEFAULT_ESTIMATE_ADJUSTMENT,
  estimateAdjustmentError,
  estimateAdjustmentPayload,
  type EstimateAdjustment,
} from "@/lib/worklogs/estimate-adjust";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";

type Line = {
  id: string;
  jiraKey: string;
  included: boolean;
  timeSpent: string;
  comment: string;
  /** The description was written by AI and the user has not edited it since. */
  aiComment: boolean;
  overtime: boolean;
  overtimeReason: string;
  adjust: EstimateAdjustment;
  error: string | null;
  suggestion: SuggestionItem | null;
};

type AiCommentsResult = { workDate: string; comments: Record<string, string> };

type BatchResult = {
  results: Array<{ jiraKey: string; status: number; body: { error?: string; violations?: Array<{ level: string; message: string }>; issues?: Array<{ path: string; message: string }> } }>;
  failed: number;
};

/** Every blocking reason the server found, not just the first, so one retry is enough. */
function lineErrorText(body: Parameters<typeof describeErrorBody>[0]): string {
  return describeErrorBody(body) ?? "Lỗi";
}

const QUICK = [
  { label: "30m", value: "30m" },
  { label: "1h", value: "1h" },
  { label: "2h", value: "2h" },
  { label: "4h", value: "4h" },
];

function dayLabel(key: string): string {
  const [, m, d] = key.split("-");
  return `${d}/${m}`;
}

function linesFrom(data: SuggestionsPayload): Line[] {
  return data.items.map((item) => ({
    id: safeRandomUUID(),
    jiraKey: item.jiraKey,
    // Pre-tick only tasks with a suggested share of the day.
    included: item.suggestedSeconds > 0,
    timeSpent: item.suggestedTimeSpent,
    comment: item.suggestedComment,
    aiComment: false,
    overtime: false,
    overtimeReason: "",
    adjust: DEFAULT_ESTIMATE_ADJUSTMENT,
    error: null,
    suggestion: item,
  }));
}

function blankLine(): Line {
  return {
    id: safeRandomUUID(),
    jiraKey: "",
    included: true,
    timeSpent: "",
    comment: "",
    aiComment: false,
    overtime: false,
    overtimeReason: "",
    adjust: DEFAULT_ESTIMATE_ADJUSTMENT,
    error: null,
    suggestion: null,
  };
}

export function TodayWorklogClient({ canViewTeam = false }: { canViewTeam?: boolean }) {
  const queryClient = useQueryClient();
  const [date, setDate] = useState<string | null>(null);
  // Edits are kept per day so switching days does not mix lines.
  const [drafts, setDrafts] = useState<Record<string, Line[]>>({});
  const [earlyHours, setEarlyHours] = useState("2");
  const [message, setMessage] = useState<{ tone: "success" | "warning"; text: string } | null>(null);

  const query = useQuery({
    queryKey: ["worklogs", "suggestions", date ?? "today"],
    queryFn: () =>
      api<SuggestionsPayload>(`/api/worklogs/suggestions${date ? `?date=${encodeURIComponent(date)}` : ""}`),
  });
  const data = query.data;
  const workDate = data?.workDate ?? "";
  const lines = useMemo(() => {
    if (!data) return [];
    const draft = drafts[workDate];
    if (!draft) return linesFrom(data);
    // Edited lines keep the user's input but show the latest server facts (e.g. "đã log") after a refetch.
    const fresh = new Map(data.items.map((item) => [item.jiraKey, item]));
    return draft.map((line) =>
      line.suggestion ? { ...line, suggestion: fresh.get(line.suggestion.jiraKey) ?? line.suggestion } : line
    );
  }, [data, drafts, workDate]);

  const setLines = (next: Line[]) => setDrafts((prev) => ({ ...prev, [workDate]: next }));
  const update = (id: string, patch: Partial<Line>) =>
    setLines(lines.map((line) => (line.id === id ? { ...line, ...patch, error: null } : line)));

  const plannedSeconds = lines
    .filter((line) => line.included)
    .reduce((sum, line) => sum + (parseJiraDuration(line.timeSpent) ?? 0), 0);
  const selected = lines.filter((line) => line.included && line.timeSpent.trim() && line.jiraKey.trim());
  const adjustmentInvalid = selected.some((line) => estimateAdjustmentError(line.adjust) != null);

  const submit = useMutation({
    mutationFn: () => {
      const startTimes = sequentialStartTimes(
        workDate,
        data?.loggedSeconds ?? 0,
        selected.map((line) => parseJiraDuration(line.timeSpent) ?? 0)
      );
      return api<BatchResult>("/api/worklogs/batch", {
        method: "POST",
        body: {
          lines: selected.map((line, index) => ({
            jiraKey: line.jiraKey.trim().toUpperCase(),
            timeSpent: line.timeSpent.trim(),
            comment: line.comment.trim(),
            startedAt: startTimes[index],
            idempotencyKey: line.id,
            overtime: line.overtime,
            overtimeReason: line.overtimeReason,
            ...estimateAdjustmentPayload(line.adjust),
          })),
        },
      });
    },
    onSuccess: async (result) => {
      const failedByKey = new Map(
        result.results.filter((item) => item.status >= 400).map((item) => [item.jiraKey, lineErrorText(item.body)])
      );
      const sentIds = new Set(selected.map((line) => line.id));
      // Keep failed lines with their error; drop lines that were written.
      setLines(
        lines
          .filter((line) => !sentIds.has(line.id) || failedByKey.has(line.jiraKey.trim().toUpperCase()))
          .map((line) =>
            sentIds.has(line.id)
              ? { ...line, id: safeRandomUUID(), error: failedByKey.get(line.jiraKey.trim().toUpperCase()) ?? null }
              : line
          )
      );
      setMessage(
        failedByKey.size === 0
          ? { tone: "success", text: `Đã ghi ${selected.length} worklog.` }
          : { tone: "warning", text: `${failedByKey.size} dòng chưa ghi được. Xem lỗi ở từng dòng.` }
      );
      // Refresh every worklog view: this page's logged total, the header pill and the My work timesheet.
      await queryClient.invalidateQueries({ queryKey: ["worklogs"] });
    },
    onError: (error) => setMessage({ tone: "warning", text: `Không gửi được: ${getErrorMessage(error)}` }),
  });

  const aiComments = useMutation({
    mutationFn: () =>
      api<AiCommentsResult>("/api/worklogs/suggestions/ai-comments", { method: "POST", body: { date: workDate } }),
    onSuccess: (result) => {
      // The user switched day while the AI was writing: these descriptions belong to the other day.
      if (result.workDate !== workDate) return;
      const { lines: next, applied } = applyAiComments(lines, result.comments);
      if (applied > 0) setLines(next);
      setMessage(
        applied > 0
          ? { tone: "success", text: `AI đã viết mô tả cho ${applied} dòng. Xem lại trước khi ghi.` }
          : { tone: "warning", text: "AI không có mô tả mới: chưa thấy commit, PR hay comment, hoặc bạn đã tự sửa mô tả." }
      );
    },
    onError: (error) => setMessage({ tone: "warning", text: `AI chưa viết được mô tả: ${getErrorMessage(error)}` }),
  });

  const declareLeave = useMutation({
    mutationFn: (payload: { half: boolean } | { offHours: number }) =>
      api("/api/worklogs/leave", { method: "POST", body: { date: workDate, ...payload } }),
    onSuccess: async (_result, payload) => {
      let text: string;
      if ("offHours" in payload) {
        const offSec = Math.round(payload.offHours * 3600);
        const targetSec = Math.max(0, 8 * 3600 - offSec);
        text = `Đã khai về sớm ${formatClock(offSec)} ${dayLabel(workDate)}. Mục tiêu còn ${formatClock(targetSec)}.`;
      } else {
        text = payload.half
          ? `Đã khai nghỉ nửa ngày ${dayLabel(workDate)}. Mục tiêu còn 4h.`
          : `Đã khai nghỉ cả ngày ${dayLabel(workDate)}.`;
      }
      setMessage({
        tone: "success",
        text,
      });
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[workDate];
        return next;
      });
      await queryClient.invalidateQueries({ queryKey: ["worklogs"] });
    },
    onError: (error) => setMessage({ tone: "warning", text: `Không khai báo được: ${getErrorMessage(error)}` }),
  });

  const undoLeave = useMutation({
    mutationFn: () => api("/api/worklogs/leave", { method: "POST", body: { date: workDate, remove: true } }),
    onSuccess: async () => {
      setMessage({ tone: "success", text: `Đã hủy khai nghỉ ${dayLabel(workDate)}. Mục tiêu trở lại 8h.` });
      await queryClient.invalidateQueries({ queryKey: ["worklogs"] });
    },
    onError: (error) => setMessage({ tone: "warning", text: `Không hủy được: ${getErrorMessage(error)}` }),
  });

  const reload = async () => {
    setDrafts((prev) => {
      const next = { ...prev };
      delete next[workDate];
      return next;
    });
    await query.refetch();
  };

  const total = (data?.loggedSeconds ?? 0) + plannedSeconds;
  const target = data?.targetSeconds ?? 8 * 3600;

  return (
    <PageContainer>
      <div className="space-y-5 pb-28">
        <PageHeader
          icon={Clock}
          title="Log work"
          description="App gợi ý task, mô tả và số giờ từ commit, PR, chuyển trạng thái và comment của bạn. Xem lại rồi bấm Ghi."
        />

        <div className="flex flex-wrap items-center gap-2">
          {data ? (
            <>
              <Button
                type="button"
                className="cursor-pointer"
                variant={workDate === data.allowedDates.today ? "default" : "outline"}
                onClick={() => setDate(data.allowedDates.today)}
              >
                Hôm nay ({dayLabel(data.allowedDates.today)})
              </Button>
              <Button
                type="button"
                className="cursor-pointer"
                variant={workDate === data.allowedDates.previous ? "default" : "outline"}
                onClick={() => setDate(data.allowedDates.previous)}
              >
                Ngày làm việc trước ({dayLabel(data.allowedDates.previous)})
              </Button>
              <Button type="button" variant="ghost" size="sm" className="cursor-pointer" onClick={() => void reload()}>
                <Sparkles className="h-4 w-4" aria-hidden="true" />
                Gợi ý lại
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="cursor-pointer"
                disabled={aiComments.isPending || lines.length === 0}
                onClick={() => aiComments.mutate()}
              >
                <Wand2 className="h-4 w-4" aria-hidden="true" />
                {aiComments.isPending ? "AI đang viết…" : "AI viết mô tả"}
              </Button>
              {canViewTeam ? (
                <div className="ml-auto flex flex-wrap items-center gap-2">
                  <Button asChild variant="outline" size="sm" className="cursor-pointer">
                    <Link href="/worklog/team">
                      <Users className="h-4 w-4" aria-hidden="true" />
                      Xem worklog nhóm
                    </Link>
                  </Button>
                  <Button asChild variant="outline" size="sm" className="cursor-pointer">
                    <Link href="/worklog/approvals">
                      <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
                      Duyệt worklog
                    </Link>
                  </Button>
                </div>
              ) : null}
            </>
          ) : null}
        </div>

        {query.isLoading ? (
          <div className="space-y-3">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-40 w-full" />
            <Skeleton className="h-40 w-full" />
          </div>
        ) : null}
        {query.isError ? (
          <FeedbackBanner tone="destructive">Không tải được gợi ý: {getErrorMessage(query.error)}</FeedbackBanner>
        ) : null}

        {data ? (
          <>
            {data.leave ? (
              <FeedbackBanner tone="info">
                <span className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    Bạn đã khai{" "}
                    {data.leave === "full"
                      ? "nghỉ cả ngày, không cần log"
                      : data.leave === "half"
                        ? "nghỉ nửa ngày (mục tiêu 4h)"
                        : `về sớm ${formatClock(data.leaveOffSeconds)} (mục tiêu ${formatClock(data.targetSeconds)})`}{" "}
                    {dayLabel(workDate)}. Khai nhầm?
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="cursor-pointer"
                    disabled={undoLeave.isPending}
                    onClick={() => undoLeave.mutate()}
                  >
                    Hủy khai nghỉ
                  </Button>
                </span>
              </FeedbackBanner>
            ) : null}

            <DayProgress loggedSeconds={data.loggedSeconds} plannedSeconds={plannedSeconds} targetSeconds={target} onLeave={data.onLeave} />

            {lines.length === 0 ? (
              <div className="flex flex-col items-center gap-2 rounded-lg border border-border py-10 text-center">
                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-muted">
                  <Clock className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
                </span>
                <p className="font-medium">Chưa thấy hoạt động nào trong ngày</p>
                <p className="text-sm text-muted-foreground">Thêm một dòng thủ công bên dưới.</p>
              </div>
            ) : (
              <div className="space-y-3">
                {lines.map((line) => (
                  <LineCard
                    key={line.id}
                    line={line}
                    onChange={(patch) => update(line.id, patch)}
                    onRemove={() => setLines(lines.filter((item) => item.id !== line.id))}
                  />
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <Button type="button" variant="outline" className="cursor-pointer" onClick={() => setLines([...lines, blankLine()])}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Thêm dòng
              </Button>
            </div>

            {!data.leave ? (
              <div className="space-y-3 rounded-lg border border-border bg-card p-4">
                <div>
                  <p className="text-sm font-medium">Báo nghỉ phép / về sớm ngày {dayLabel(workDate)}</p>
                  <p className="text-xs text-muted-foreground">
                    Chỉ bấm khi bạn thật sự nghỉ hoặc về sớm ngày này. Khai nhầm thì bấm «Hủy khai nghỉ» để hoàn lại.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="cursor-pointer"
                    disabled={declareLeave.isPending}
                    onClick={() => declareLeave.mutate({ half: true })}
                  >
                    Nghỉ nửa ngày (log 4h)
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="cursor-pointer"
                    disabled={declareLeave.isPending}
                    onClick={() => declareLeave.mutate({ half: false })}
                  >
                    Nghỉ cả ngày (không cần log)
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="cursor-pointer"
                    disabled={declareLeave.isPending}
                    onClick={() => declareLeave.mutate({ offHours: 1 })}
                  >
                    Về sớm 1h (log 7h)
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="cursor-pointer"
                    disabled={declareLeave.isPending}
                    onClick={() => declareLeave.mutate({ offHours: 2 })}
                  >
                    Về sớm 2h (log 6h)
                  </Button>
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <span className="text-xs text-muted-foreground">Hoặc về sớm tuỳ chọn:</span>
                  <Input
                    type="number"
                    min={0.5}
                    max={7.5}
                    step={0.5}
                    value={earlyHours}
                    onChange={(e) => setEarlyHours(e.target.value)}
                    className="h-8 w-20 tabular-nums"
                    aria-label="Số giờ về sớm"
                  />
                  <span className="text-xs text-muted-foreground">giờ</span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="cursor-pointer"
                    disabled={
                      declareLeave.isPending ||
                      !Number.isFinite(Number(earlyHours)) ||
                      Number(earlyHours) < 0.5 ||
                      Number(earlyHours) > 7.5
                    }
                    onClick={() => declareLeave.mutate({ offHours: Number(earlyHours) })}
                  >
                    Xác nhận về sớm
                  </Button>
                </div>
              </div>
            ) : null}

            {message ? <FeedbackBanner tone={message.tone}>{message.text}</FeedbackBanner> : null}
          </>
        ) : null}
      </div>

      {data ? (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80">
          <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3 text-sm">
            <span>
              Đã chọn <strong>{selected.length}</strong> dòng ·{" "}
              <strong className="tabular-nums">{formatClock(plannedSeconds)}</strong> · Tổng ngày{" "}
              <strong className={cn("tabular-nums", total > target ? "text-warning" : total >= (data.minSeconds ?? 0) ? "text-success" : "")}>
                {formatClock(total)}/{formatClock(target)}
              </strong>
            </span>
            <Button
              type="button"
              className="cursor-pointer"
              disabled={submit.isPending || selected.length === 0 || adjustmentInvalid}
              onClick={() => submit.mutate()}
            >
              {submit.isPending ? "Đang ghi…" : `Ghi ${selected.length} worklog`}
            </Button>
          </div>
        </div>
      ) : null}
    </PageContainer>
  );
}

function DayProgress({
  loggedSeconds,
  plannedSeconds,
  targetSeconds,
  onLeave,
}: {
  loggedSeconds: number;
  plannedSeconds: number;
  targetSeconds: number;
  onLeave: boolean;
}) {
  if (onLeave) {
    return null;
  }
  const scale = Math.max(targetSeconds, loggedSeconds + plannedSeconds, 1);
  return (
    <div className="space-y-2 rounded-lg border border-border bg-card p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
        <span>
          Đã log <strong className="tabular-nums">{formatClock(loggedSeconds)}</strong> · Sắp ghi{" "}
          <strong className="tabular-nums">{formatClock(plannedSeconds)}</strong>
        </span>
        <span className="text-muted-foreground">Mục tiêu {formatClock(targetSeconds)}</span>
      </div>
      <div className="flex h-2 overflow-hidden rounded-full bg-muted" role="img" aria-label="Tiến độ giờ trong ngày">
        <div className="bg-success" style={{ width: `${(loggedSeconds / scale) * 100}%` }} />
        <div className="bg-primary/50" style={{ width: `${(plannedSeconds / scale) * 100}%` }} />
      </div>
    </div>
  );
}

function LineCard({
  line,
  onChange,
  onRemove,
}: {
  line: Line;
  onChange: (patch: Partial<Line>) => void;
  onRemove: () => void;
}) {
  const [showCommits, setShowCommits] = useState(false);
  const item = line.suggestion;
  const planned = parseJiraDuration(line.timeSpent) ?? 0;
  const remaining = item?.estimate.remainingSeconds ?? null;
  const over = line.included && remaining != null && planned > remaining;
  const evidenceGap = line.included && item != null && needsEvidenceNote(item.sources, planned);

  return (
    <div
      className={cn(
        "space-y-3 rounded-lg border bg-card p-4 transition-colors duration-150",
        line.included ? "border-border" : "border-dashed border-border opacity-70",
        line.error && "border-destructive/50"
      )}
    >
      <div className="flex items-start gap-3">
        <Checkbox
          className="mt-1"
          checked={line.included}
          onCheckedChange={(value) => onChange({ included: value === true })}
          aria-label={`Ghi worklog cho ${line.jiraKey || "dòng này"}`}
        />
        <div className="min-w-0 flex-1 space-y-1">
          {item ? (
            <div className="flex flex-wrap items-center gap-2">
              <Link href={`/issue/${item.jiraKey}`} className="font-mono text-sm font-semibold hover:underline">
                {item.jiraKey}
              </Link>
              {item.status ? <Badge variant="neutral">{item.status}</Badge> : null}
              <span className="min-w-0 truncate text-sm">{item.summary}</span>
            </div>
          ) : (
            <IssueKeyPicker value={line.jiraKey} onChange={(jiraKey) => onChange({ jiraKey })} />
          )}
          {item && item.sourceLabels.length > 0 ? (
            <div className="flex flex-wrap gap-1">
              {item.sourceLabels.map((label) => (
                <Badge key={label} variant="outline" className="text-2xs font-normal">
                  {label}
                </Badge>
              ))}
              {item.loggedOnDaySeconds > 0 ? (
                <Badge variant="success" className="text-2xs font-normal">
                  Ngày này đã log {formatClock(item.loggedOnDaySeconds)}
                </Badge>
              ) : null}
            </div>
          ) : null}
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-8 w-8 shrink-0 cursor-pointer"
          aria-label="Bỏ dòng này"
          onClick={onRemove}
        >
          <Trash2 className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>

      {item ? <EstimateSummary estimate={item.estimate} plannedSeconds={line.included ? planned : 0} /> : null}

      <div className="flex flex-wrap items-center gap-1.5">
        {QUICK.map((option) => (
          <Button
            key={option.value}
            type="button"
            size="sm"
            variant={line.timeSpent === option.value ? "default" : "outline"}
            className="h-8 cursor-pointer"
            onClick={() => onChange({ timeSpent: option.value, included: true })}
          >
            {option.label}
          </Button>
        ))}
        <Input
          value={line.timeSpent}
          onChange={(event) => onChange({ timeSpent: event.target.value })}
          placeholder="1h 30m"
          className="h-8 w-28 font-mono"
          aria-label="Thời lượng"
        />
        {item && item.suggestedSeconds > 0 && line.timeSpent !== item.suggestedTimeSpent ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-8 cursor-pointer text-xs"
            onClick={() => onChange({ timeSpent: item.suggestedTimeSpent, included: true })}
          >
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            Gợi ý {item.suggestedTimeSpent}
          </Button>
        ) : null}
      </div>

      <Textarea
        value={line.comment}
        onChange={(event) => onChange({ comment: event.target.value, aiComment: false })}
        placeholder="Mô tả việc đã làm (ít nhất 15 ký tự, 3 từ)"
        rows={2}
      />
      {line.aiComment ? (
        <p className="flex items-center gap-1 text-xs text-muted-foreground">
          <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
          AI viết từ commit, PR và comment của bạn. Xem lại trước khi ghi.
        </p>
      ) : null}

      {item && item.commits.length > 0 ? (
        <div>
          <button
            type="button"
            className="flex cursor-pointer items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
            onClick={() => setShowCommits((value) => !value)}
            aria-expanded={showCommits}
          >
            <GitCommitHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
            {item.commits.length} commit trong ngày
            <ChevronDown className={cn("h-3.5 w-3.5 transition-transform duration-150", showCommits && "rotate-180")} aria-hidden="true" />
          </button>
          {showCommits ? (
            <ul className="mt-1.5 space-y-1 border-l border-border pl-3 text-xs">
              {item.commits.map((commit, index) => (
                <li key={`${commit.at}-${index}`} className="flex gap-2">
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    {new Date(commit.at).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Ho_Chi_Minh" })}
                  </span>
                  <span>{commit.message}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {evidenceGap ? (
        <p className="rounded-md border border-warning/30 bg-warning/10 p-2 text-xs text-warning">
          {formatClock(planned)} nhưng hôm nay chưa thấy commit, PR, chuyển trạng thái hay comment của bạn trên task này.
          Nếu là họp, R&amp;D hoặc hỗ trợ, ghi rõ bằng chứng (tài liệu, kết quả, người liên quan) trong mô tả; Lead sẽ đối soát.
        </p>
      ) : null}

      {over ? (
        <div className="space-y-2 rounded-md border border-warning/30 bg-warning/10 p-3 text-xs">
          <p className="text-warning">
            Số giờ định log ({formatClock(planned)}) vượt phần còn lại ({formatClock(remaining ?? 0)}). Nếu không sửa, Remaining sẽ về 0.
            Nếu task còn việc, chọn «Đặt giá trị mới» bên dưới.
          </p>
        </div>
      ) : null}

      <EstimateAdjustField
        value={line.adjust}
        onChange={(adjust) => onChange({ adjust })}
        remainingSeconds={remaining}
        plannedSeconds={line.included ? planned : 0}
      />

      <label className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <Checkbox checked={line.overtime} onCheckedChange={(value) => onChange({ overtime: value === true })} />
        OT
        {line.overtime ? (
          <Input
            value={line.overtimeReason}
            onChange={(event) => onChange({ overtimeReason: event.target.value })}
            placeholder="Lý do OT"
            className="h-8 min-w-56 flex-1"
          />
        ) : null}
      </label>

      {line.error ? <p className="text-xs text-destructive">{line.error}</p> : null}
    </div>
  );
}

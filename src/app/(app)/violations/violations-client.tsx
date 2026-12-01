"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import {
  AlarmClockOff,
  CalendarX2,
  Check,
  ChevronDown,
  Copy,
  Flame,
  Gavel,
  RotateCw,
  ScrollText,
  ShieldCheck,
  Skull,
  Swords,
} from "lucide-react";
import { api, getErrorMessage } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import { queryPolicy } from "@/lib/query-policy";
import { violationsKeys } from "@/lib/query-keys";
import { VIOLATION_KIND_META, VIOLATION_KINDS } from "@/lib/violations/calculator";
import type {
  MemberViolations,
  ViolationKind,
  ViolationLevelId,
  ViolationRange,
  ViolationsResponse,
} from "@/lib/violations/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/shared/empty-state";
import { ErrorState } from "@/components/shared/async-state";
import { MetricCard, type MetricTone } from "@/components/shared/metric-card";
import { MetricGrid } from "@/components/shared/metric-grid";
import { PageHeader } from "@/components/shared/page-header";
import { SearchField } from "@/components/shared/search-field";
import { SegmentedControl } from "@/components/shared/segmented-control";
import { JiraAvatar } from "@/components/jira-avatar";

const KIND_ICON = {
  overdue: Flame,
  no_worklog: ScrollText,
  stale: Skull,
  no_estimate: AlarmClockOff,
} satisfies Record<ViolationKind, typeof Flame>;

const KIND_TONE: Record<ViolationKind, MetricTone> = {
  overdue: "danger",
  no_worklog: "warning",
  stale: "info",
  no_estimate: "neutral",
};

const LEVEL_BADGE: Record<ViolationLevelId, "warning" | "danger" | "info" | "neutral"> = {
  linh_khi_bat_on: "info",
  tam_ma_chom_no: "warning",
  tau_hoa_nhap_ma: "danger",
  phe_bo_tu_vi: "danger",
};

const RANGE_ITEMS: Array<{ value: ViolationRange; label: string }> = [
  { value: "week", label: "5 ngày gần nhất" },
  { value: "month", label: "Tháng này" },
];

/** Plain-text announcement in the "Bảng Phong Thần" style, ready to paste into chat. */
function buildAnnouncement(data: ViolationsResponse, members: MemberViolations[]): string {
  const lines = [
    `📜 BẢNG PHONG THẦN - ĐIỂM DANH ĐẠO HỮU ĐỘ KIẾP THẤT BẠI (${data.periodLabel})`,
    "",
    "Chư vị đạo hữu chú ý, thiên kiếp đã giáng xuống, dưới đây là danh sách các đệ tử đang gặp trắc trở trên con đường tu tiên:",
  ];
  for (const member of members) {
    const sins = VIOLATION_KINDS.filter((kind) => member.counts[kind] > 0).map(
      (kind) => `${VIOLATION_KIND_META[kind].label} (${member.counts[kind]})`
    );
    lines.push("", `${member.displayName}`, `Tội danh: ${sins.join(", ")}`, `Trạng thái: ${member.level.label} — ${member.level.hint}`);
  }
  lines.push("", "Ghi chú: Đạo hữu nào hoàn thành khắc phục sớm sẽ được Tông môn xóa án tích, bảo toàn tu vi!");
  return lines.join("\n");
}

function MemberCard({ member }: { member: MemberViolations }) {
  const [open, setOpen] = useState(false);
  return (
    <Card className="border bg-card shadow-xs">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="flex w-full cursor-pointer flex-col gap-3 p-4 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="flex min-w-0 items-center gap-3">
          <JiraAvatar username={member.jiraUsername} displayName={member.displayName} size="lg" />
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-foreground">{member.displayName}</p>
            <p className="line-clamp-1 text-2xs text-muted-foreground">{member.level.hint}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {VIOLATION_KINDS.filter((kind) => member.counts[kind] > 0).map((kind) => {
            const Icon = KIND_ICON[kind];
            return (
              <Badge key={kind} variant="neutral" title={VIOLATION_KIND_META[kind].joke}>
                <Icon className="h-3 w-3" aria-hidden="true" />
                {VIOLATION_KIND_META[kind].label} · {member.counts[kind]}
              </Badge>
            );
          })}
          <Badge variant={LEVEL_BADGE[member.level.id]}>
            {member.level.label} · {member.total} lỗi
          </Badge>
          <ChevronDown
            className={cn("h-4 w-4 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none", open && "rotate-180")}
            aria-hidden="true"
          />
        </div>
      </button>
      {open ? (
        <ul className="divide-y divide-border border-t">
          {member.items.map((item, index) => {
            const Icon = KIND_ICON[item.kind];
            return (
              <li key={`${item.kind}-${item.jiraKey ?? item.date}-${index}`} className="flex items-start gap-3 px-4 py-2.5">
                <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-foreground">
                    {VIOLATION_KIND_META[item.kind].label}
                    {item.jiraKey ? (
                      <>
                        {" · "}
                        <Link href={`/issue/${item.jiraKey}`} className="text-primary hover:underline">
                          {item.jiraKey}
                        </Link>
                      </>
                    ) : null}
                  </p>
                  {item.jiraKey ? <p className="line-clamp-1 text-xs text-muted-foreground">{item.title}</p> : null}
                  <p className="text-xs text-muted-foreground">{item.detail}</p>
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
    </Card>
  );
}

function ViolationsSkeleton() {
  return (
    <div className="space-y-3" aria-busy="true">
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex items-center gap-3 rounded-xl border border-border bg-card p-4">
          <Skeleton className="h-9 w-9 rounded-full" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-3 w-64 max-w-full" />
          </div>
          <Skeleton className="h-6 w-28" />
        </div>
      ))}
    </div>
  );
}

export function ViolationsClient() {
  const [range, setRange] = useState<ViolationRange>("week");
  const [search, setSearch] = useState("");
  const [kindFilter, setKindFilter] = useState<ViolationKind | null>(null);
  const [copied, setCopied] = useState(false);

  const { data, isLoading, isFetching, error, refetch } = useQuery<ViolationsResponse>({
    queryKey: violationsKeys.list(range),
    queryFn: () => api<ViolationsResponse>(`/api/violations?range=${range}`),
    placeholderData: keepPreviousData,
    staleTime: queryPolicy.violations.staleTime,
    gcTime: queryPolicy.violations.gcTime,
  });

  const members = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (data?.members ?? []).filter(
      (member) =>
        (!kindFilter || member.counts[kindFilter] > 0) &&
        (!needle ||
          member.displayName.toLowerCase().includes(needle) ||
          (member.jiraUsername ?? "").toLowerCase().includes(needle))
    );
  }, [data?.members, search, kindFilter]);

  async function copyAnnouncement() {
    if (!data) return;
    try {
      await navigator.clipboard.writeText(buildAnnouncement(data, members));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="space-y-6 pb-12">
      <PageHeader
        icon={Gavel}
        title="Án Phạt Tông Môn - Danh Sách Tội Trạng"
        description="Đạo hữu trễ hẹn độ kiếp, quên ghi chép bế quan, tẩu hỏa nhập ma. Chỉ trưởng nhóm và chưởng môn xem được."
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => void copyAnnouncement()}
              disabled={!data || members.length === 0}
              className="cursor-pointer gap-1.5 text-xs"
            >
              {copied ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
              <span>{copied ? "Đã chép" : "Chép thông báo"}</span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void refetch()}
              disabled={isFetching}
              className="cursor-pointer gap-2 text-xs"
            >
              <RotateCw className={cn("h-3.5 w-3.5", isFetching && "animate-spin motion-reduce:animate-none")} aria-hidden="true" />
              <span>Làm mới</span>
            </Button>
          </div>
        }
      />

      <div className="flex flex-wrap items-center gap-3">
        <SegmentedControl items={RANGE_ITEMS} value={range} onChange={setRange} aria-label="Khoảng thời gian" />
        {data ? (
          <p className="text-xs text-muted-foreground">
            <CalendarX2 className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
            Log work: {data.worklogFrom} → {data.worklogTo} · Task trễ/ngâm/thiếu điểm: tính đến hôm nay
            {data.scope === "projects" ? ` · Dự án: ${data.scopeProjects.join(", ")}` : ""}
          </p>
        ) : null}
      </div>

      {error && !data ? (
        <ErrorState message={getErrorMessage(error)} onRetry={() => void refetch()} retryDisabled={isFetching} />
      ) : (
        <>
          <MetricGrid columns={5}>
            <MetricCard
              label="Đạo hữu vi phạm"
              value={data ? `${data.summary.violators}/${data.summary.members}` : "-"}
              description="Trên tổng số đạo hữu trong phạm vi"
              icon={Swords}
              tone="primary"
              loading={isLoading}
            />
            {VIOLATION_KINDS.map((kind) => (
              <MetricCard
                key={kind}
                label={VIOLATION_KIND_META[kind].label}
                value={data?.summary.totals[kind] ?? 0}
                description={VIOLATION_KIND_META[kind].joke}
                icon={KIND_ICON[kind]}
                tone={KIND_TONE[kind]}
                selected={kindFilter === kind}
                onClick={() => setKindFilter((current) => (current === kind ? null : kind))}
                loading={isLoading}
              />
            ))}
          </MetricGrid>

          <div className="w-full sm:w-72">
            <SearchField placeholder="Tìm đạo hữu..." value={search} onChange={setSearch} ariaLabel="Tìm đạo hữu" />
          </div>

          {isLoading ? (
            <ViolationsSkeleton />
          ) : members.length === 0 ? (
            <EmptyState
              icon={ShieldCheck}
              title={data && data.members.length === 0 ? "Tông môn thanh bình" : "Không có đạo hữu phù hợp"}
              hint={
                data && data.members.length === 0
                  ? "Không có đạo hữu nào phạm lỗi trong khoảng thời gian này."
                  : "Thử đổi bộ lọc hoặc từ khóa tìm kiếm."
              }
            />
          ) : (
            <div className="space-y-3">
              {members.map((member) => (
                <MemberCard key={member.userId} member={member} />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

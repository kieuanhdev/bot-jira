"use client";

import * as React from "react";
import { useMutation } from "@tanstack/react-query";
import { AlertTriangle, BellRing, Check, Send, Users } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { api, getErrorMessage } from "@/lib/api-client";
import { useFlashMessage } from "@/hooks/use-flash-message";
import { cn } from "@/lib/utils";

type Target = "me" | "team";

/**
 * Manual worklog notifications for admins. The fixed schedules (17:30, 09:30,
 * 09:35) keep running; these buttons only send on demand.
 */
export function WorklogNotifyCard() {
  const [confirmTeam, setConfirmTeam] = React.useState(false);
  const { message, show } = useFlashMessage<{ text: string; tone: "success" | "danger" }>(5000);

  const mutation = useMutation({
    mutationFn: (target: Target) =>
      api<{ ok: boolean; sent?: number }>("/api/admin/worklog/notify", {
        method: "POST",
        body: { target },
      }),
    onSuccess: (data, target) => {
      setConfirmTeam(false);
      show({
        tone: "success",
        text:
          target === "me"
            ? `Đã gửi ${data.sent ?? 3} thông báo mẫu cho bạn. Mở chuông thông báo để xem.`
            : "Đã xếp hàng gửi nhắc cho cả team. Ai đã nhận hôm nay sẽ không nhận lại.",
      });
    },
    onError: (error) => {
      setConfirmTeam(false);
      show({ tone: "danger", text: `Không gửi được: ${getErrorMessage(error)}` });
    },
  });

  const pendingTarget = mutation.isPending ? mutation.variables : null;

  return (
    <Card id="worklog-notify">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <BellRing className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          Thông báo worklog
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p className="text-muted-foreground">
          Lịch cố định vẫn chạy: nhắc 17:30, rà 09:30, escalate 09:35 (thứ 2–6). Các nút dưới đây gửi ngay, không chờ lịch.
        </p>

        {message ? (
          <div
            role="status"
            className={cn(
              "flex items-center gap-2 rounded-md border p-2.5 text-xs",
              message.tone === "success"
                ? "border-success/20 bg-success/10 text-success"
                : "border-destructive/20 bg-destructive/10 text-destructive"
            )}
          >
            {message.tone === "success" ? (
              <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            <span>{message.text}</span>
          </div>
        ) : null}

        <div className="flex flex-col gap-2 sm:flex-row">
          <Button
            type="button"
            variant="outline"
            className="cursor-pointer"
            disabled={mutation.isPending}
            onClick={() => mutation.mutate("me")}
          >
            <Send className="h-4 w-4" aria-hidden="true" />
            {pendingTarget === "me" ? "Đang gửi…" : "Gửi thử cho tôi"}
          </Button>
          <Button
            type="button"
            className="cursor-pointer"
            disabled={mutation.isPending}
            onClick={() => setConfirmTeam(true)}
          >
            <Users className="h-4 w-4" aria-hidden="true" />
            Gửi nhắc cho cả team
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          &quot;Gửi thử cho tôi&quot; gửi mẫu 3 loại (cuối ngày, buổi sáng, escalate) với số giờ thật của bạn, bấm lại bao nhiêu lần cũng được.
        </p>
      </CardContent>

      <ConfirmDialog
        open={confirmTeam}
        onOpenChange={setConfirmTeam}
        icon={Users}
        title="Gửi nhắc log cho cả team?"
        description="Mọi người có token Jira mà hôm nay log dưới mức tối thiểu sẽ nhận nhắc ngay. Mỗi người tối đa 1 lần mỗi ngày, nên ai đã nhận lúc 17:30 hoặc lượt trước sẽ không nhận lại."
        confirmLabel="Gửi ngay"
        pending={pendingTarget === "team"}
        onConfirm={() => mutation.mutate("team")}
      />
    </Card>
  );
}

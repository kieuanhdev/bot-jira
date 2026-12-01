"use client";

import { useState } from "react";
import { AlertTriangle } from "lucide-react";
import { api } from "@/lib/api-client";
import { missingBugSections } from "@/lib/issues/bug-template";
import { Button } from "@/components/ui/button";

export function ComplianceBanners({
  jiraKey,
  points,
  type,
  description,
  priority,
}: {
  jiraKey: string;
  points?: number | null;
  type?: string | null;
  description?: string | null;
  priority?: string | null;
}) {
  const missing = missingBugSections({ type, description, priority });
  const [sent, setSent] = useState(false);
  if (points !== 13 && missing.length === 0) return null;
  return (
    <div className="space-y-2">
      {points === 13 ? (
        <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          Nên tách nhỏ issue 13 SP trước khi đưa vào Sprint.
        </div>
      ) : null}
      {missing.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm">
          <p>Bug thiếu: {missing.join(", ")}.</p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={sent}
            onClick={async () => {
              await api(`/api/issues/${jiraKey}/return-to-tester`, { method: "POST" });
              setSent(true);
            }}
          >
            {sent ? "Đã trả lại tester" : "Trả lại tester"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

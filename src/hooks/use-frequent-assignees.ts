"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import { issuesKeys } from "@/lib/query-keys";

/** Usernames the current user most often assigns tasks to (most frequent first). */
export function useFrequentAssignees(project?: string | null): string[] {
  const scope = project ?? "";
  const { data } = useQuery({
    queryKey: issuesKeys.frequentAssignees(scope),
    queryFn: () =>
      api<{ assignees: string[] }>(
        `/api/issues/frequent-assignees${scope ? `?project=${encodeURIComponent(scope)}` : ""}`
      ),
    staleTime: 5 * 60_000,
    retry: 0,
  });
  return data?.assignees ?? [];
}

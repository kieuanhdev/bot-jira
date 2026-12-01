import type { JiraWorklog } from "../types";
import type { JiraResourceTransport } from "./types";

type WorklogChangePage = {
  values?: Array<{ worklogId: number; updatedTime: number }>;
  since?: number;
  until?: number;
  lastPage?: boolean;
};

export function createWorklogResource({ request, requestOnce }: JiraResourceTransport) {
  return {
    addWorklog: (
      key: string,
      data: {
        timeSpent: string;
        started?: string;
        comment?: string;
        newEstimate?: string;
        reduceBy?: string;
      },
      adjustEstimate: "auto" | "leave" | "new" | "manual" = "leave"
    ): Promise<JiraWorklog> => {
      const params = new URLSearchParams({ adjustEstimate });
      if (adjustEstimate === "new" && data.newEstimate) params.set("newEstimate", data.newEstimate);
      if (adjustEstimate === "manual" && data.reduceBy) params.set("reduceBy", data.reduceBy);
      return requestOnce<JiraWorklog>(
        `/rest/api/2/issue/${encodeURIComponent(key)}/worklog?${params.toString()}`,
        {
          method: "POST",
          body: JSON.stringify({
            timeSpent: data.timeSpent,
            ...(data.started ? { started: data.started } : {}),
            ...(data.comment ? { comment: data.comment } : {}),
          }),
        }
      );
    },

    getUpdatedWorklogs: (since: number) =>
      request<WorklogChangePage>(`/rest/api/2/worklog/updated?since=${encodeURIComponent(String(since))}`),

    getDeletedWorklogs: (since: number) =>
      request<WorklogChangePage>(`/rest/api/2/worklog/deleted?since=${encodeURIComponent(String(since))}`),

    listWorklogsByIds: (ids: number[]) =>
      request<JiraWorklog[] | { worklogs?: JiraWorklog[] }>("/rest/api/2/worklog/list", {
        method: "POST",
        body: JSON.stringify({ ids }),
      }),

    getWorklogs: (
      key: string
    ): Promise<{ startAt?: number; maxResults?: number; total?: number; worklogs?: JiraWorklog[] }> =>
      request(`/rest/api/2/issue/${encodeURIComponent(key)}/worklog`, { method: "GET" }),
  };
}

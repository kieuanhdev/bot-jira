export type CiNotifyStatus = "pending" | "success" | "failed" | "cancelled";

/**
 * Decide whether a CI build event deserves a notification.
 * Failures and cancellations always notify; a success only when the previous
 * finished build on the same repo/branch was a failure or cancellation.
 */
export function shouldNotifyCi(
  status: CiNotifyStatus,
  previousStatus: string | null
): "failed" | "cancelled" | "recovered" | null {
  if (status === "failed" || status === "cancelled") return status;
  if (status === "success" && (previousStatus === "failed" || previousStatus === "cancelled")) {
    return "recovered";
  }
  return null;
}

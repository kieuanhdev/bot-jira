const DAY_START = "09:00:00";
/** Latest start: worklog policy blocks starts after 18:00 unless the line is overtime. */
const LATEST_START = "18:00:00";
const VN_OFFSET = "+07:00";

/**
 * Start times for new worklog lines on `workDate` (Vietnam time). Lines follow
 * one another from 09:00, after whatever is already logged that day, so they
 * do not all overlap at 09:00 in Jira. Starts are capped at 18:00.
 */
export function sequentialStartTimes(
  workDate: string,
  alreadyLoggedSeconds: number,
  durations: number[]
): string[] {
  const dayStart = new Date(`${workDate}T${DAY_START}${VN_OFFSET}`).getTime();
  const latest = new Date(`${workDate}T${LATEST_START}${VN_OFFSET}`).getTime();
  let cursor = dayStart + Math.max(0, alreadyLoggedSeconds) * 1000;
  return durations.map((seconds) => {
    const start = Math.min(cursor, latest);
    cursor += Math.max(0, seconds) * 1000;
    return new Date(start).toISOString();
  });
}

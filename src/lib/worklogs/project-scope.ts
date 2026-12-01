type ProjectOption = { key: string; name: string };

/**
 * Narrow the projects offered on the team worklog page to the ones the viewer
 * picked on their board (`User.boardProjects`).
 *
 * - No selection (or none of it permitted) → keep every permitted project, so
 *   the page never goes empty.
 * - A project explicitly requested (e.g. from a digest link) stays reachable
 *   even when it is not part of the selection.
 */
export function narrowToSelectedProjects<T extends ProjectOption>(
  permitted: T[],
  selectedKeys: string[],
  requestedKey = ""
): T[] {
  const selected = new Set(selectedKeys.map((key) => key.trim().toUpperCase()).filter(Boolean));
  if (selected.size === 0) return permitted;
  const narrowed = permitted.filter((project) => selected.has(project.key) || project.key === requestedKey);
  return narrowed.length > 0 ? narrowed : permitted;
}

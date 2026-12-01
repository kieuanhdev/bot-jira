/**
 * Put `frequent` names first (in their ranked order), then the rest in their
 * original order. Matching is case-insensitive; output has no duplicates.
 */
export function prioritizeAssignees(all: string[], frequent: string[]): string[] {
  if (frequent.length === 0) return all;
  const byLower = new Map(all.map((name) => [name.toLowerCase(), name]));
  const head: string[] = [];
  const seen = new Set<string>();
  for (const name of frequent) {
    const key = name.toLowerCase();
    const actual = byLower.get(key);
    if (actual && !seen.has(key)) {
      head.push(actual);
      seen.add(key);
    }
  }
  return [...head, ...all.filter((name) => !seen.has(name.toLowerCase()))];
}

export type CycleSample = {
  points: number | null;
  issueType: string;
  cycleDays: number;
};

export type PercentileBand = {
  p85: number | null;
  p90: number | null;
  count: number;
};

export function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank))];
}

export function cycleTimeBands(samples: CycleSample[]): {
  byPoints: Record<string, PercentileBand>;
  byType: Record<string, PercentileBand>;
} {
  const byPoints = new Map<string, number[]>();
  const byType = new Map<string, number[]>();
  for (const sample of samples) {
    if (sample.points != null) {
      const key = String(sample.points);
      byPoints.set(key, [...(byPoints.get(key) ?? []), sample.cycleDays]);
    }
    const type = sample.issueType || "unknown";
    byType.set(type, [...(byType.get(type) ?? []), sample.cycleDays]);
  }
  return {
    byPoints: Object.fromEntries([...byPoints].map(([key, values]) => [key, band(values)])),
    byType: Object.fromEntries([...byType].map(([key, values]) => [key, band(values)])),
  };
}

function band(values: number[]): PercentileBand {
  return { p85: percentile(values, 85), p90: percentile(values, 90), count: values.length };
}

export type AgingBucket = "0-2" | "3-5" | "6-10" | "11+";

export function agingBucket(ageDays: number): AgingBucket {
  if (ageDays <= 2) return "0-2";
  if (ageDays <= 5) return "3-5";
  if (ageDays <= 10) return "6-10";
  return "11+";
}

export function agingWip(ageDays: number[]): Record<AgingBucket, number> {
  const buckets: Record<AgingBucket, number> = { "0-2": 0, "3-5": 0, "6-10": 0, "11+": 0 };
  for (const age of ageDays) buckets[agingBucket(age)] += 1;
  return buckets;
}

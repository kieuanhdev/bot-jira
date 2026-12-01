/** Pure builders that fold a health-alert cycle's changes into one message each. */

export type HealthCondition = { key: string; title: string; body: string };
export type HealthMessage = { title: string; body: string; eventKey: string };

type RecoveryLabel = { label: string; title: string; body: string };

function recoveryLabel(key: string): RecoveryLabel {
  if (key.startsWith("jira-stale:")) {
    const project = key.slice("jira-stale:".length);
    return {
      label: `Đồng bộ Jira ${project}`,
      title: `Đồng bộ Jira đã phục hồi: ${project}`,
      body: `Dự án ${project} đã đồng bộ thành công trở lại.`,
    };
  }
  if (key.startsWith("jira-failed:")) {
    const project = key.slice("jira-failed:".length);
    return {
      label: `Đồng bộ Jira ${project}`,
      title: `Đồng bộ Jira đã phục hồi: ${project}`,
      body: `Dự án ${project} đã đồng bộ thành công và không còn lỗi.`,
    };
  }
  if (key === "worker-down") {
    return {
      label: "Worker nền",
      title: "Worker đã hoạt động trở lại",
      body: "Tiến trình worker nền đã ghi nhận liveness heartbeat.",
    };
  }
  return { label: key, title: `Đã phục hồi: ${key}`, body: `${key} đã trở lại bình thường.` };
}

/** One message for all conditions newly raised this cycle; null when there are none. */
export function buildAlertMessage(conditions: HealthCondition[], date: string): HealthMessage | null {
  if (conditions.length === 0) return null;
  if (conditions.length === 1) {
    const [c] = conditions;
    return { title: c.title, body: c.body, eventKey: `health:${c.key}:${date}:alert` };
  }
  const keys = conditions.map((c) => c.key).sort();
  return {
    title: `Cảnh báo hệ thống (${conditions.length})`,
    body: conditions.map((c) => `• ${c.title}: ${c.body}`).join("\n"),
    eventKey: `health:alert:${date}:${keys.join(",")}`,
  };
}

/** One message for all keys that cleared this cycle; null when none did. */
export function buildRecoveryMessage(resolvedKeys: string[], date: string): HealthMessage | null {
  if (resolvedKeys.length === 0) return null;
  if (resolvedKeys.length === 1) {
    const [key] = resolvedKeys;
    const { title, body } = recoveryLabel(key);
    return { title, body, eventKey: `health:${key}:${date}:recovered` };
  }
  const keys = [...resolvedKeys].sort();
  const labels = keys.map((key) => recoveryLabel(key).label);
  return {
    title: `Đã phục hồi: ${labels.join(", ")}`,
    body: labels.map((label) => `• ${label}`).join("\n"),
    eventKey: `health:recovered:${date}:${keys.join(",")}`,
  };
}

const ISSUE_KEY = /^[A-Z][A-Z0-9_]*-\d+$/;

/** The typed text as an upper-case Jira issue key, or null when it is not one. */
export function typedIssueKey(text: string): string | null {
  const key = text.trim().toUpperCase();
  return ISSUE_KEY.test(key) ? key : null;
}

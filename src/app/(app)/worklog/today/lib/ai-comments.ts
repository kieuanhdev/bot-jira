type CommentLine = {
  comment: string;
  aiComment: boolean;
  suggestion: { jiraKey: string; suggestedComment: string } | null;
};

/**
 * Put AI descriptions on suggestion lines whose description is still the
 * app's draft, empty, or an earlier AI one; never over text the user typed.
 */
export function applyAiComments<T extends CommentLine>(
  lines: T[],
  comments: Record<string, string>
): { lines: T[]; applied: number } {
  let applied = 0;
  const next = lines.map((line) => {
    const key = line.suggestion?.jiraKey;
    const text = key ? comments[key] : undefined;
    if (!line.suggestion || !text) return line;
    const untouched = line.aiComment || !line.comment.trim() || line.comment === line.suggestion.suggestedComment;
    if (!untouched) return line;
    applied++;
    return { ...line, comment: text, aiComment: true };
  });
  return { lines: next, applied };
}

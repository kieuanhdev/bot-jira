import { pointScale } from "@/lib/env";
import { getPointGuide, pointDurationLabel } from "@/lib/issues/point-guide";

/** M7 — which prompt version produced an estimate; stored per score. */
export const AI_PROMPT_VERSION = "estimate-v3";

// ---------------------------------------------------------------------------
// M7-01 — Normalized estimation input
// ---------------------------------------------------------------------------

export type AiScoreInput = {
  key: string;
  summary: string;
  description: string;
  type?: string;
  priority?: string;
  /**
   * Impact flags collected from labels / description. Drives the rubric so
   * the estimate accounts for cross-platform, schema and testing work.
   */
  impact?: {
    backend?: boolean;
    frontend?: boolean;
    mobile?: boolean;
    migration?: boolean;
    tests?: boolean;
  };
  /** Acceptance criteria, if the description carries them (M7-01). */
  acceptanceCriteria?: string[];
  /** Known dependency issue keys (M7-01). */
  dependencies?: string[];
  /** Historical similar tasks to anchor the estimate (M7-01). */
  similarTasks?: { key: string; points: number; summary: string }[];
};

// ---------------------------------------------------------------------------
// M7-02 — Explainable estimation output
// ---------------------------------------------------------------------------

export type AiScoreOutput = {
  /** Suggested story points (from the configured scale). */
  suggestedPoints: number;
  /** 0..1 — how confident the model is in the suggestion. */
  confidence: number;
  reasoning: string;
  /** Things the task is missing that make the estimate uncertain. */
  missingInformation: string[];
  risks: string[];
  /** Keys of historically similar tasks used as anchors (if any). */
  similarTasks: string[];
};

export type AiReleaseCheckOutput = {
  ready: boolean;
  blockers: { jiraKey: string; reason: string }[];
};

// ---------------------------------------------------------------------------
// Prompt builders
// ---------------------------------------------------------------------------

function impactLine(input: AiScoreInput): string {
  const i = input.impact;
  if (!i) return "unknown";
  const parts = [
    i.backend ? "backend" : null,
    i.frontend ? "frontend" : null,
    i.mobile ? "mobile" : null,
    i.migration ? "db-migration" : null,
    i.tests ? "tests-required" : null,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : "unspecified";
}

function similarTasksLine(input: AiScoreInput): string {
  const t = input.similarTasks;
  if (!t || t.length === 0) return "(none available)";
  return t
    .map((x) => `- ${x.key} [${x.points}pt] ${x.summary}`)
    .join("\n");
}

function scaleReferenceLines(): string {
  return (pointScale as number[])
    .map((p) => {
      const g = getPointGuide(p);
      return g ? `- ${p}: ${g.meaning} (mốc tham chiếu ~${pointDurationLabel(g)})` : null;
    })
    .filter(Boolean)
    .join("\n");
}

export function buildScorePrompt(input: AiScoreInput): string {
  const scale = (pointScale as number[]).join("/");
  const criteria =
    input.acceptanceCriteria?.length
      ? input.acceptanceCriteria.map((c) => `- ${c}`).join("\n")
      : "(not provided)";
  const deps =
    input.dependencies?.length
      ? input.dependencies.join(", ")
      : "(none listed)";

  return `You are an experienced engineering lead estimating story points for a team task.

Available point values: ${scale}. Pick ONE value from that list.

Task:
Key: ${input.key}
Type: ${input.type ?? "unknown"}
Priority: ${input.priority ?? "unknown"}
Summary: ${input.summary}
Description:
${input.description || "(no description)"}

Acceptance criteria:
${criteria}

Known dependencies: ${deps}
Expected impact: ${impactLine(input)}

Historically similar tasks (anchor your estimate to these where they match):
${similarTasksLine(input)}

Point scale reference (relative size, NOT hours):
${scaleReferenceLines()}

Guidance (team standard "Tiêu chí đánh giá Story Point"):
- A story point measures relative size: scope, complexity, uncertainty and risk. Never convert it to a precise number of hours.
- Weigh five things: scope (screens, APIs, rules, states, edge cases); complexity (business logic, architecture, performance, security, data); uncertainty (unclear requirements, new tech, external decisions); dependencies and risk (other teams, third parties, migration, backward compatibility); testing and release (test cases, regression, test data/env, rollout, rollback). Do not add them up mechanically; judge the whole.
- Larger scope, more platforms, or a database migration => higher points.
- When two values both seem right and risk or uncertainty is unresolved, choose the higher one.
- Prefer the similar tasks as anchors; if this task is clearly bigger/smaller, explain why in reasoning.
- If the task is too big or too vague to commit to (would be 13), say so in risks and recommend splitting it.
- If acceptance criteria, scope, impact area or test scope are missing, lower your confidence and list exactly what is missing in missingInformation. Do not invent scope to reach a number.
- Do not raise points to excuse a delay or lower them to look better.

Respond with ONLY a JSON object (no markdown, no code fences, no extra text) with exactly these keys:
{
  "suggestedPoints": <number from the list ${scale}>,
  "confidence": <number between 0 and 1>,
  "reasoning": "<one or two sentences explaining the estimate>",
  "missingInformation": ["<what is missing>", ...],  // may be empty
  "risks": ["<short risk>", ...],  // may be empty
  "similarTasks": ["<jira key from the similar list>", ...]  // may be empty, only keys you actually used
}`;
}

// ---------------------------------------------------------------------------
// Parsers (re-exported from response-parser)
// ---------------------------------------------------------------------------

export { extractJsonObject, parseAiScore, parseReleaseCheck } from "./response-parser";

export function buildReleaseCheckPrompt(
  release: { version: string },
  tasks: { jiraKey: string; summary: string; description: string; priority?: string; status?: string }[]
): string {
  const list = tasks
    .map(
      (t) =>
        `- ${t.jiraKey} [${t.status ?? "?"} | priority ${t.priority ?? "?"}] ${t.summary}`
    )
    .join("\n");
  return `You are a release manager deciding if a release can ship.

Release version: ${release.version}

Tasks in this release:
${list}

Based ONLY on the summaries and priorities above, identify any task that looks like a critical/blocking bug or a risk that would prevent release. 

Respond with ONLY a JSON object (no markdown):
{
  "ready": <boolean>,
  "blockers": [ { "jiraKey": "<one of the keys above>", "reason": "<short reason>" } ]
}

Set ready to false only if there is a genuine blocker. Be conservative.`;
}

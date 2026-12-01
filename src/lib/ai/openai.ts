import { env, hasOpenAiConfig } from "@/lib/env";
import type { LLMProvider } from "./provider";
import {
  buildScorePrompt,
  buildReleaseCheckPrompt,
  parseAiScore,
  parseReleaseCheck,
  withJsonRetry,
  extractOpenAiContent,
  AiUnavailableError,
  AiProviderError,
  type AiScoreInput,
  type AiReleaseCheckOutput,
} from "./provider";

/**
 * OpenAI-compatible LLMProvider. Works with OpenAI, Azure OpenAI (with
 * OPENAI_BASE_URL), and any OpenAI-compatible proxy (vLLM, LM Studio,
 * litellm, etc.). Calls /chat/completions in non-stream mode.
 *
 * estimate() throws AiUnavailableError on failure (M7): no fake estimates are
 * fabricated. releaseCheck() throws on failure so callers can mark the gate
 * `unknown`.
 */
/**
 * Every caller parses the reply as one JSON object, so say so up front: small
 * local models follow a system message far better than a note at the end of
 * a long user prompt.
 */
export const JSON_SYSTEM_PROMPT =
  "You are an assistant inside a Jira task-management tool. Reply with exactly one valid JSON object, shaped as the user message asks. Do not wrap it in markdown fences and do not write anything before or after it. Write the text fields in the language the user message asks for.";

/** Error text of a gateway that does not support `response_format`. */
const JSON_MODE_REJECTED = /response_format|json_object|json mode|guided/i;

export class OpenAIProvider implements LLMProvider {
  readonly name = `openai:${env.openaiModel}`;

  /**
   * Ask for JSON mode (`response_format: json_object`) while the gateway
   * accepts it. Local OpenAI-compatible servers that reject the field turn it
   * off for the rest of the process instead of failing every call.
   */
  private jsonMode = env.aiJsonMode;

  async generate(prompt: string, timeoutMs = env.aiTimeoutMs || 25_000): Promise<string> {
    if (!hasOpenAiConfig()) {
      throw new AiProviderError("OpenAI not configured", {
        provider: this.name,
        retryable: false,
      });
    }

    let res = await this.post(prompt, timeoutMs, this.jsonMode);
    if (!res.ok && this.jsonMode && (res.status === 400 || res.status === 422)) {
      const text = await res.text().catch(() => "");
      if (!JSON_MODE_REJECTED.test(text)) throw this.httpError(res.status, text);
      this.jsonMode = false;
      res = await this.post(prompt, timeoutMs, false);
    }

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw this.httpError(res.status, text);
    }

    let data: unknown;
    try {
      data = await res.json();
    } catch (err) {
      throw new AiProviderError("OpenAI returned invalid JSON", {
        provider: this.name,
        retryable: true,
        cause: err,
      });
    }

    return extractOpenAiContent(data);
  }

  private async post(prompt: string, timeoutMs: number, jsonMode: boolean): Promise<Response> {
    const url = `${env.openaiBaseUrl.replace(/\/$/, "")}/chat/completions`;
    try {
      return await fetch(url, {
        method: "POST",
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${env.openaiApiKey}`,
        },
        body: JSON.stringify({
          model: env.openaiModel,
          stream: false,
          temperature: env.aiTemperature,
          max_tokens: env.aiMaxTokens,
          ...(jsonMode ? { response_format: { type: "json_object" } } : {}),
          messages: [
            { role: "system", content: JSON_SYSTEM_PROMPT },
            { role: "user", content: prompt },
          ],
        }),
      });
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err);
      throw new AiProviderError(`OpenAI request failed: ${rawMsg}`, {
        provider: this.name,
        retryable: true,
        cause: err,
      });
    }
  }

  private httpError(status: number, text: string): AiProviderError {
    const isRetryable = status === 429 || (status >= 500 && status < 600);
    return new AiProviderError(`OpenAI ${status}: ${text.slice(0, 200)}`, {
      provider: this.name,
      status,
      retryable: isRetryable,
    });
  }

  async estimate(input: AiScoreInput) {
    try {
      // 2 tries × 25s (or AI_TIMEOUT_MS) = ~50s, under Cloudflare's 100s timeout.
      return await withJsonRetry(
        () => this.generate(buildScorePrompt(input)),
        parseAiScore,
        2
      );
    } catch (e) {
      const rawMsg = e instanceof Error ? e.message : "AI estimate failed";
      throw new AiUnavailableError(rawMsg, { provider: this.name, cause: e });
    }
  }

  async releaseCheck(
    release: { version: string },
    tasks: {
      jiraKey: string;
      summary: string;
      description: string;
      priority?: string;
      status?: string;
    }[]
  ): Promise<AiReleaseCheckOutput> {
    const keys = tasks.map((t) => t.jiraKey);
    return withJsonRetry(
      () => this.generate(buildReleaseCheckPrompt(release, tasks)),
      (raw) => parseReleaseCheck(raw, keys),
      3
    );
  }
}

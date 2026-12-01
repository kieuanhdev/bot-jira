import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { JSON_SYSTEM_PROMPT, OpenAIProvider } from "./openai";
import { createProvider } from "./index";
import { AiProviderError, AiUnavailableError, isAiUnavailable } from "./errors";
import { env } from "@/lib/env";

const mockFetch = vi.fn();
const originalFetch = globalThis.fetch;

describe("AI Providers & Boundary", () => {
  beforeEach(() => {
    globalThis.fetch = mockFetch;
    mockFetch.mockReset();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  describe("OpenAIProvider", () => {
    it("has expected provider name formatted with model", () => {
      const provider = new OpenAIProvider();
      expect(provider.name).toBe(`openai:${env.openaiModel}`);
    });

    it("successfully generates estimate from valid completion", async () => {
      const provider = new OpenAIProvider();
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  suggestedPoints: 5,
                  confidence: 0.85,
                  reasoning: "Medium complexity",
                  missingInformation: [],
                  risks: [],
                  similarTasks: [],
                }),
              },
            },
          ],
        }),
      });

      const res = await provider.estimate({
        key: "PROJ-10",
        summary: "Build authentication flow",
        description: "Standard OAuth",
      });

      expect(res.suggestedPoints).toBe(5);
      expect(res.confidence).toBe(0.85);
      expect(res.reasoning).toBe("Medium complexity");
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it("sends a JSON system message and asks for JSON mode", async () => {
      const provider = new OpenAIProvider();
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ choices: [{ message: { content: "{\"a\":1}" } }] }),
      });

      await provider.generate("prompt");

      const body = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(body.response_format).toEqual({ type: "json_object" });
      expect(body.messages).toEqual([
        { role: "system", content: JSON_SYSTEM_PROMPT },
        { role: "user", content: "prompt" },
      ]);
    });

    it("drops JSON mode for good when the gateway rejects response_format", async () => {
      const provider = new OpenAIProvider();
      const ok = { ok: true, json: async () => ({ choices: [{ message: { content: "{}" } }] }) };
      mockFetch
        .mockResolvedValueOnce({ ok: false, status: 400, text: async () => "Unsupported parameter: response_format" })
        .mockResolvedValueOnce(ok)
        .mockResolvedValueOnce(ok);

      await expect(provider.generate("p1")).resolves.toBe("{}");
      await provider.generate("p2");

      const bodies = mockFetch.mock.calls.map((call) => JSON.parse(call[1].body));
      expect(bodies[0].response_format).toBeDefined();
      expect(bodies[1].response_format).toBeUndefined();
      expect(bodies[2].response_format).toBeUndefined();
    });

    it("does not retry an unrelated 400 without JSON mode", async () => {
      const provider = new OpenAIProvider();
      mockFetch.mockResolvedValueOnce({ ok: false, status: 400, text: async () => "context length exceeded" });

      await expect(provider.generate("p")).rejects.toThrow("OpenAI 400: context length exceeded");
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it("successfully runs releaseCheck with advisory blockers", async () => {
      const provider = new OpenAIProvider();
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  ready: false,
                  blockers: [{ jiraKey: "PROJ-10", reason: "Critical defect" }],
                }),
              },
            },
          ],
        }),
      });

      const res = await provider.releaseCheck({ version: "1.2.0" }, [
        { jiraKey: "PROJ-10", summary: "Auth", description: "oauth" },
      ]);

      expect(res.ready).toBe(false);
      expect(res.blockers).toEqual([{ jiraKey: "PROJ-10", reason: "Critical defect" }]);
    });

    it("wraps unconfigured error into AiUnavailableError on estimate", async () => {
      const originalKey = env.openaiApiKey;
      try {
        (env as { openaiApiKey: string }).openaiApiKey = "";
        const provider = new OpenAIProvider();
        await expect(
          provider.estimate({ key: "PROJ-1", summary: "x", description: "y" })
        ).rejects.toThrow(AiUnavailableError);
      } finally {
        (env as { openaiApiKey: string }).openaiApiKey = originalKey;
      }
    });

    it("scrubs OpenAI API key from error message when upstream leaks it", async () => {
      const provider = new OpenAIProvider();
      mockFetch.mockResolvedValue({
        ok: false,
        status: 401,
        text: async () =>
          "Unauthorized: invalid api key sk-1234567890abcdef1234567890 for project",
      });

      try {
        await provider.estimate({ key: "PROJ-1", summary: "x", description: "y" });
        expect.unreachable("should have thrown");
      } catch (err: unknown) {
        expect(err).toBeInstanceOf(AiUnavailableError);
        const msg = (err as Error).message;
        expect(msg).not.toContain("sk-1234567890abcdef1234567890");
        expect(msg).toContain("sk-[REDACTED]");
      }
    });

    it("throws AiUnavailableError when response content is empty", async () => {
      const provider = new OpenAIProvider();
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({
          choices: [{ message: { content: "" } }],
        }),
      });

      await expect(
        provider.estimate({ key: "PROJ-1", summary: "x", description: "y" })
      ).rejects.toThrow("OpenAI returned empty response");
    });

    it("throws AiUnavailableError on network failure after 2 retries", async () => {
      const provider = new OpenAIProvider();
      mockFetch.mockRejectedValue(new Error("Network timeout after 25s"));

      await expect(
        provider.estimate({ key: "PROJ-1", summary: "x", description: "y" })
      ).rejects.toThrow("OpenAI request failed: Network timeout after 25s");
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });
  });

  describe("createProvider factory", () => {
    it("creates OpenAIProvider by default or when llmProvider is openai", () => {
      const orig = env.llmProvider;
      try {
        (env as { llmProvider: string }).llmProvider = "openai";
        const p1 = createProvider();
        expect(p1).toBeInstanceOf(OpenAIProvider);

        (env as { llmProvider: string }).llmProvider = "unknown-vendor";
        const p2 = createProvider();
        expect(p2).toBeInstanceOf(OpenAIProvider);
      } finally {
        (env as { llmProvider: string }).llmProvider = orig;
      }
    });
  });

  describe("isAiUnavailable helper", () => {
    it("returns true for AiUnavailableError instances", () => {
      expect(isAiUnavailable(new AiUnavailableError())).toBe(true);
      const namedErr = new Error("Custom");
      namedErr.name = "AiUnavailableError";
      expect(isAiUnavailable(namedErr)).toBe(true);
    });

    it("returns false for other errors", () => {
      expect(isAiUnavailable(new Error("Other error"))).toBe(false);
      expect(isAiUnavailable(new AiProviderError("Provider error"))).toBe(false);
      expect(isAiUnavailable(null)).toBe(false);
      expect(isAiUnavailable("string error")).toBe(false);
    });
  });
});

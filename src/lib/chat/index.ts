/**
 * M6-01 — Vendor-neutral chat provider contract (ADR-005).
 *
 * The domain layer only depends on `ChatProvider` and `ChatPayload`; it never
 * talks to a specific vendor. A concrete adapter (see `./discord.ts`) is
 * selected at runtime by `env.chatProvider`. Adding Slack or Teams later means
 * implementing this interface, not touching notification logic.
 *
 * Chat is outbound only: alerts and personal notifications. There are no
 * inbound chat commands.
 */

export type ChatProviderName = "discord" | "slack" | "teams";

/** A single piece of structured content to render in chat. */
export type ChatBlock =
  | { kind: "text"; text: string; mention?: string }
  | { kind: "fields"; fields: { label: string; value: string; inline?: boolean }[] }
  | { kind: "divider" }
  | { kind: "link"; label: string; url: string };

export type ChatMessagePayload = {
  /** Plain fallback text shown when blocks are not supported. */
  text: string;
  blocks?: ChatBlock[];
  /** Optional deep-link into the web app, surfaced as an action button when supported. */
  url?: string;
  /** Semantic emphasis used by rich-chat adapters. */
  tone?: "info" | "success" | "warning" | "danger";
  /** Short provenance shown below rich messages. */
  footer?: string;
};

export type ChatProvider = {
  readonly name: ChatProviderName;
  /** Send a rendered message to a channel and return the new message id. */
  send(channelId: string, payload: ChatMessagePayload): Promise<string>;
};

/**
 * Resolve the active ChatProvider from the environment. Returns null when no
 * chat provider is configured, so callers can no-op outbound delivery instead
 * of crashing.
 */
export async function getChatProvider(): Promise<ChatProvider | null> {
  const { env } = await import("@/lib/env");
  switch (env.chatProvider) {
    case "discord": {
      const { hasDiscordConfig } = await import("./discord");
      if (!hasDiscordConfig()) return null;
      const { discordProvider } = await import("./discord");
      return discordProvider;
    }
    default:
      return null;
  }
}

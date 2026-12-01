import { beforeEach, describe, expect, it, vi } from "vitest";

const tx = vi.hoisted(() => ({
  discordIntegration: {
    findFirst: vi.fn(),
    upsert: vi.fn(),
  },
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    $transaction: vi.fn(async (fn: (client: typeof tx) => unknown) => fn(tx)),
  },
}));
vi.mock("@/lib/crypto", () => ({ encrypt: (value: string) => `enc:${value}`, safeDecrypt: (value: string | null) => value }));

import { saveDiscordIntegration } from "./discord-integration";

const DISCORD_ID = "123456789012345678";

beforeEach(() => {
  vi.clearAllMocks();
  tx.discordIntegration.findFirst.mockResolvedValue(null);
  tx.discordIntegration.upsert.mockImplementation(async (args: { create: unknown }) => args.create);
});

describe("saveDiscordIntegration", () => {
  it("saves a Discord user ID that no other account uses", async () => {
    await saveDiscordIntegration({ userId: "u1", destinationType: "user_id", discordUserId: DISCORD_ID });

    expect(tx.discordIntegration.findFirst).toHaveBeenCalledWith({
      where: { discordUserId: DISCORD_ID, userId: { not: "u1" } },
      select: { userId: true },
    });
    expect(tx.discordIntegration.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ userId: "u1", destinationType: "user_id", discordUserId: DISCORD_ID }),
      })
    );
  });

  it("rejects a Discord user ID already used by another account", async () => {
    tx.discordIntegration.findFirst.mockResolvedValue({ userId: "u2" });

    await expect(
      saveDiscordIntegration({ userId: "u1", destinationType: "user_id", discordUserId: DISCORD_ID })
    ).rejects.toThrow("already linked to another account");
    expect(tx.discordIntegration.upsert).not.toHaveBeenCalled();
  });

  it("does not check ownership for a webhook destination", async () => {
    await saveDiscordIntegration({
      userId: "u1",
      destinationType: "webhook",
      webhookUrl: "https://discord.com/api/webhooks/123/abc",
    });

    expect(tx.discordIntegration.findFirst).not.toHaveBeenCalled();
    expect(tx.discordIntegration.upsert).toHaveBeenCalled();
  });
});

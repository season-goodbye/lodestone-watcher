import { describe, expect, it, vi } from "vitest";
import type { BlogEntry } from "../../../src/domain/blogEntry.js";
import type { Member } from "../../../src/domain/member.js";
import { buildEmbed } from "../../../src/infrastructure/discord/embedBuilder.js";
import { DiscordWebhookError, DiscordWebhookNotifier } from "../../../src/infrastructure/discord/webhookNotifier.js";

const WEBHOOK_URL = "https://discord.com/api/webhooks/123/secret-token";

const member: Member = {
  characterId: "10000001",
  name: "Member01 Example",
  characterUrl: "https://jp.finalfantasyxiv.com/lodestone/character/10000001/",
  blogListUrl: "https://jp.finalfantasyxiv.com/lodestone/character/10000001/blog/",
  avatarUrl: "https://img2.finalfantasyxiv.com/f/dummy_face_01.jpg",
};

const entry: BlogEntry = {
  entryId: "5000000",
  title: "Diary Title 1",
  url: "https://jp.finalfantasyxiv.com/lodestone/character/10000001/blog/5000000/",
  postedAt: 1767225600,
};

describe("buildEmbed", () => {
  it("キャラ・タイトル・日記 URL・投稿日時を Embed にする", () => {
    expect(buildEmbed(member, entry)).toEqual({
      author: {
        name: "Member01 Example",
        url: "https://jp.finalfantasyxiv.com/lodestone/character/10000001/",
        icon_url: "https://img2.finalfantasyxiv.com/f/dummy_face_01.jpg",
      },
      title: "Diary Title 1",
      url: entry.url,
      description: entry.url,
      timestamp: "2026-01-01T00:00:00.000Z",
    });
  });

  it("サムネイルがあれば thumbnail に設定し、なければ付けない", () => {
    const thumbnailUrl = "https://lds-img.finalfantasyxiv.com/accimg2/dummy/thumb_1_110_110.jpg";
    expect(buildEmbed(member, { ...entry, thumbnailUrl }).thumbnail).toEqual({ url: thumbnailUrl });

    // 送信する JSON にキー自体が含まれない
    expect(JSON.parse(JSON.stringify(buildEmbed(member, entry)))).not.toHaveProperty("thumbnail");
  });

  it("タイトルが空なら (無題)", () => {
    expect(buildEmbed(member, { ...entry, title: "" }).title).toBe("(無題)");
  });

  it("タイトルは256文字に切り詰める", () => {
    const title = buildEmbed(member, { ...entry, title: "あ".repeat(300) }).title ?? "";
    expect([...title]).toHaveLength(256);
    expect(title.endsWith("…")).toBe(true);
  });
});

function setup(responses: Response[], maxRetries?: number) {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => {
    const response = responses.shift();
    if (response === undefined) throw new Error("no more responses");
    return response;
  });
  const sleep = vi.fn(async (_ms: number) => {});
  const notifier = new DiscordWebhookNotifier({
    webhookUrl: WEBHOOK_URL,
    fetch: fetch as unknown as typeof globalThis.fetch,
    sleep,
    maxRetries,
  });
  return { notifier, fetch, sleep };
}

const rateLimited = (body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status: 429, headers });

describe("DiscordWebhookNotifier", () => {
  it("キャラ名入りの本文と記事ごとの Embed を1メッセージにまとめて POST し、メンションを無効にする", async () => {
    const { notifier, fetch } = setup([new Response(null, { status: 204 })]);
    const second = { ...entry, entryId: "5000001", title: "Diary Title 2" };

    await notifier.notifyNewEntries(member, [entry, second]);

    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe(WEBHOOK_URL);
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({
      content: "Member01 Example さんの日記を見つけたよ！",
      embeds: [buildEmbed(member, entry), buildEmbed(member, second)],
      allowed_mentions: { parse: [] },
    });
  });

  it("記事が0件なら何も送らない", async () => {
    const { notifier, fetch } = setup([]);

    await notifier.notifyNewEntries(member, []);

    expect(fetch).not.toHaveBeenCalled();
  });

  it("429 なら本文の retry_after だけ待ってリトライする", async () => {
    const { notifier, fetch, sleep } = setup([rateLimited({ retry_after: 1.25 }), new Response(null, { status: 204 })]);

    await notifier.notifyNewEntries(member, [entry]);

    expect(sleep).toHaveBeenCalledWith(1250);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("本文に retry_after がなければ Retry-After ヘッダーを使う", async () => {
    const { notifier, sleep } = setup([rateLimited({}, { "Retry-After": "2" }), new Response(null, { status: 204 })]);

    await notifier.notifyNewEntries(member, [entry]);

    expect(sleep).toHaveBeenCalledWith(2000);
  });

  it("429 がリトライ上限を超えたら DiscordWebhookError", async () => {
    const { notifier, fetch } = setup([rateLimited({ retry_after: 1 }), rateLimited({ retry_after: 1 })], 1);

    await expect(notifier.notifyNewEntries(member, [entry])).rejects.toThrow(DiscordWebhookError);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("エラーメッセージに含めるレスポンスの本文は切り詰める", async () => {
    const { notifier } = setup([new Response("x".repeat(1000), { status: 400 })]);

    const error = await notifier.notifyNewEntries(member, [entry]).catch((e: unknown) => e);

    expect((error as Error).message).toBe(`Discord webhook responded with HTTP 400: ${"x".repeat(500)}…`);
    expect(error).toMatchObject({ responseBody: "x".repeat(1000) });
  });

  it("429 の待ち時間が60秒を超えるなら待たずに DiscordWebhookError", async () => {
    const { notifier, fetch, sleep } = setup([rateLimited({ retry_after: 60.5 })]);

    await expect(notifier.notifyNewEntries(member, [entry])).rejects.toThrow(DiscordWebhookError);
    expect(sleep).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("429 の待ち時間がちょうど60秒なら待ってリトライする", async () => {
    const { notifier, sleep } = setup([rateLimited({ retry_after: 60 }), new Response(null, { status: 204 })]);

    await notifier.notifyNewEntries(member, [entry]);

    expect(sleep).toHaveBeenCalledWith(60_000);
  });

  it("429 以外のエラーはリトライせず DiscordWebhookError（URL はメッセージに含めない）", async () => {
    const { notifier, fetch } = setup([new Response('{"message": "Unknown Webhook"}', { status: 404 })]);

    const error = await notifier.notifyNewEntries(member, [entry]).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(DiscordWebhookError);
    expect(error).toMatchObject({ status: 404 });
    // 原因が分かるようレスポンスの本文は含めるが、URL（秘密情報）は含めない
    expect(String((error as Error).message)).toContain("Unknown Webhook");
    expect(String((error as Error).message)).not.toContain("secret-token");
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

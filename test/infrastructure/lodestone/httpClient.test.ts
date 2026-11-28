import { describe, expect, it, vi } from "vitest";
import {
  LodestoneHttpClient,
  LodestoneHttpError,
} from "../../../src/infrastructure/lodestone/httpClient.js";

function setup(responses: Response[]) {
  let clock = 0;
  const sleep = vi.fn(async (ms: number) => {
    clock += ms;
  });
  const fetch = vi.fn(async () => {
    const response = responses.shift();
    if (response === undefined) throw new Error("no more responses");
    return response;
  });
  const client = new LodestoneHttpClient({
    intervalMs: 1500,
    fetch,
    sleep,
    now: () => clock,
  });
  return {
    client,
    fetch,
    sleep,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

describe("LodestoneHttpClient", () => {
  it("HTML を返す", async () => {
    const { client, fetch } = setup([new Response("<html></html>")]);

    await expect(client.getHtml("https://example.com/a")).resolves.toBe("<html></html>");
    expect(fetch).toHaveBeenCalledWith(
      "https://example.com/a",
      expect.objectContaining({
        headers: expect.objectContaining({ "User-Agent": "lodestone-watcher/0.1" }),
      }),
    );
  });

  it("初回は待たず、2回目以降はリクエスト間隔の残りだけ待つ", async () => {
    const { client, sleep, advance } = setup([
      new Response("1"),
      new Response("2"),
      new Response("3"),
    ]);

    await client.getHtml("https://example.com/1");
    expect(sleep).not.toHaveBeenCalled();

    advance(500);
    await client.getHtml("https://example.com/2");
    expect(sleep).toHaveBeenLastCalledWith(1000);

    advance(2000);
    await client.getHtml("https://example.com/3");
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it("2xx 以外なら LodestoneHttpError", async () => {
    const { client } = setup([new Response("maintenance", { status: 503 })]);

    const error = await client.getHtml("https://example.com/a").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LodestoneHttpError);
    expect(error).toMatchObject({ status: 503, url: "https://example.com/a", body: "maintenance" });
    // 本文はメッセージ（＝ログ）に含めない
    expect((error as Error).message).not.toContain("maintenance");
  });

  it("失敗したリクエストもリクエスト間隔の対象にする", async () => {
    const { client, sleep } = setup([new Response("", { status: 404 }), new Response("ok")]);

    await client.getHtml("https://example.com/1").catch(() => {});
    await client.getHtml("https://example.com/2");
    expect(sleep).toHaveBeenCalledWith(1500);
  });
});

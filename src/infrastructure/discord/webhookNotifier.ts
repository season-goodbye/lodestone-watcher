import type { RESTPostAPIWebhookWithTokenJSONBody, RESTRateLimit } from "discord-api-types/v10";
import type { Notifier } from "../../application/ports.js";
import type { BlogEntry } from "../../domain/blogEntry.js";
import type { Member } from "../../domain/member.js";
import { buildEmbed } from "./embedBuilder.js";

export type DiscordWebhookNotifierOptions = {
  webhookUrl: string;
  /** 429 を受けたときの最大リトライ回数 */
  maxRetries?: number;
  timeoutMs?: number;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
};

/**
 * Discord Webhook がエラーを返した。
 * Webhook URL は秘密情報のため、メッセージには含めない。
 */
export class DiscordWebhookError extends Error {
  override readonly name = "DiscordWebhookError";

  constructor(
    readonly status: number,
    readonly responseBody: string,
  ) {
    super(`Discord webhook responded with HTTP ${status}`);
  }
}

const DEFAULT_MAX_RETRIES = 3;
const DEFAULT_TIMEOUT_MS = 10_000;
/** retry_after が取れなかったときの待ち時間 */
const FALLBACK_RETRY_AFTER_MS = 1_000;

export class DiscordWebhookNotifier implements Notifier {
  private readonly fetch: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly options: DiscordWebhookNotifierOptions) {
    this.fetch = options.fetch ?? globalThis.fetch;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  /**
   * 1メッセージに記事ごとの Embed を並べて送る（全件届くか、まったく届かないか）
   * cf. https://docs.discord.com/developers/resources/message
   */
  async notifyNewEntries(member: Member, entries: readonly BlogEntry[]): Promise<void> {
    if (entries.length === 0) {
      return;
    }
    const body = JSON.stringify({
      content: `${member.name} さんの日記を見つけたよ！`,
      embeds: entries.map((entry) => buildEmbed(member, entry)),
      // 日記タイトルなどに含まれる @everyone 等でメンションが飛ばないようにする
      allowed_mentions: { parse: [] },
    } satisfies RESTPostAPIWebhookWithTokenJSONBody);
    const maxRetries = this.options.maxRetries ?? DEFAULT_MAX_RETRIES;

    for (let attempt = 0; ; attempt++) {
      const response = await this.fetch(this.options.webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        signal: AbortSignal.timeout(this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
      });
      if (response.ok) {
        await response.body?.cancel();
        return;
      }
      const responseBody = await response.text();
      if (response.status !== 429 || attempt >= maxRetries) {
        throw new DiscordWebhookError(response.status, responseBody);
      }
      await this.sleep(retryAfterMs(response, responseBody));
    }
  }
}

/** 429 の待ち時間を、本文の retry_after（秒）→ Retry-After ヘッダー（秒）の順で取得する */
function retryAfterMs(response: Response, responseBody: string): number {
  const fromBody = parseRetryAfterFromBody(responseBody);
  if (fromBody !== undefined) {
    return Math.ceil(fromBody * 1000);
  }
  const fromHeader = Number(response.headers.get("Retry-After"));
  if (Number.isFinite(fromHeader) && fromHeader > 0) {
    return Math.ceil(fromHeader * 1000);
  }
  return FALLBACK_RETRY_AFTER_MS;
}

function parseRetryAfterFromBody(responseBody: string): number | undefined {
  try {
    // 外部からの入力のため、型は Partial として扱い値を検証する
    const parsed = JSON.parse(responseBody) as Partial<RESTRateLimit> | null;
    const value = parsed?.retry_after;
    if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
      return value;
    }
  } catch {
    // JSON でなければヘッダーにフォールバックする
  }
  return undefined;
}

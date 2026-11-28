export type LodestoneHttpClientOptions = {
  /** リクエスト開始の最小間隔（ミリ秒） */
  intervalMs: number;
  timeoutMs?: number;
  userAgent?: string;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  /** 現在時刻（ミリ秒）。テスト用 */
  now?: () => number;
};

/** Lodestone が 2xx 以外を返した（メンテナンス中・404・非公開ページの 403 など） */
export class LodestoneHttpError extends Error {
  override readonly name = "LodestoneHttpError";

  constructor(
    readonly url: string,
    readonly status: number,
    /** エラーページの HTML（エラーの種類の判別用。ログには出さない） */
    readonly body: string,
  ) {
    super(`Lodestone responded with HTTP ${status}: ${url}`);
  }
}

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_USER_AGENT = "lodestone-watcher/0.1";

/**
 * Lodestone の HTML を取得する HTTP クライアント。
 * 負荷をかけないよう、リクエストの開始間隔を `intervalMs` 以上あける。
 * メンテナンス時のレスポンスは未確認のため、2xx 以外はすべて失敗として扱う。
 */
export class LodestoneHttpClient {
  private readonly fetch: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private lastRequestAt: number | undefined;

  constructor(private readonly options: LodestoneHttpClientOptions) {
    this.fetch = options.fetch ?? globalThis.fetch;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.now = options.now ?? Date.now;
  }

  async getHtml(url: string): Promise<string> {
    await this.waitForInterval();
    this.lastRequestAt = this.now();

    const response = await this.fetch(url, {
      headers: {
        "User-Agent": this.options.userAgent ?? DEFAULT_USER_AGENT,
        Accept: "text/html",
      },
      signal: AbortSignal.timeout(this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    });
    if (!response.ok) {
      // エラーページの内容で種類を判別できるよう本文も渡す
      throw new LodestoneHttpError(url, response.status, await response.text());
    }
    return response.text();
  }

  private async waitForInterval(): Promise<void> {
    if (this.lastRequestAt === undefined) {
      return;
    }
    const elapsed = this.now() - this.lastRequestAt;
    const remaining = this.options.intervalMs - elapsed;
    if (remaining > 0) {
      await this.sleep(remaining);
    }
  }
}

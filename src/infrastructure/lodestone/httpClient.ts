export type LodestoneHttpClientOptions = {
  /** Minimum interval between request starts (milliseconds) */
  intervalMs: number;
  timeoutMs?: number;
  userAgent?: string;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  /** Current time (milliseconds). For tests. */
  now?: () => number;
};

/** Lodestone returned a non-2xx response (maintenance, 404, 403 for private pages, etc.) */
export class LodestoneHttpError extends Error {
  override readonly name = "LodestoneHttpError";

  constructor(
    readonly url: string,
    readonly status: number,
    /** HTML of the error page (used to identify the error type; never logged) */
    readonly body: string,
  ) {
    super(`Lodestone responded with HTTP ${status}: ${url}`);
  }
}

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_USER_AGENT = "lodestone-watcher/0.1";

/**
 * HTTP client that fetches HTML from Lodestone.
 * Keeps at least `intervalMs` between request starts to avoid putting load on the site.
 * The maintenance response is unverified, so every non-2xx response is treated as a failure.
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

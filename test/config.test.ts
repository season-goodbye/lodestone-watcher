import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "../src/config.js";

const WEBHOOK_URL = "https://discord.com/api/webhooks/123/secret-token";

const requiredEnv = {
  CWLS_ID: "0123456789abcdef0123456789abcdef01234567",
  DISCORD_WEBHOOK_URL: WEBHOOK_URL,
  STATE_BUCKET: "my-bucket",
};

describe("loadConfig", () => {
  it("必須値だけならデフォルト値で補う", () => {
    expect(loadConfig(requiredEnv)).toEqual({
      cwlsId: requiredEnv.CWLS_ID,
      discordWebhookUrl: WEBHOOK_URL,
      stateBucket: "my-bucket",
      stateObject: "lodestone-watcher/state.json",
      lodestoneBaseUrl: "https://jp.finalfantasyxiv.com",
      requestIntervalMs: 1500,
      maxNotificationsPerMember: 5,
      logLevel: "info",
    });
  });

  it("任意値を読み込む", () => {
    const config = loadConfig({
      ...requiredEnv,
      STATE_OBJECT: "lodestone-watcher/local/state.json",
      LODESTONE_BASE_URL: "https://na.finalfantasyxiv.com",
      REQUEST_INTERVAL_MS: "3000",
      MAX_NOTIFICATIONS_PER_MEMBER: "2",
      LOG_LEVEL: "debug",
    });

    expect(config).toMatchObject({
      stateObject: "lodestone-watcher/local/state.json",
      lodestoneBaseUrl: "https://na.finalfantasyxiv.com",
      requestIntervalMs: 3000,
      maxNotificationsPerMember: 2,
      logLevel: "debug",
    });
  });

  it("空文字は未設定として扱う", () => {
    const config = loadConfig({ ...requiredEnv, STATE_OBJECT: "", REQUEST_INTERVAL_MS: "" });
    expect(config).toMatchObject({
      stateObject: "lodestone-watcher/state.json",
      requestIntervalMs: 1500,
    });
  });

  it("必須値がなければ変数名を含む ConfigError", () => {
    expect(() => loadConfig({ ...requiredEnv, CWLS_ID: "" })).toThrow(ConfigError);
    expect(() => loadConfig({ ...requiredEnv, STATE_BUCKET: "  " })).toThrow(ConfigError);
    expect(() => loadConfig({ STATE_BUCKET: "my-bucket" })).toThrow(/CWLS_ID: required.*DISCORD_WEBHOOK_URL: required/);
  });

  it("不正な値は ConfigError", () => {
    for (const env of [
      { REQUEST_INTERVAL_MS: "abc" },
      { REQUEST_INTERVAL_MS: "0" },
      { MAX_NOTIFICATIONS_PER_MEMBER: "1.5" },
      { MAX_NOTIFICATIONS_PER_MEMBER: "11" },
      { LOG_LEVEL: "verbose" },
      { LODESTONE_BASE_URL: "not a url" },
      { DISCORD_WEBHOOK_URL: "http://discord.com/api/webhooks/123/secret-token" },
    ]) {
      expect(() => loadConfig({ ...requiredEnv, ...env })).toThrow(ConfigError);
    }
  });

  it("エラーメッセージに Webhook URL を含めない", () => {
    const insecure = "http://discord.com/api/webhooks/123/secret-token";
    expect(() => loadConfig({ ...requiredEnv, DISCORD_WEBHOOK_URL: insecure })).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining("secret-token") }),
    );
  });
});

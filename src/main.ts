import { parseArgs } from "node:util";
import { Storage } from "@google-cloud/storage";
import { watchBlogUpdates } from "./application/watchBlogUpdates.js";
import { loadConfig } from "./config.js";
import { DiscordWebhookNotifier } from "./infrastructure/discord/webhookNotifier.js";
import { LodestoneHttpClient } from "./infrastructure/lodestone/httpClient.js";
import { HttpLodestoneClient } from "./infrastructure/lodestone/lodestoneClient.js";
import { JsonLogger } from "./infrastructure/logger.js";
import { GcsStateRepository } from "./infrastructure/storage/gcsStateRepository.js";
import { SkipSaveStateRepository } from "./infrastructure/storage/skipSaveStateRepository.js";

/**
 * コマンドライン引数。
 * - `--skip-save`: 状態を保存しない（ローカルで同じ状態から繰り返し検証する用）
 */
function parseCliOptions(): { skipSave: boolean } {
  const { values } = parseArgs({
    options: { "skip-save": { type: "boolean", default: false } },
  });
  return { skipSave: values["skip-save"] };
}

/**
 * Cloud Run Jobs のエントリポイント。
 * 終了コード: 正常終了 0 / 異常終了・通知に失敗したメンバーあり 1
 */
async function main(): Promise<number> {
  let config: ReturnType<typeof loadConfig>;
  let skipSave: boolean;
  try {
    ({ skipSave } = parseCliOptions());
    config = loadConfig(process.env);
  } catch (error) {
    new JsonLogger("info").error("Invalid arguments or config", { error });
    return 1;
  }

  const logger = new JsonLogger(config.logLevel);
  const gcsStateRepository = new GcsStateRepository(new Storage().bucket(config.stateBucket), config.stateObject);
  const deps = {
    lodestone: new HttpLodestoneClient(new LodestoneHttpClient({ intervalMs: config.requestIntervalMs }), config.lodestoneBaseUrl),
    notifier: new DiscordWebhookNotifier({ webhookUrl: config.discordWebhookUrl }),
    stateRepository: skipSave ? new SkipSaveStateRepository(gcsStateRepository, logger) : gcsStateRepository,
    logger,
    now: () => new Date(),
  };

  try {
    const result = await watchBlogUpdates(deps, {
      cwlsId: config.cwlsId,
      maxNotificationsPerMember: config.maxNotificationsPerMember,
    });
    if (result.notificationFailedMemberCount > 0) {
      logger.error("Finished with notification failures", { ...result });
      return 1;
    }
    logger.info("Finished", { ...result });
    return 0;
  } catch (error) {
    logger.error("Aborted", { error });
    return 1;
  }
}

// process.exit() はログの書き出し前に終了しうるため exitCode で返す
process.exitCode = await main();

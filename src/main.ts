import { parseArgs } from "node:util";
import { Storage } from "@google-cloud/storage";
import { getLogger, runWithContext } from "./application/context.js";
import { type WatchBlogUpdatesDeps, type WatchBlogUpdatesOptions, watchBlogUpdates } from "./application/watchBlogUpdates.js";
import { type Config, loadConfig } from "./config.js";
import { DiscordWebhookNotifier } from "./infrastructure/discord/webhookNotifier.js";
import { LodestoneHttpClient } from "./infrastructure/lodestone/httpClient.js";
import { HttpLodestoneClient } from "./infrastructure/lodestone/lodestoneClient.js";
import { JsonLogger } from "./infrastructure/logger.js";
import { GcsStateRepository } from "./infrastructure/storage/gcsStateRepository.js";
import { SkipSaveStateRepository } from "./infrastructure/storage/skipSaveStateRepository.js";

/**
 * Command line options.
 * - `--skip-save`: Do not save the state (for repeated local verification from the same state)
 */
function parseCliOptions(): { skipSave: boolean } {
  const { values } = parseArgs({
    options: { "skip-save": { type: "boolean", default: false } },
  });
  return { skipSave: values["skip-save"] };
}

/**
 * Entry point for Cloud Run Jobs.
 * Exit code: 0 on success / 1 on abort or when notifications failed for some members
 */
async function main(): Promise<number> {
  let config: Config;
  let skipSave: boolean;
  try {
    ({ skipSave } = parseCliOptions());
    config = loadConfig(process.env);
  } catch (error) {
    new JsonLogger("info").error("Invalid arguments or config", { error });
    return 1;
  }

  const logger = new JsonLogger(config.logLevel);
  const lodestone = new HttpLodestoneClient(new LodestoneHttpClient({ intervalMs: config.requestIntervalMs }), config.lodestoneBaseUrl);
  const notifier = new DiscordWebhookNotifier({ webhookUrl: config.discordWebhookUrl });
  const gcsStateRepository = new GcsStateRepository(new Storage().bucket(config.stateBucket), config.stateObject);

  const deps = {
    lodestone,
    notifier,
    stateRepository: skipSave ? new SkipSaveStateRepository(gcsStateRepository) : gcsStateRepository,
  };
  const options = { cwlsId: config.cwlsId, maxNotificationsPerMember: config.maxNotificationsPerMember };

  return runWithContext({ logger, now: () => new Date() }, () => run(deps, options));
}

/** Runs the use case and converts the result into an exit code */
async function run(deps: WatchBlogUpdatesDeps, options: WatchBlogUpdatesOptions): Promise<number> {
  const logger = getLogger();
  try {
    const result = await watchBlogUpdates(deps, options);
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

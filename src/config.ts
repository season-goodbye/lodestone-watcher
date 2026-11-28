import { z } from "zod";
import { LOG_LEVELS, type LogLevel } from "./infrastructure/logger.js";

export type Config = {
  cwlsId: string;
  discordWebhookUrl: string;
  stateBucket: string;
  stateObject: string;
  lodestoneBaseUrl: string;
  requestIntervalMs: number;
  maxNotificationsPerMember: number;
  logLevel: LogLevel;
};

/** Environment variables are missing or invalid */
export class ConfigError extends Error {
  override readonly name = "ConfigError";
}

/** Treats empty values such as `KEY=` in `.env` as unset */
const emptyAsUndefined = <T extends z.ZodType>(schema: T) => z.preprocess((value) => (value === "" ? undefined : value), schema);

const requiredMessage = (message: string) => (issue: { code: string }) => (issue.code === "invalid_type" ? "required" : message);

const requiredString = emptyAsUndefined(
  z
    .string({ error: requiredMessage("invalid") })
    .trim()
    .min(1, "required"),
);
const positiveInt = z.coerce.number().int().positive();

/**
 * Maximum number of embeds in a single Discord message.
 * New entries of a member are sent in one message, so this caps MAX_NOTIFICATIONS_PER_MEMBER.
 */
const MAX_EMBEDS_PER_MESSAGE = 10;

const envSchema = z.object({
  CWLS_ID: requiredString,
  DISCORD_WEBHOOK_URL: emptyAsUndefined(z.url({ protocol: /^https$/, error: requiredMessage("must be an https URL") })),
  STATE_BUCKET: requiredString,
  STATE_OBJECT: emptyAsUndefined(z.string().default("lodestone-watcher/state.json")),
  LODESTONE_BASE_URL: emptyAsUndefined(z.url().default("https://jp.finalfantasyxiv.com")),
  REQUEST_INTERVAL_MS: emptyAsUndefined(positiveInt.default(1500)),
  MAX_NOTIFICATIONS_PER_MEMBER: emptyAsUndefined(positiveInt.max(MAX_EMBEDS_PER_MESSAGE).default(5)),
  LOG_LEVEL: emptyAsUndefined(z.enum(LOG_LEVELS).default("info")),
});

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    // 入力値（Webhook URL などの秘密情報）は含めず、変数名と理由だけを返す
    const reasons = result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
    throw new ConfigError(`Invalid environment variables: ${reasons.join(", ")}`);
  }
  const values = result.data;
  return {
    cwlsId: values.CWLS_ID,
    discordWebhookUrl: values.DISCORD_WEBHOOK_URL,
    stateBucket: values.STATE_BUCKET,
    stateObject: values.STATE_OBJECT,
    lodestoneBaseUrl: values.LODESTONE_BASE_URL,
    requestIntervalMs: values.REQUEST_INTERVAL_MS,
    maxNotificationsPerMember: values.MAX_NOTIFICATIONS_PER_MEMBER,
    logLevel: values.LOG_LEVEL,
  };
}

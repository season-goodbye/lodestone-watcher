import type { LogFields, Logger } from "../application/ports.js";

export const LOG_LEVELS = ["debug", "info", "warn", "error"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

/** Cloud Logging の severity */
const SEVERITY: Record<LogLevel, string> = {
  debug: "DEBUG",
  info: "INFO",
  warn: "WARNING",
  error: "ERROR",
};

/**
 * Cloud Logging 向けに1行1JSONで出力するロガー。
 * Cloud Run は標準出力の JSON の `severity` / `message` を解釈する。
 */
export class JsonLogger implements Logger {
  private readonly minLevel: number;

  constructor(
    level: LogLevel,
    private readonly write: (line: string) => void = (line) => process.stdout.write(line),
  ) {
    this.minLevel = LOG_LEVELS.indexOf(level);
  }

  debug(message: string, fields?: LogFields): void {
    this.log("debug", message, fields);
  }

  info(message: string, fields?: LogFields): void {
    this.log("info", message, fields);
  }

  warn(message: string, fields?: LogFields): void {
    this.log("warn", message, fields);
  }

  error(message: string, fields?: LogFields): void {
    this.log("error", message, fields);
  }

  private log(level: LogLevel, message: string, fields: LogFields = {}): void {
    if (LOG_LEVELS.indexOf(level) < this.minLevel) {
      return;
    }
    const entry = { ...fields, severity: SEVERITY[level], message };
    this.write(`${JSON.stringify(entry, replaceError)}\n`);
  }
}

/** Error は JSON.stringify すると {} になるため、中身を展開する */
function replaceError(_key: string, value: unknown): unknown {
  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
      stack: value.stack,
      ...(value.cause === undefined ? {} : { cause: value.cause }),
    };
  }
  return value;
}

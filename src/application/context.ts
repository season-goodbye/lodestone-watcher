import { AsyncLocalStorage } from "node:async_hooks";
import type { LogFields, Logger } from "./ports.js";

/**
 * Cross-cutting dependencies (logging and clock) shared within a single run.
 * Passed via AsyncLocalStorage so they do not have to be threaded through arguments.
 *
 * - Production code calls `runWithContext` in main.ts; tests call it in each test
 * - The domain must stay pure, so it never reads this context (it receives the time as an argument)
 */
export type ExecutionContext = {
  logger: Logger;
  now: () => Date;
};

type Store = ExecutionContext & {
  /** Fields accumulated by `withLogFields`, attached to every log automatically */
  logFields: LogFields;
};

/** Thrown when called outside `runWithContext` (the context was not set up) */
export class MissingExecutionContextError extends Error {
  override readonly name = "MissingExecutionContextError";
}

const storage = new AsyncLocalStorage<Store>();

export function runWithContext<T>(context: ExecutionContext, fn: () => T): T {
  return storage.run({ ...context, logFields: {} }, fn);
}

/** Attaches `fields` to every log emitted inside `fn`. Nested calls inherit the outer fields. */
export function withLogFields<T>(fields: LogFields, fn: () => T): T {
  const current = currentStore();
  return storage.run({ ...current, logFields: { ...current.logFields, ...fields } }, fn);
}

/**
 * Returns the logger of the current context.
 * Attaches the `withLogFields` fields active at the time of logging (fields passed by the caller take precedence).
 */
export function getLogger(): Logger {
  currentStore();
  const log =
    (level: keyof Logger) =>
    (message: string, fields?: LogFields): void => {
      const store = currentStore();
      store.logger[level](message, { ...store.logFields, ...fields });
    };
  return { debug: log("debug"), info: log("info"), warn: log("warn"), error: log("error") };
}

export function now(): Date {
  return currentStore().now();
}

function currentStore(): Store {
  const store = storage.getStore();
  if (store === undefined) {
    throw new MissingExecutionContextError("Called outside runWithContext");
  }
  return store;
}

import { AsyncLocalStorage } from "node:async_hooks";
import type { LogFields, Logger } from "./ports.js";

/**
 * 1回の実行の中で共有する横断的な依存（ログ・時刻）。
 * 引数で持ち回らずに済むよう AsyncLocalStorage で渡す。
 *
 * - 本番は main.ts、テストは各テストで `runWithContext` する
 * - domain は純粋関数のまま保つため、ここを読まない（時刻は引数で受け取る）
 */
export type ExecutionContext = {
  logger: Logger;
  now: () => Date;
};

type Store = ExecutionContext & {
  /** `withLogFields` で積み上げた、ログに自動で付けるフィールド */
  logFields: LogFields;
};

/** `runWithContext` の外で呼ばれた（コンテキストの入れ忘れ） */
export class MissingExecutionContextError extends Error {
  override readonly name = "MissingExecutionContextError";
}

const storage = new AsyncLocalStorage<Store>();

export function runWithContext<T>(context: ExecutionContext, fn: () => T): T {
  return storage.run({ ...context, logFields: {} }, fn);
}

/** `fn` の中で出すログに `fields` を自動で付ける。入れ子にすると外側のフィールドも引き継ぐ */
export function withLogFields<T>(fields: LogFields, fn: () => T): T {
  const current = currentStore();
  return storage.run({ ...current, logFields: { ...current.logFields, ...fields } }, fn);
}

/**
 * コンテキストのロガーを返す。
 * ログを出した時点の `withLogFields` のフィールドを付ける（呼び出し側で渡したフィールドが優先）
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

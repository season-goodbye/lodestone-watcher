import { describe, expect, it, vi } from "vitest";
import { getLogger, MissingExecutionContextError, now, runWithContext, withLogFields } from "../../src/application/context.js";
import type { Logger } from "../../src/application/ports.js";

const NOW = new Date("2026-11-28T00:00:00.000Z");

function setup() {
  const logger: Logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const inContext = <T>(fn: () => T) => runWithContext({ logger, now: () => NOW }, fn);
  return { logger, inContext };
}

describe("ExecutionContext", () => {
  it("コンテキストのロガーと時刻を使う", () => {
    const { logger, inContext } = setup();

    inContext(() => {
      getLogger().info("hello", { a: 1 });
      expect(now()).toBe(NOW);
    });

    expect(logger.info).toHaveBeenCalledWith("hello", { a: 1 });
  });

  it("withLogFields のフィールドをログに付け、入れ子なら外側も引き継ぐ", () => {
    const { logger, inContext } = setup();

    inContext(() =>
      withLogFields({ characterId: "1" }, () =>
        withLogFields({ name: "Alice" }, () => {
          getLogger().warn("nested", { extra: true });
        }),
      ),
    );

    expect(logger.warn).toHaveBeenCalledWith("nested", { characterId: "1", name: "Alice", extra: true });
  });

  it("呼び出し側で渡したフィールドが優先される", () => {
    const { logger, inContext } = setup();

    inContext(() => withLogFields({ characterId: "1" }, () => getLogger().error("override", { characterId: "2" })));

    expect(logger.error).toHaveBeenCalledWith("override", { characterId: "2" });
  });

  it("先に取得したロガーでも、ログを出した時点のフィールドを付ける", () => {
    const { logger, inContext } = setup();

    inContext(() => {
      const log = getLogger();
      withLogFields({ characterId: "1" }, () => log.info("inside"));
      log.info("outside");
    });

    expect(logger.info).toHaveBeenNthCalledWith(1, "inside", { characterId: "1" });
    expect(logger.info).toHaveBeenNthCalledWith(2, "outside", {});
  });

  it("await をまたいでもフィールドを引き継ぐ", async () => {
    const { logger, inContext } = setup();

    await inContext(() =>
      withLogFields({ characterId: "1" }, async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
        getLogger().info("after await");
      }),
    );

    expect(logger.info).toHaveBeenCalledWith("after await", { characterId: "1" });
  });

  it("runWithContext の外で使うと MissingExecutionContextError", () => {
    expect(() => getLogger()).toThrow(MissingExecutionContextError);
    expect(() => now()).toThrow(MissingExecutionContextError);
    expect(() => withLogFields({}, () => {})).toThrow(MissingExecutionContextError);
  });
});

import { describe, expect, it, vi } from "vitest";
import { runWithContext } from "../../../src/application/context.js";
import type { Logger, StateRepository } from "../../../src/application/ports.js";
import { createEmptyState } from "../../../src/domain/watchState.js";
import { SkipSaveStateRepository } from "../../../src/infrastructure/storage/skipSaveStateRepository.js";

const state = createEmptyState("0123456789abcdef0123456789abcdef01234567", new Date("2026-11-28T00:00:00Z"));

function setup() {
  const inner = {
    load: vi.fn(async () => ({ state, version: "42" })),
    save: vi.fn(async () => "43"),
  } satisfies StateRepository;
  const logger: Logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const inContext = <T>(fn: () => T) => runWithContext({ logger, now: () => new Date() }, fn);
  return { inner, logger, inContext, repository: new SkipSaveStateRepository(inner) };
}

describe("SkipSaveStateRepository", () => {
  it("読み込みは委譲する", async () => {
    const { repository } = setup();
    await expect(repository.load()).resolves.toEqual({ state, version: "42" });
  });

  it("保存はせず、期待されたバージョンをそのまま返す", async () => {
    const { inner, logger, inContext, repository } = setup();

    await inContext(async () => {
      await expect(repository.save(state, "42")).resolves.toBe("42");
      await expect(repository.save(state, null)).resolves.toBe("unsaved");
    });

    expect(inner.save).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith("State save skipped", expect.any(Object));
  });
});

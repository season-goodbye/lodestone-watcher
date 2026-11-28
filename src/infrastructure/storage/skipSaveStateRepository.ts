import { getLogger } from "../../application/context.js";
import type { LoadedState, StateRepository, StateVersion } from "../../application/ports.js";
import type { WatchState } from "../../domain/watchState.js";

/** 保存先がまだ存在しないときに、保存したことにして返すバージョン */
const UNSAVED_VERSION = "unsaved";

/**
 * 読み込みは委譲し、保存はスキップする StateRepository（ローカルでの繰り返し検証用）。
 * 同じ状態で何度も通知を試せるよう、状態は一切書き換えない。
 */
export class SkipSaveStateRepository implements StateRepository {
  constructor(private readonly inner: StateRepository) {}

  load(): Promise<LoadedState | null> {
    return this.inner.load();
  }

  async save(state: WatchState, expectedVersion: StateVersion | null): Promise<StateVersion> {
    getLogger().warn("State save skipped", {
      memberCount: Object.keys(state.members).length,
      expectedVersion,
    });
    return expectedVersion ?? UNSAVED_VERSION;
  }
}

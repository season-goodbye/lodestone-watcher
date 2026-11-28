import { getLogger } from "../../application/context.js";
import type { LoadedState, StateRepository, StateVersion } from "../../application/ports.js";
import type { WatchState } from "../../domain/watchState.js";

/** Version returned as if saved when the stored state does not exist yet */
const UNSAVED_VERSION = "unsaved";

/**
 * StateRepository that delegates loading and skips saving (for repeated local verification).
 * Never modifies the state, so notifications can be tried again and again from the same state.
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

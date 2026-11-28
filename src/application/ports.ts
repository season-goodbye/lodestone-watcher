import type { BlogEntry } from "../domain/blogEntry.js";
import type { Member } from "../domain/member.js";
import type { WatchState } from "../domain/watchState.js";

export type CwlsMemberList = {
  members: Member[];
  /** Total member count shown on Lodestone; undefined if not shown */
  reportedTotal?: number;
};

export interface LodestoneClient {
  /** Fetches the CWLS members across all pages. Throws if they cannot be fetched. */
  fetchCwlsMembers(cwlsId: string): Promise<CwlsMemberList>;
  /** Fetches the first page of the member's blog list. Throws if it cannot be fetched. */
  fetchBlogEntries(member: Member): Promise<BlogEntry[]>;
}

export interface Notifier {
  /**
   * Sends a member's new entries (oldest first) as a single notification.
   * Either all entries are delivered or none are. Throws if it still fails after retries.
   */
  notifyNewEntries(member: Member, entries: readonly BlogEntry[]): Promise<void>;
}

/** Version for optimistic locking (e.g. GCS generation). Its format depends on the implementation. */
export type StateVersion = string;

export type LoadedState = {
  state: WatchState;
  version: StateVersion;
};

export interface StateRepository {
  /** Loads the state. Returns null if it does not exist. */
  load(): Promise<LoadedState | null>;
  /**
   * Saves the state and returns the new version.
   * Throws StateConflictError if the stored version differs from `expectedVersion`.
   * A null `expectedVersion` expects that the state does not exist yet.
   */
  save(state: WatchState, expectedVersion: StateVersion | null): Promise<StateVersion>;
}

export class StateConflictError extends Error {
  override readonly name = "StateConflictError";
}

export type LogFields = Record<string, unknown>;

export interface Logger {
  debug(message: string, fields?: LogFields): void;
  info(message: string, fields?: LogFields): void;
  warn(message: string, fields?: LogFields): void;
  error(message: string, fields?: LogFields): void;
}

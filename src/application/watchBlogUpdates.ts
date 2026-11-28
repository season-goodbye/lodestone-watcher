import type { BlogEntry } from "../domain/blogEntry.js";
import { isMemberListIncomplete, type Member } from "../domain/member.js";
import {
  createEmptyState,
  detectNewEntries,
  findMemberState,
  markEntriesNotified,
  recordNewMember,
  removeLeftMembers,
  type WatchState,
} from "../domain/watchState.js";
import { getLogger, now, withLogFields } from "./context.js";
import type { LodestoneClient, Notifier, StateRepository, StateVersion } from "./ports.js";

/** Logging and clock come from the ExecutionContext (context.ts) */
export type WatchBlogUpdatesDeps = {
  lodestone: LodestoneClient;
  notifier: Notifier;
  stateRepository: StateRepository;
};

export type WatchBlogUpdatesOptions = {
  cwlsId: string;
  maxNotificationsPerMember: number;
};

export type WatchBlogUpdatesResult = {
  memberCount: number;
  newMemberCount: number;
  removedMemberCount: number;
  notifiedEntryCount: number;
  /** Number of members skipped because their blog list could not be fetched */
  skippedMemberCount: number;
  /** Number of members whose notification failed (retried on the next run) */
  notificationFailedMemberCount: number;
};

/** The CWLS ID in the state JSON differs from the configured CWLS ID */
export class CwlsMismatchError extends Error {
  override readonly name = "CwlsMismatchError";
}

/** Some members appear to be missing from the parsed member list */
export class MemberListIncompleteError extends Error {
  override readonly name = "MemberListIncompleteError";
}

/**
 * Detects blog updates of CWLS members and notifies them.
 *
 * When the state is saved:
 * - After each member that was notified (to minimize duplicate notifications)
 * - Recording new members and removing members who left are deferred to the next or final save
 *   (if the run aborts midway, they are simply recorded again next time without affecting notifications)
 *
 * Throws and aborts if saving the state fails (including conflicts).
 */
export async function watchBlogUpdates(deps: WatchBlogUpdatesDeps, options: WatchBlogUpdatesOptions): Promise<WatchBlogUpdatesResult> {
  const { lodestone } = deps;
  const logger = getLogger();
  const store = await StateStore.open(deps.stateRepository, options.cwlsId);

  const { members, reportedTotal } = await lodestone.fetchCwlsMembers(options.cwlsId);
  if (isMemberListIncomplete(members, reportedTotal)) {
    throw new MemberListIncompleteError(
      `Member list looks incomplete: parsed=${members.length}, reportedTotal=${reportedTotal ?? "unknown"}`,
    );
  }
  logger.info("Fetched CWLS members", { memberCount: members.length, reportedTotal });

  const result: WatchBlogUpdatesResult = {
    memberCount: members.length,
    newMemberCount: 0,
    removedMemberCount: 0,
    notifiedEntryCount: 0,
    skippedMemberCount: 0,
    notificationFailedMemberCount: 0,
  };

  for (const member of members) {
    const outcome = await withLogFields({ characterId: member.characterId, name: member.name }, () =>
      processMember(deps, store, member, options.maxNotificationsPerMember),
    );
    switch (outcome.kind) {
      case "skipped":
        result.skippedMemberCount++;
        break;
      case "recorded":
        result.newMemberCount++;
        break;
      case "processed":
        result.notifiedEntryCount += outcome.notifiedCount;
        if (outcome.failed) {
          result.notificationFailedMemberCount++;
        }
        if (outcome.notifiedCount > 0) {
          await store.save();
        }
        break;
    }
  }

  const removal = removeLeftMembers(store.state, members, now());
  if (removal.removedCharacterIds.length > 0) {
    store.update(removal.state);
    result.removedMemberCount = removal.removedCharacterIds.length;
    logger.info("Removed members who left the CWLS", {
      characterIds: removal.removedCharacterIds,
    });
  }

  await store.saveIfDirty();
  logger.info("Finished watching blog updates", result);
  return result;
}

type MemberOutcome = { kind: "skipped" } | { kind: "recorded" } | { kind: "processed"; notifiedCount: number; failed: boolean };

async function processMember(
  deps: WatchBlogUpdatesDeps,
  store: StateStore,
  member: Member,
  maxNotifications: number,
): Promise<MemberOutcome> {
  const { lodestone, notifier } = deps;
  const logger = getLogger();

  let entries: BlogEntry[];
  try {
    entries = await lodestone.fetchBlogEntries(member);
  } catch (error) {
    logger.warn("Failed to fetch blog entries; skipping member", { error });
    return { kind: "skipped" };
  }

  const memberState = findMemberState(store.state, member.characterId);
  if (memberState === undefined) {
    store.update(recordNewMember(store.state, member, entries, now()));
    logger.info("Recorded new member without notification", { entryCount: entries.length });
    return { kind: "recorded" };
  }

  const newEntries = detectNewEntries(memberState, entries, maxNotifications);
  if (newEntries.length === 0) {
    return { kind: "processed", notifiedCount: 0, failed: false };
  }

  const entryIds = newEntries.map((entry) => entry.entryId);
  try {
    await notifier.notifyNewEntries(member, newEntries);
  } catch (error) {
    // 1回の通知にまとめているため、どの記事も届いていない。状態は更新せず次回まとめて再試行する
    logger.error("Failed to notify new entries; will retry next run", { entryIds, error });
    return { kind: "processed", notifiedCount: 0, failed: true };
  }

  store.update(markEntriesNotified(store.state, member, newEntries, now()));
  logger.info("Notified new entries", { entryIds });
  return { kind: "processed", notifiedCount: newEntries.length, failed: false };
}

/** Holds the state and its version, and tracks unsaved changes */
class StateStore {
  private dirty = false;

  private constructor(
    private readonly repository: StateRepository,
    private current: WatchState,
    private version: StateVersion | null,
  ) {}

  static async open(repository: StateRepository, cwlsId: string): Promise<StateStore> {
    const loaded = await repository.load();
    if (loaded === null) {
      return new StateStore(repository, createEmptyState(cwlsId, now()), null);
    }
    if (loaded.state.cwlsId !== cwlsId) {
      throw new CwlsMismatchError(
        `State belongs to another CWLS: state=${loaded.state.cwlsId}, config=${cwlsId}. Use a separate STATE_OBJECT for each CWLS.`,
      );
    }
    return new StateStore(repository, loaded.state, loaded.version);
  }

  get state(): WatchState {
    return this.current;
  }

  update(state: WatchState): void {
    this.current = state;
    this.dirty = true;
  }

  async save(): Promise<void> {
    this.version = await this.repository.save(this.current, this.version);
    this.dirty = false;
  }

  async saveIfDirty(): Promise<void> {
    if (this.dirty) {
      await this.save();
    }
  }
}

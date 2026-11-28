import type { BlogEntry } from "../domain/blogEntry.js";
import { isMemberListIncomplete, type Member } from "../domain/member.js";
import {
  createEmptyState,
  detectNewEntries,
  findMemberState,
  markEntryNotified,
  recordNewMember,
  removeLeftMembers,
  type WatchState,
} from "../domain/watchState.js";
import type { LodestoneClient, Logger, Notifier, StateRepository, StateVersion } from "./ports.js";

export type WatchBlogUpdatesDeps = {
  lodestone: LodestoneClient;
  notifier: Notifier;
  stateRepository: StateRepository;
  logger: Logger;
  now: () => Date;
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
  /** 日記一覧の取得に失敗してスキップしたメンバー数 */
  skippedMemberCount: number;
  /** 通知に失敗したメンバー数（次回再試行される） */
  notificationFailedMemberCount: number;
};

/** 状態 JSON の CWLS ID と設定の CWLS ID が異なる */
export class CwlsMismatchError extends Error {
  override readonly name = "CwlsMismatchError";
}

/** メンバー一覧のパース漏れが疑われる */
export class MemberListIncompleteError extends Error {
  override readonly name = "MemberListIncompleteError";
}

/**
 * CWLS メンバーの日記更新を検知して通知する。
 *
 * 保存タイミング:
 * - 通知したメンバーがいれば、そのメンバーの処理が終わるたびに保存する（重複通知の範囲を最小化）
 * - 新規メンバーの記録・脱退メンバーの削除は、次の保存か最後の保存にまとめる
 *   （途中で異常終了しても次回また記録されるだけで、通知には影響しない）
 *
 * 状態の保存に失敗した場合（競合を含む）は例外を投げて中断する。
 */
export async function watchBlogUpdates(deps: WatchBlogUpdatesDeps, options: WatchBlogUpdatesOptions): Promise<WatchBlogUpdatesResult> {
  const { lodestone, logger, now } = deps;
  const store = await StateStore.open(deps.stateRepository, options.cwlsId, now);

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
    const outcome = await processMember(deps, store, member, options.maxNotificationsPerMember);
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
  const { lodestone, notifier, logger, now } = deps;
  const logFields = { characterId: member.characterId, name: member.name };

  let entries: BlogEntry[];
  try {
    entries = await lodestone.fetchBlogEntries(member);
  } catch (error) {
    logger.warn("Failed to fetch blog entries; skipping member", { ...logFields, error });
    return { kind: "skipped" };
  }

  const memberState = findMemberState(store.state, member.characterId);
  if (memberState === undefined) {
    store.update(recordNewMember(store.state, member, entries, now()));
    logger.info("Recorded new member without notification", {
      ...logFields,
      entryCount: entries.length,
    });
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
    logger.error("Failed to notify new entries; will retry next run", { ...logFields, entryIds, error });
    return { kind: "processed", notifiedCount: 0, failed: true };
  }

  const notifiedAt = now();
  store.update(newEntries.reduce((state, entry) => markEntryNotified(state, member, entry, notifiedAt), store.state));
  logger.info("Notified new entries", { ...logFields, entryIds });
  return { kind: "processed", notifiedCount: newEntries.length, failed: false };
}

/** 状態とバージョンを持ち回り、未保存の変更を管理する */
class StateStore {
  private dirty = false;

  private constructor(
    private readonly repository: StateRepository,
    private current: WatchState,
    private version: StateVersion | null,
  ) {}

  static async open(repository: StateRepository, cwlsId: string, now: () => Date): Promise<StateStore> {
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

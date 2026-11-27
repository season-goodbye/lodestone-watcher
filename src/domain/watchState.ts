import type { BlogEntry } from "./blogEntry.js";
import type { Member } from "./member.js";

/** 1メンバーあたりに保持する通知済み記事 ID の上限 */
export const NOTIFIED_ENTRY_HISTORY_LIMIT = 20;

export type MemberState = {
  characterId: string;
  name: string;
  blogListUrl: string;
  /** 記録済みの最新投稿日時（UNIX秒）。記事が1件もない場合は null */
  latestPostedAt: number | null;
  /** 通知済み（または記録済み）の記事 ID。新しいものが末尾 */
  notifiedEntryIds: string[];
};

export type WatchState = {
  version: 1;
  cwlsId: string;
  /** ISO 8601 */
  updatedAt: string;
  members: Record<string, MemberState>;
};

export function createEmptyState(cwlsId: string, now: Date): WatchState {
  return { version: 1, cwlsId, updatedAt: now.toISOString(), members: {} };
}

export function findMemberState(state: WatchState, characterId: string): MemberState | undefined {
  return state.members[characterId];
}

/**
 * 新着記事を判定する。
 *
 * `投稿日時 > latestPostedAt` かつ `notifiedEntryIds に含まれない` 記事を、古い順に最大 `limit` 件返す。
 * 上限を超えた分は latestPostedAt より新しいまま残るため、次回の実行で通知される。
 */
export function detectNewEntries(
  memberState: MemberState,
  entries: readonly BlogEntry[],
  limit: number,
): BlogEntry[] {
  const notified = new Set(memberState.notifiedEntryIds);
  const latest = memberState.latestPostedAt;
  return entries
    .filter((entry) => latest === null || entry.postedAt > latest)
    .filter((entry) => !notified.has(entry.entryId))
    .toSorted(compareByPostedAtAsc)
    .slice(0, limit);
}

/**
 * 新規メンバー（状態に存在しないメンバー）を記録する。通知はしない前提。
 * 現在の記事をすべて通知済みとして扱う。
 */
export function recordNewMember(
  state: WatchState,
  member: Member,
  entries: readonly BlogEntry[],
  now: Date,
): WatchState {
  const sorted = entries.toSorted(compareByPostedAtAsc);
  const memberState: MemberState = {
    characterId: member.characterId,
    name: member.name,
    blogListUrl: member.blogListUrl,
    latestPostedAt: sorted.at(-1)?.postedAt ?? null,
    notifiedEntryIds: trimHistory(sorted.map((entry) => entry.entryId)),
  };
  return putMemberState(state, memberState, now);
}

/**
 * 記事を通知済みとして記録する。
 * キャラ名・日記一覧 URL も最新の値に更新する。
 */
export function markEntryNotified(
  state: WatchState,
  member: Member,
  entry: BlogEntry,
  now: Date,
): WatchState {
  const current = findMemberState(state, member.characterId);
  if (current === undefined) {
    throw new Error(`Member state not found: ${member.characterId}`);
  }
  const latestPostedAt =
    current.latestPostedAt === null
      ? entry.postedAt
      : Math.max(current.latestPostedAt, entry.postedAt);
  const notifiedEntryIds = current.notifiedEntryIds.includes(entry.entryId)
    ? current.notifiedEntryIds
    : trimHistory([...current.notifiedEntryIds, entry.entryId]);
  return putMemberState(
    state,
    {
      ...current,
      name: member.name,
      blogListUrl: member.blogListUrl,
      latestPostedAt,
      notifiedEntryIds,
    },
    now,
  );
}

/**
 * CWLS から抜けたメンバーを状態から削除する。
 * 削除対象がいない場合は同じ状態オブジェクトを返す。
 */
export function removeLeftMembers(
  state: WatchState,
  currentMembers: readonly Member[],
  now: Date,
): { state: WatchState; removedCharacterIds: string[] } {
  const currentIds = new Set(currentMembers.map((member) => member.characterId));
  const removedCharacterIds = Object.keys(state.members).filter((id) => !currentIds.has(id));
  if (removedCharacterIds.length === 0) {
    return { state, removedCharacterIds };
  }
  const members = Object.fromEntries(
    Object.entries(state.members).filter(([id]) => currentIds.has(id)),
  );
  return {
    state: { ...state, updatedAt: now.toISOString(), members },
    removedCharacterIds,
  };
}

function putMemberState(state: WatchState, memberState: MemberState, now: Date): WatchState {
  return {
    ...state,
    updatedAt: now.toISOString(),
    members: { ...state.members, [memberState.characterId]: memberState },
  };
}

function trimHistory(entryIds: readonly string[]): string[] {
  return entryIds.slice(-NOTIFIED_ENTRY_HISTORY_LIMIT);
}

function compareByPostedAtAsc(a: BlogEntry, b: BlogEntry): number {
  return a.postedAt - b.postedAt;
}

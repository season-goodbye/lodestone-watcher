import type { BlogEntry } from "./blogEntry.js";
import type { Member } from "./member.js";

export type MemberState = {
  characterId: string;
  name: string;
  blogListUrl: string;
  /** 記録済みの最新投稿日時（UNIX秒）。記事が1件もない場合は null */
  latestPostedAt: number | null;
};

export type WatchState = {
  version: 1;
  cwlsId: string;
  /** ISO 8601 */
  updatedAt: string;
  /** キャラ ID で引けるようキーをキャラ ID にする（保存形式は infrastructure 側で決める） */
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
 * `投稿日時 > latestPostedAt` の記事を、古い順に最大 `limit` 件返す。
 * 上限を超えた分は latestPostedAt より新しいまま残るため、次回の実行で通知される。
 */
export function detectNewEntries(memberState: MemberState, entries: readonly BlogEntry[], limit: number): BlogEntry[] {
  const latest = memberState.latestPostedAt;
  return entries
    .filter((entry) => latest === null || entry.postedAt > latest)
    .toSorted(compareByPostedAtAsc)
    .slice(0, limit);
}

/**
 * 新規メンバー（状態に存在しないメンバー）を記録する。通知はしない前提。
 * 現在の最新記事の投稿日時を記録し、それ以前の記事は通知対象外にする。
 */
export function recordNewMember(state: WatchState, member: Member, entries: readonly BlogEntry[], now: Date): WatchState {
  const memberState: MemberState = {
    characterId: member.characterId,
    name: member.name,
    blogListUrl: member.blogListUrl,
    latestPostedAt: latestPostedAtOf(entries, null),
  };
  return putMemberState(state, memberState, now);
}

/**
 * 記事を通知済みとして記録する（latestPostedAt を進める）。
 * キャラ名・日記一覧 URL も最新の値に更新する。
 */
export function markEntriesNotified(state: WatchState, member: Member, entries: readonly BlogEntry[], now: Date): WatchState {
  const current = findMemberState(state, member.characterId);
  if (current === undefined) {
    throw new Error(`Member state not found: ${member.characterId}`);
  }
  return putMemberState(
    state,
    {
      ...current,
      name: member.name,
      blogListUrl: member.blogListUrl,
      latestPostedAt: latestPostedAtOf(entries, current.latestPostedAt),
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
  const members = Object.fromEntries(Object.entries(state.members).filter(([id]) => currentIds.has(id)));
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

/** 記事の投稿日時と現在値のうち最も新しいもの。どちらもなければ null */
function latestPostedAtOf(entries: readonly BlogEntry[], current: number | null): number | null {
  return entries.reduce<number | null>((latest, entry) => (latest === null ? entry.postedAt : Math.max(latest, entry.postedAt)), current);
}

function compareByPostedAtAsc(a: BlogEntry, b: BlogEntry): number {
  return a.postedAt - b.postedAt;
}

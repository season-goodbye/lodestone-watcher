import type { BlogEntry } from "./blogEntry.js";
import type { Member } from "./member.js";

export type MemberState = {
  characterId: string;
  name: string;
  blogListUrl: string;
  /** Latest recorded posted time (UNIX seconds); null if there are no entries */
  latestPostedAt: number | null;
};

export type WatchState = {
  version: 1;
  cwlsId: string;
  /** ISO 8601 */
  updatedAt: string;
  /** Keyed by character ID for lookups (the storage format is decided by infrastructure) */
  members: Record<string, MemberState>;
};

export function createEmptyState(cwlsId: string, now: Date): WatchState {
  return { version: 1, cwlsId, updatedAt: now.toISOString(), members: {} };
}

export function findMemberState(state: WatchState, characterId: string): MemberState | undefined {
  return state.members[characterId];
}

/**
 * Detects new entries.
 *
 * Returns the newest `limit` entries with `postedAt > latestPostedAt`, sorted oldest first.
 * Older entries beyond the limit are never notified: marking the returned entries as notified
 * advances latestPostedAt past them. This keeps a member whose past entries suddenly become
 * visible (e.g. a private character turned public) from flooding the channel.
 */
export function detectNewEntries(memberState: MemberState, entries: readonly BlogEntry[], limit: number): BlogEntry[] {
  const latest = memberState.latestPostedAt;
  return entries
    .filter((entry) => latest === null || entry.postedAt > latest)
    .toSorted(compareByPostedAtAsc)
    .slice(-limit);
}

/**
 * Records a new member (not yet in the state) without notifying.
 * Records the posted time of the current latest entry so that existing entries are never notified.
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
 * Marks entries as notified (advances latestPostedAt).
 * Also updates the character name and blog list URL to the latest values.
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
 * Removes members who left the CWLS from the state.
 * Returns the same state object if nobody was removed.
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

/** The newest of the entries' posted times and the current value; null if neither exists */
function latestPostedAtOf(entries: readonly BlogEntry[], current: number | null): number | null {
  return entries.reduce<number | null>((latest, entry) => (latest === null ? entry.postedAt : Math.max(latest, entry.postedAt)), current);
}

function compareByPostedAtAsc(a: BlogEntry, b: BlogEntry): number {
  return a.postedAt - b.postedAt;
}

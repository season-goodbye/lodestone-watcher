/** A CWLS member (as listed on the Lodestone member list) */
export type Member = {
  characterId: string;
  name: string;
  characterUrl: string;
  blogListUrl: string;
  avatarUrl?: string;
};

/**
 * Determines whether the member list looks incomplete (some members failed to parse).
 *
 * - An empty list is incomplete (prevents wiping the whole state)
 * - Only when the total shown on Lodestone is available, total > parsed count is incomplete.
 *   The check is skipped when the total is unavailable so the app keeps working if it disappears.
 * - total < parsed count can happen when someone joins while pages are fetched, so it is not incomplete
 */
export function isMemberListIncomplete(members: readonly Member[], reportedTotal: number | undefined): boolean {
  if (members.length === 0) {
    return true;
  }
  if (reportedTotal === undefined) {
    return false;
  }
  return reportedTotal > members.length;
}

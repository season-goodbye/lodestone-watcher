/** CWLS のメンバー（Lodestone のメンバー一覧から取得した情報） */
export type Member = {
  characterId: string;
  name: string;
  characterUrl: string;
  blogListUrl: string;
  avatarUrl?: string;
};

/**
 * メンバー一覧がパース漏れなく取得できているかを判定する。
 *
 * - 0人の場合は不完全とみなす（状態の全消去を防ぐ）
 * - 総メンバー数（Lodestone の表示）が取得できた場合のみ、総数 > パースした人数を不完全とみなす
 *   総数の表示がなくなっても動き続けられるよう、取得できない場合はこの判定をスキップする
 * - 総数 < パースした人数はページ取得中の加入で起こりうるため、不完全とはみなさない
 */
export function isMemberListIncomplete(
  members: readonly Member[],
  reportedTotal: number | undefined,
): boolean {
  if (members.length === 0) {
    return true;
  }
  if (reportedTotal === undefined) {
    return false;
  }
  return reportedTotal > members.length;
}

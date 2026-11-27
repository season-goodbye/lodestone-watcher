/** Lodestone の日記記事 */
export type BlogEntry = {
  entryId: string;
  title: string;
  url: string;
  /** 投稿日時（UNIX秒） */
  postedAt: number;
  thumbnailUrl?: string;
};

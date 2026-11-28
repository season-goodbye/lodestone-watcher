/** A blog entry on Lodestone */
export type BlogEntry = {
  entryId: string;
  title: string;
  url: string;
  /** Posted time (UNIX seconds) */
  postedAt: number;
  thumbnailUrl?: string;
};

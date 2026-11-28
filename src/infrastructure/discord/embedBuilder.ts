import type { BlogEntry } from "../../domain/blogEntry.js";
import type { Member } from "../../domain/member.js";

/** Discord Embed（使う項目のみ） */
export type DiscordEmbed = {
  author: { name: string; url: string; icon_url?: string | undefined };
  title: string;
  url: string;
  description: string;
  /** ISO 8601 */
  timestamp: string;
  /** 右上に小さく表示される画像（Lodestone のサムネイルは 110x110 のため image ではなく thumbnail） */
  thumbnail?: { url: string } | undefined;
};

/** Discord の Embed タイトルの上限文字数 */
const TITLE_MAX_LENGTH = 256;
const UNTITLED = "(無題)";

export function buildEmbed(member: Member, entry: BlogEntry): DiscordEmbed {
  return {
    author: { name: member.name, url: member.characterUrl, icon_url: member.avatarUrl },
    title: truncate(entry.title || UNTITLED, TITLE_MAX_LENGTH),
    url: entry.url,
    description: entry.url,
    timestamp: new Date(entry.postedAt * 1000).toISOString(),
    thumbnail: entry.thumbnailUrl === undefined ? undefined : { url: entry.thumbnailUrl },
  };
}

function truncate(text: string, maxLength: number): string {
  const chars = [...text];
  return chars.length <= maxLength ? text : `${chars.slice(0, maxLength - 1).join("")}…`;
}

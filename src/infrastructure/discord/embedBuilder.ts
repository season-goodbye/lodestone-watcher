import type { APIEmbed } from "discord-api-types/v10";
import type { BlogEntry } from "../../domain/blogEntry.js";
import type { Member } from "../../domain/member.js";

/** Discord の Embed タイトルの上限文字数 */
const TITLE_MAX_LENGTH = 256;
const UNTITLED = "(無題)";

/**
 * 日記1件を Embed にする。
 * サムネイルは 110x110 のため、大きく表示される image ではなく右上の thumbnail に置く
 */
export function buildEmbed(member: Member, entry: BlogEntry): APIEmbed {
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

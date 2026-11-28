import * as cheerio from "cheerio";
import type { BlogEntry } from "../../domain/blogEntry.js";
import { LodestoneParseError } from "./parseError.js";

const BLOG_HREF = /\/lodestone\/character\/\d+\/blog\/(\d+)\//;
const POSTED_AT = /ldst_strftime\((\d+)/;

/**
 * 日記一覧ページをパースする（新しい順）。
 *
 * - 記事要素の構造が想定と異なる場合は、取りこぼしを防ぐため例外を投げる
 * - 記事が0件の場合、「表示できる日記がありません」（`.parts__zero`）がなければ
 *   ページ構造の変化とみなして例外を投げる（新着が静かに検知できなくなるのを防ぐ）
 */
export function parseBlogListPage(html: string, baseUrl: string): BlogEntry[] {
  const $ = cheerio.load(html);
  const main = $(".ldst__main");

  const entries = main
    .find("li.entry__blog")
    .toArray()
    .map((element, index): BlogEntry => {
      const item = $(element);
      const href = item.find("a.entry__blog__link").attr("href") ?? "";
      const entryId = BLOG_HREF.exec(href)?.[1];
      const postedAt = POSTED_AT.exec(item.find("time script").text())?.[1];
      if (entryId === undefined || postedAt === undefined) {
        throw new LodestoneParseError(`Unexpected blog entry element at index ${index}`);
      }
      return {
        entryId,
        title: item.find(".entry__blog__title").first().text().trim(),
        url: new URL(href, baseUrl).toString(),
        postedAt: Number(postedAt),
        thumbnailUrl: item.find(".entry__blog__img img").attr("src") || undefined,
      };
    });

  if (entries.length === 0 && main.find(".parts__zero").length === 0) {
    throw new LodestoneParseError("Blog list has neither entries nor an empty-state message");
  }
  return entries;
}

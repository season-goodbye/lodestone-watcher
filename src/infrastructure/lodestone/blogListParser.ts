import * as cheerio from "cheerio";
import type { BlogEntry } from "../../domain/blogEntry.js";
import { LodestoneParseError } from "./parseError.js";

const BLOG_HREF = /\/lodestone\/character\/\d+\/blog\/(\d+)\//;
const POSTED_AT = /ldst_strftime\((\d+)/;
const PRIVATE_PAGE_TEXT = "非公開に設定されています";

/**
 * Parses a blog list page (newest first).
 *
 * - Throws if an entry element has an unexpected structure, so no entry is silently missed
 * - With no entries, throws unless the empty-state message (`.parts__zero`) is present,
 *   treating it as a page structure change (prevents new entries from silently going undetected)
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

/**
 * Whether the page is the error page for a private character (returned with HTTP 403).
 * 404 and others share the same error page template, so it is identified by its text (Japanese site only).
 */
export function isPrivatePage(html: string): boolean {
  const $ = cheerio.load(html);
  return $("body.error__body .error__text").text().includes(PRIVATE_PAGE_TEXT);
}

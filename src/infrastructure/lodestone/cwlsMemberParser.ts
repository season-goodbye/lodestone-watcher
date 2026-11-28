import * as cheerio from "cheerio";
import type { Member } from "../../domain/member.js";
import { LodestoneParseError } from "./parseError.js";

export type CwlsMemberPage = {
  members: Member[];
  /** 総メンバー数（`.parts__total`）。表示がなければ undefined */
  reportedTotal?: number | undefined;
  /** 次ページの URL。最終ページなら undefined */
  nextPageUrl?: string | undefined;
};

const CHARACTER_HREF = /\/lodestone\/character\/(\d+)\//;

/**
 * CWLS メンバー一覧ページをパースする。
 * メンバー要素の構造が想定と異なる場合は、取りこぼし（＝脱退扱い）を防ぐため例外を投げる。
 */
export function parseCwlsMemberPage(html: string, baseUrl: string): CwlsMemberPage {
  const $ = cheerio.load(html);
  const main = $(".ldst__main");

  const members = main
    .find(".ls__member .entry")
    .toArray()
    .map((element, index): Member => {
      const entry = $(element);
      const href = entry.find("a.entry__link").attr("href") ?? "";
      const characterId = CHARACTER_HREF.exec(href)?.[1];
      const name = entry.find(".entry__name").first().text().trim();
      if (characterId === undefined || name === "") {
        throw new LodestoneParseError(`Unexpected CWLS member element at index ${index}`);
      }
      const characterUrl = new URL(`/lodestone/character/${characterId}/`, baseUrl).toString();
      return {
        characterId,
        name,
        characterUrl,
        blogListUrl: new URL("blog/", characterUrl).toString(),
        avatarUrl: entry.find(".entry__chara__face img").attr("src") || undefined,
      };
    });

  const next = main.find("a.btn__pager__next").first();
  const nextHref = next.attr("href");
  const hasNextPage =
    nextHref !== undefined &&
    !next.hasClass("btn__pager__no") &&
    !nextHref.startsWith("javascript:");

  return {
    members,
    reportedTotal: parseCount(main.find(".parts__total").first().text()),
    nextPageUrl: hasNextPage ? new URL(nextHref, baseUrl).toString() : undefined,
  };
}

function parseCount(text: string): number | undefined {
  const matched = /\d+/.exec(text.replaceAll(",", ""));
  return matched === null ? undefined : Number(matched[0]);
}

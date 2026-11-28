import { describe, expect, it } from "vitest";
import {
  isPrivatePage,
  parseBlogListPage,
} from "../../../src/infrastructure/lodestone/blogListParser.js";
import { parseCwlsMemberPage } from "../../../src/infrastructure/lodestone/cwlsMemberParser.js";
import { LodestoneParseError } from "../../../src/infrastructure/lodestone/parseError.js";
import { BASE_URL, readLodestoneFixture } from "../../helpers/fixtures.js";

const CWLS_URL =
  "https://jp.finalfantasyxiv.com/lodestone/crossworld_linkshell/0123456789abcdef0123456789abcdef01234567/";

describe("parseCwlsMemberPage", () => {
  it("1ページのみの一覧をパースする", () => {
    const page = parseCwlsMemberPage(
      readLodestoneFixture("cwls-members-single-page.html"),
      BASE_URL,
    );

    expect(page.members).toHaveLength(3);
    expect(page.members[0]).toEqual({
      characterId: "10000001",
      name: "Member01 Example",
      characterUrl: "https://jp.finalfantasyxiv.com/lodestone/character/10000001/",
      blogListUrl: "https://jp.finalfantasyxiv.com/lodestone/character/10000001/blog/",
      avatarUrl: "https://img2.finalfantasyxiv.com/f/dummy_face_01.jpg?1700000000",
    });
    expect(page.reportedTotal).toBe(3);
    expect(page.nextPageUrl).toBeUndefined();
  });

  it("次ページがあれば URL を返す", () => {
    const page = parseCwlsMemberPage(
      readLodestoneFixture("cwls-members-page1-of-2.html"),
      BASE_URL,
    );

    expect(page.members.map((m) => m.characterId)).toEqual(["10000001", "10000002", "10000003"]);
    expect(page.reportedTotal).toBe(4);
    expect(page.nextPageUrl).toBe(`${CWLS_URL}?page=2`);
  });

  it("最終ページでは次ページ URL がない", () => {
    const page = parseCwlsMemberPage(
      readLodestoneFixture("cwls-members-page2-of-2.html"),
      BASE_URL,
    );

    expect(page.members.map((m) => m.characterId)).toEqual(["10000004"]);
    expect(page.nextPageUrl).toBeUndefined();
  });

  it("総メンバー数の表示がなければ reportedTotal は undefined", () => {
    const html = readLodestoneFixture("cwls-members-single-page.html").replace(
      /<div class="parts__total">[^<]*<\/div>/,
      "",
    );
    expect(parseCwlsMemberPage(html, BASE_URL).reportedTotal).toBeUndefined();
  });

  it("メンバー要素からキャラ ID が取れなければ LodestoneParseError", () => {
    const html = readLodestoneFixture("cwls-members-single-page.html").replace(
      'href="/lodestone/character/10000002/"',
      'href="/somewhere/"',
    );
    expect(() => parseCwlsMemberPage(html, BASE_URL)).toThrow(LodestoneParseError);
  });
});

describe("parseBlogListPage", () => {
  it("記事をパースする（新しい順のまま）", () => {
    const entries = parseBlogListPage(
      readLodestoneFixture("blog-list-with-entries.html"),
      BASE_URL,
    );

    expect(entries).toHaveLength(3);
    expect(entries[0]).toEqual({
      entryId: "5000000",
      title: "Diary Title 1",
      url: "https://jp.finalfantasyxiv.com/lodestone/character/10000001/blog/5000000/",
      postedAt: 1767225600,
      thumbnailUrl: "https://lds-img.finalfantasyxiv.com/accimg2/dummy/thumb_1_110_110.jpg",
    });
    expect(entries[1]).toMatchObject({ entryId: "4999900", postedAt: 1767139200 });
    expect(entries[1]?.thumbnailUrl).toBeUndefined();
  });

  it("日記0件なら空配列", () => {
    expect(parseBlogListPage(readLodestoneFixture("blog-list-empty.html"), BASE_URL)).toEqual([]);
  });

  it("記事も0件表示もなければ構造の変化とみなして LodestoneParseError", () => {
    const html = readLodestoneFixture("blog-list-empty.html").replace("parts__zero", "changed");
    expect(() => parseBlogListPage(html, BASE_URL)).toThrow(LodestoneParseError);
  });

  it("記事の投稿日時が取れなければ LodestoneParseError", () => {
    const html = readLodestoneFixture("blog-list-with-entries.html").replace(
      "ldst_strftime(1767139200",
      "format_date(1767139200",
    );
    expect(() => parseBlogListPage(html, BASE_URL)).toThrow(LodestoneParseError);
  });
});

describe("isPrivatePage", () => {
  it("非公開のエラーページなら true", () => {
    expect(isPrivatePage(readLodestoneFixture("blog-list-private.html"))).toBe(true);
  });

  it("日記一覧や、非公開以外のエラーページなら false", () => {
    expect(isPrivatePage(readLodestoneFixture("blog-list-empty.html"))).toBe(false);
    const notFound = readLodestoneFixture("blog-list-private.html").replace(
      "このページは非公開に設定されています。",
      "お探しのページは見つかりません。",
    );
    expect(isPrivatePage(notFound)).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import {
  type LodestoneHttpClient,
  LodestoneHttpError,
} from "../../../src/infrastructure/lodestone/httpClient.js";
import { HttpLodestoneClient } from "../../../src/infrastructure/lodestone/lodestoneClient.js";
import { LodestoneParseError } from "../../../src/infrastructure/lodestone/parseError.js";
import { BASE_URL, readLodestoneFixture } from "../../helpers/fixtures.js";

const CWLS_ID = "0123456789abcdef0123456789abcdef01234567";
const CWLS_URL = `${BASE_URL}/lodestone/crossworld_linkshell/${CWLS_ID}/`;

/** 文字列なら 200 の HTML、オブジェクトならエラーレスポンス */
type FakePage = string | { status: number; body: string };

function fakeHttp(pages: Record<string, FakePage>) {
  const requested: string[] = [];
  const http = {
    async getHtml(url: string) {
      requested.push(url);
      const page = pages[url];
      if (page === undefined) throw new Error(`unexpected url: ${url}`);
      if (typeof page !== "string") throw new LodestoneHttpError(url, page.status, page.body);
      return page;
    },
  } as unknown as LodestoneHttpClient;
  return { http, requested };
}

const member = {
  characterId: "10000001",
  name: "Member01 Example",
  characterUrl: `${BASE_URL}/lodestone/character/10000001/`,
  blogListUrl: `${BASE_URL}/lodestone/character/10000001/blog/`,
};

describe("HttpLodestoneClient", () => {
  it("CWLS メンバーを全ページ分取得する", async () => {
    const { http, requested } = fakeHttp({
      [CWLS_URL]: readLodestoneFixture("cwls-members-page1-of-2.html"),
      [`${CWLS_URL}?page=2`]: readLodestoneFixture("cwls-members-page2-of-2.html"),
    });

    const result = await new HttpLodestoneClient(http, BASE_URL).fetchCwlsMembers(CWLS_ID);

    expect(requested).toEqual([CWLS_URL, `${CWLS_URL}?page=2`]);
    expect(result.members.map((m) => m.characterId)).toEqual([
      "10000001",
      "10000002",
      "10000003",
      "10000004",
    ]);
    expect(result.reportedTotal).toBe(4);
  });

  it("ページをまたいで同じメンバーが出ても重複させない", async () => {
    const page2 = readLodestoneFixture("cwls-members-page2-of-2.html").replaceAll(
      "10000004",
      "10000003",
    );
    const { http } = fakeHttp({
      [CWLS_URL]: readLodestoneFixture("cwls-members-page1-of-2.html"),
      [`${CWLS_URL}?page=2`]: page2,
    });

    const result = await new HttpLodestoneClient(http, BASE_URL).fetchCwlsMembers(CWLS_ID);

    expect(result.members.map((m) => m.characterId)).toEqual(["10000001", "10000002", "10000003"]);
  });

  it("ページ数が上限を超えたら LodestoneParseError", async () => {
    // 次ページが自分自身を指し続けるページ
    const loop = readLodestoneFixture("cwls-members-page1-of-2.html").replaceAll("?page=2", "");
    const { http } = fakeHttp({ [CWLS_URL]: loop });

    await expect(new HttpLodestoneClient(http, BASE_URL).fetchCwlsMembers(CWLS_ID)).rejects.toThrow(
      LodestoneParseError,
    );
  });

  it("メンバーの日記一覧を取得する", async () => {
    const { http, requested } = fakeHttp({
      [member.blogListUrl]: readLodestoneFixture("blog-list-with-entries.html"),
    });

    const entries = await new HttpLodestoneClient(http, BASE_URL).fetchBlogEntries(member);

    expect(requested).toEqual([member.blogListUrl]);
    expect(entries.map((e) => e.entryId)).toEqual(["5000000", "4999900", "4999800"]);
  });

  it("キャラクターが非公開なら日記0件として扱う", async () => {
    const { http } = fakeHttp({
      [member.blogListUrl]: { status: 403, body: readLodestoneFixture("blog-list-private.html") },
    });

    const entries = await new HttpLodestoneClient(http, BASE_URL).fetchBlogEntries(member);

    expect(entries).toEqual([]);
  });

  it("非公開以外の 403 はそのまま投げる", async () => {
    const { http } = fakeHttp({ [member.blogListUrl]: { status: 403, body: "Forbidden" } });

    await expect(
      new HttpLodestoneClient(http, BASE_URL).fetchBlogEntries(member),
    ).rejects.toBeInstanceOf(LodestoneHttpError);
  });
});

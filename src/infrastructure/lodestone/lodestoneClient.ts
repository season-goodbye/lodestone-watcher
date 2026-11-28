import type { CwlsMemberList, LodestoneClient } from "../../application/ports.js";
import type { BlogEntry } from "../../domain/blogEntry.js";
import type { Member } from "../../domain/member.js";
import { isPrivatePage, parseBlogListPage } from "./blogListParser.js";
import { parseCwlsMemberPage } from "./cwlsMemberParser.js";
import { type LodestoneHttpClient, LodestoneHttpError } from "./httpClient.js";
import { LodestoneParseError } from "./parseError.js";

/** Page limit to prevent infinite loops (50 members per page) */
const MAX_MEMBER_PAGES = 40;

export class HttpLodestoneClient implements LodestoneClient {
  constructor(
    private readonly http: LodestoneHttpClient,
    private readonly baseUrl: string,
  ) {}

  async fetchCwlsMembers(cwlsId: string): Promise<CwlsMemberList> {
    // ページ取得中の加入・脱退で同じメンバーが2ページに出ることがあるため、ID で重複を除く
    const members = new Map<string, Member>();
    let reportedTotal: number | undefined;
    let url: string | undefined = new URL(`/lodestone/crossworld_linkshell/${cwlsId}/`, this.baseUrl).toString();

    for (let page = 1; url !== undefined; page++) {
      if (page > MAX_MEMBER_PAGES) {
        throw new LodestoneParseError(`CWLS member list exceeded ${MAX_MEMBER_PAGES} pages`);
      }
      const parsed = parseCwlsMemberPage(await this.http.getHtml(url), this.baseUrl);
      for (const member of parsed.members) {
        if (!members.has(member.characterId)) {
          members.set(member.characterId, member);
        }
      }
      reportedTotal ??= parsed.reportedTotal;
      url = parsed.nextPageUrl;
    }

    return { members: [...members.values()], reportedTotal };
  }

  /** Treats a private character as having no blog entries */
  async fetchBlogEntries(member: Member): Promise<BlogEntry[]> {
    try {
      return parseBlogListPage(await this.http.getHtml(member.blogListUrl), this.baseUrl);
    } catch (error) {
      if (error instanceof LodestoneHttpError && error.status === 403 && isPrivatePage(error.body)) {
        return [];
      }
      throw error;
    }
  }
}

import { describe, expect, it } from "vitest";
import { isMemberListIncomplete, type Member } from "../../src/domain/member.js";

const member = (n: number): Member => ({
  characterId: String(10000000 + n),
  name: `Member${n} Example`,
  characterUrl: `https://jp.finalfantasyxiv.com/lodestone/character/${10000000 + n}/`,
  blogListUrl: `https://jp.finalfantasyxiv.com/lodestone/character/${10000000 + n}/blog/`,
});

describe("isMemberListIncomplete", () => {
  const members = [member(1), member(2), member(3)];

  it("0人なら不完全", () => {
    expect(isMemberListIncomplete([], undefined)).toBe(true);
    expect(isMemberListIncomplete([], 0)).toBe(true);
  });

  it("総数 > パースした人数なら不完全", () => {
    expect(isMemberListIncomplete(members, 4)).toBe(true);
  });

  it("総数 = パースした人数なら完全", () => {
    expect(isMemberListIncomplete(members, 3)).toBe(false);
  });

  it("総数 < パースした人数（取得中の加入）は完全とみなす", () => {
    expect(isMemberListIncomplete(members, 2)).toBe(false);
  });

  it("総数が取得できない場合は判定をスキップする", () => {
    expect(isMemberListIncomplete(members, undefined)).toBe(false);
  });
});

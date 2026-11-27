import { describe, expect, it } from "vitest";
import type { BlogEntry } from "../../src/domain/blogEntry.js";
import type { Member } from "../../src/domain/member.js";
import {
  createEmptyState,
  detectNewEntries,
  findMemberState,
  type MemberState,
  markEntryNotified,
  NOTIFIED_ENTRY_HISTORY_LIMIT,
  recordNewMember,
  removeLeftMembers,
  type WatchState,
} from "../../src/domain/watchState.js";

const NOW = new Date("2026-11-27T12:00:00.000Z");
const LATER = new Date("2026-11-27T12:15:00.000Z");

const member = (n: number, name = `Member${n} Example`): Member => ({
  characterId: String(10000000 + n),
  name,
  characterUrl: `https://jp.finalfantasyxiv.com/lodestone/character/${10000000 + n}/`,
  blogListUrl: `https://jp.finalfantasyxiv.com/lodestone/character/${10000000 + n}/blog/`,
});

const entry = (id: number, postedAt: number): BlogEntry => ({
  entryId: String(id),
  title: `Diary ${id}`,
  url: `https://jp.finalfantasyxiv.com/lodestone/character/10000001/blog/${id}/`,
  postedAt,
});

const memberState = (overrides: Partial<MemberState> = {}): MemberState => ({
  characterId: "10000001",
  name: "Member1 Example",
  blogListUrl: "https://jp.finalfantasyxiv.com/lodestone/character/10000001/blog/",
  latestPostedAt: 1000,
  notifiedEntryIds: ["100"],
  ...overrides,
});

const stateWith = (...members: MemberState[]): WatchState => ({
  ...createEmptyState("cwls", NOW),
  members: Object.fromEntries(members.map((m) => [m.characterId, m])),
});

describe("createEmptyState", () => {
  it("メンバーなしの状態を作る", () => {
    expect(createEmptyState("cwls", NOW)).toEqual({
      version: 1,
      cwlsId: "cwls",
      updatedAt: "2026-11-27T12:00:00.000Z",
      members: {},
    });
  });
});

describe("detectNewEntries", () => {
  it("latestPostedAt より新しく、未通知の記事を古い順に返す", () => {
    const entries = [entry(103, 1300), entry(102, 1200), entry(100, 1000), entry(99, 900)];
    expect(detectNewEntries(memberState(), entries, 5).map((e) => e.entryId)).toEqual([
      "102",
      "103",
    ]);
  });

  it("新しくても通知済み ID は除外する", () => {
    const state = memberState({ notifiedEntryIds: ["100", "102"] });
    const entries = [entry(103, 1300), entry(102, 1200)];
    expect(detectNewEntries(state, entries, 5).map((e) => e.entryId)).toEqual(["103"]);
  });

  it("latestPostedAt と同じ日時の記事は新着としない", () => {
    expect(detectNewEntries(memberState(), [entry(101, 1000)], 5)).toEqual([]);
  });

  it("latestPostedAt が null（記事なしで記録済み）なら未通知の記事をすべて新着とする", () => {
    const state = memberState({ latestPostedAt: null, notifiedEntryIds: [] });
    const entries = [entry(2, 200), entry(1, 100)];
    expect(detectNewEntries(state, entries, 5).map((e) => e.entryId)).toEqual(["1", "2"]);
  });

  it("上限を超えた場合は古い順に limit 件だけ返す", () => {
    const entries = [entry(104, 1400), entry(103, 1300), entry(102, 1200), entry(101, 1100)];
    expect(detectNewEntries(memberState(), entries, 2).map((e) => e.entryId)).toEqual([
      "101",
      "102",
    ]);
  });

  it("記事がなければ空", () => {
    expect(detectNewEntries(memberState(), [], 5)).toEqual([]);
  });
});

describe("recordNewMember", () => {
  it("最新の投稿日時と記事 ID を記録する", () => {
    const state = recordNewMember(
      createEmptyState("cwls", NOW),
      member(1),
      [entry(3, 300), entry(1, 100), entry(2, 200)],
      LATER,
    );
    expect(findMemberState(state, "10000001")).toEqual({
      characterId: "10000001",
      name: "Member1 Example",
      blogListUrl: "https://jp.finalfantasyxiv.com/lodestone/character/10000001/blog/",
      latestPostedAt: 300,
      notifiedEntryIds: ["1", "2", "3"],
    });
    expect(state.updatedAt).toBe(LATER.toISOString());
  });

  it("記事がなければ latestPostedAt は null", () => {
    const state = recordNewMember(createEmptyState("cwls", NOW), member(1), [], LATER);
    expect(findMemberState(state, "10000001")).toMatchObject({
      latestPostedAt: null,
      notifiedEntryIds: [],
    });
  });

  it("記事 ID は新しい方から上限件数まで保持する", () => {
    const entries = Array.from({ length: NOTIFIED_ENTRY_HISTORY_LIMIT + 5 }, (_, i) =>
      entry(i + 1, (i + 1) * 100),
    );
    const state = recordNewMember(createEmptyState("cwls", NOW), member(1), entries, LATER);
    const ids = findMemberState(state, "10000001")?.notifiedEntryIds ?? [];
    expect(ids).toHaveLength(NOTIFIED_ENTRY_HISTORY_LIMIT);
    expect(ids.at(0)).toBe("6");
    expect(ids.at(-1)).toBe(String(NOTIFIED_ENTRY_HISTORY_LIMIT + 5));
  });

  it("元の状態を変更しない", () => {
    const original = createEmptyState("cwls", NOW);
    recordNewMember(original, member(1), [entry(1, 100)], LATER);
    expect(original.members).toEqual({});
  });
});

describe("markEntryNotified", () => {
  it("記事 ID を末尾に追加し、latestPostedAt を更新する", () => {
    const state = markEntryNotified(stateWith(memberState()), member(1), entry(101, 1100), LATER);
    expect(findMemberState(state, "10000001")).toMatchObject({
      latestPostedAt: 1100,
      notifiedEntryIds: ["100", "101"],
    });
    expect(state.updatedAt).toBe(LATER.toISOString());
  });

  it("latestPostedAt より古い記事でも latestPostedAt は戻さない", () => {
    const state = markEntryNotified(stateWith(memberState()), member(1), entry(50, 500), LATER);
    expect(findMemberState(state, "10000001")?.latestPostedAt).toBe(1000);
  });

  it("latestPostedAt が null なら記事の投稿日時になる", () => {
    const base = stateWith(memberState({ latestPostedAt: null, notifiedEntryIds: [] }));
    const state = markEntryNotified(base, member(1), entry(1, 100), LATER);
    expect(findMemberState(state, "10000001")?.latestPostedAt).toBe(100);
  });

  it("通知済み ID が重複しない", () => {
    const state = markEntryNotified(stateWith(memberState()), member(1), entry(100, 1000), LATER);
    expect(findMemberState(state, "10000001")?.notifiedEntryIds).toEqual(["100"]);
  });

  it("通知済み ID は上限件数を超えたら古いものから捨てる", () => {
    const ids = Array.from({ length: NOTIFIED_ENTRY_HISTORY_LIMIT }, (_, i) => String(i + 1));
    const base = stateWith(memberState({ notifiedEntryIds: ids }));
    const state = markEntryNotified(base, member(1), entry(999, 2000), LATER);
    const result = findMemberState(state, "10000001")?.notifiedEntryIds ?? [];
    expect(result).toHaveLength(NOTIFIED_ENTRY_HISTORY_LIMIT);
    expect(result.at(0)).toBe("2");
    expect(result.at(-1)).toBe("999");
  });

  it("キャラ名を最新の値に更新する", () => {
    const state = markEntryNotified(
      stateWith(memberState()),
      member(1, "Renamed Example"),
      entry(101, 1100),
      LATER,
    );
    expect(findMemberState(state, "10000001")?.name).toBe("Renamed Example");
  });

  it("状態に存在しないメンバーはエラー", () => {
    expect(() =>
      markEntryNotified(createEmptyState("cwls", NOW), member(1), entry(1, 100), LATER),
    ).toThrow("Member state not found: 10000001");
  });

  it("元の状態を変更しない", () => {
    const original = stateWith(memberState());
    markEntryNotified(original, member(1), entry(101, 1100), LATER);
    expect(findMemberState(original, "10000001")?.notifiedEntryIds).toEqual(["100"]);
  });
});

describe("removeLeftMembers", () => {
  const m1 = memberState({ characterId: "10000001" });
  const m2 = memberState({ characterId: "10000002" });
  const m3 = memberState({ characterId: "10000003" });

  it("現在のメンバーにいないキャラを削除する", () => {
    const result = removeLeftMembers(stateWith(m1, m2, m3), [member(1), member(3)], LATER);
    expect(Object.keys(result.state.members)).toEqual(["10000001", "10000003"]);
    expect(result.removedCharacterIds).toEqual(["10000002"]);
    expect(result.state.updatedAt).toBe(LATER.toISOString());
  });

  it("状態にいない現在のメンバーは追加しない", () => {
    const result = removeLeftMembers(stateWith(m1), [member(1), member(2)], LATER);
    expect(Object.keys(result.state.members)).toEqual(["10000001"]);
  });

  it("削除対象がいなければ同じ状態オブジェクトを返す", () => {
    const original = stateWith(m1, m2);
    const result = removeLeftMembers(original, [member(1), member(2)], LATER);
    expect(result.state).toBe(original);
    expect(result.removedCharacterIds).toEqual([]);
  });
});

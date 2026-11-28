import { beforeEach, describe, expect, it } from "vitest";
import { runWithContext } from "../../src/application/context.js";
import {
  type CwlsMemberList,
  type LoadedState,
  type LodestoneClient,
  type Logger,
  type Notifier,
  StateConflictError,
  type StateRepository,
  type StateVersion,
} from "../../src/application/ports.js";
import {
  CwlsMismatchError,
  MemberListIncompleteError,
  type WatchBlogUpdatesDeps,
  type WatchBlogUpdatesOptions,
  watchBlogUpdates,
} from "../../src/application/watchBlogUpdates.js";
import type { BlogEntry } from "../../src/domain/blogEntry.js";
import type { Member } from "../../src/domain/member.js";
import { createEmptyState, type WatchState } from "../../src/domain/watchState.js";

const CWLS_ID = "0123456789abcdef0123456789abcdef01234567";
const OPTIONS = { cwlsId: CWLS_ID, maxNotificationsPerMember: 5 };

const member = (n: number): Member => ({
  characterId: String(10000000 + n),
  name: `Member${n} Example`,
  characterUrl: `https://jp.finalfantasyxiv.com/lodestone/character/${10000000 + n}/`,
  blogListUrl: `https://jp.finalfantasyxiv.com/lodestone/character/${10000000 + n}/blog/`,
});

const entry = (id: number, postedAt: number): BlogEntry => ({
  entryId: String(id),
  title: `Diary ${id}`,
  url: `https://jp.finalfantasyxiv.com/lodestone/character/10000001/blog/${id}/`,
  postedAt,
});

class FakeLodestone implements LodestoneClient {
  members: Member[] = [];
  reportedTotal: number | undefined;
  memberListError: Error | undefined;
  blogs = new Map<string, BlogEntry[]>();
  blogErrors = new Set<string>();

  async fetchCwlsMembers(): Promise<CwlsMemberList> {
    if (this.memberListError) throw this.memberListError;
    return { members: this.members, reportedTotal: this.reportedTotal };
  }

  async fetchBlogEntries(m: Member): Promise<BlogEntry[]> {
    if (this.blogErrors.has(m.characterId)) throw new Error("fetch failed");
    return this.blogs.get(m.characterId) ?? [];
  }
}

class FakeNotifier implements Notifier {
  /** Delivered entries, flattened across notifications */
  sent: { characterId: string; entryId: string }[] = [];
  /** Entry IDs per notification */
  batches: string[][] = [];
  /** Notifications containing these entries fail */
  failingEntryIds = new Set<string>();

  async notifyNewEntries(m: Member, entries: readonly BlogEntry[]): Promise<void> {
    if (entries.some((e) => this.failingEntryIds.has(e.entryId))) throw new Error("webhook failed");
    this.batches.push(entries.map((e) => e.entryId));
    for (const e of entries) this.sent.push({ characterId: m.characterId, entryId: e.entryId });
  }
}

class InMemoryStateRepository implements StateRepository {
  stored: LoadedState | null = null;
  saveCount = 0;
  forceConflict = false;

  async load(): Promise<LoadedState | null> {
    return this.stored === null ? null : structuredClone(this.stored);
  }

  async save(state: WatchState, expectedVersion: StateVersion | null): Promise<StateVersion> {
    if (this.forceConflict || expectedVersion !== (this.stored?.version ?? null)) {
      throw new StateConflictError("conflict");
    }
    const version = String(Number(this.stored?.version ?? "0") + 1);
    this.stored = { state: structuredClone(state), version };
    this.saveCount++;
    return version;
  }

  get state(): WatchState | undefined {
    return this.stored?.state;
  }
}

/** Logger that records emitted logs */
class RecordingLogger implements Logger {
  entries: { level: string; message: string; fields: Record<string, unknown> | undefined }[] = [];
  debug = this.record("debug");
  info = this.record("info");
  warn = this.record("warn");
  error = this.record("error");

  private record(level: string) {
    return (message: string, fields?: Record<string, unknown>) => {
      this.entries.push({ level, message, fields });
    };
  }

  find(message: string) {
    return this.entries.find((entry) => entry.message === message);
  }
}

const NOW = new Date("2026-11-27T12:00:00.000Z");

let lodestone: FakeLodestone;
let notifier: FakeNotifier;
let repository: InMemoryStateRepository;
let logger: RecordingLogger;
let deps: WatchBlogUpdatesDeps;

/** Runs the use case inside an ExecutionContext (logger and fixed clock) */
const watch = (options: WatchBlogUpdatesOptions = OPTIONS) =>
  runWithContext({ logger, now: () => NOW }, () => watchBlogUpdates(deps, options));

beforeEach(() => {
  lodestone = new FakeLodestone();
  notifier = new FakeNotifier();
  repository = new InMemoryStateRepository();
  logger = new RecordingLogger();
  deps = { lodestone, notifier, stateRepository: repository };
});

/** Prepares a state where the members are already recorded */
async function recordInitialState(members: Member[], blogs: Record<string, BlogEntry[]>) {
  lodestone.members = members;
  lodestone.blogs = new Map(Object.entries(blogs));
  await watch();
  notifier.sent = [];
  notifier.batches = [];
  repository.saveCount = 0;
}

describe("watchBlogUpdates", () => {
  describe("初回実行・新規メンバー", () => {
    it("状態がなければ全員を記録だけして、最後に1回保存する", async () => {
      lodestone.members = [member(1), member(2)];
      lodestone.blogs.set("10000001", [entry(101, 1100), entry(100, 1000)]);

      const result = await watch();

      expect(notifier.sent).toEqual([]);
      expect(repository.saveCount).toBe(1);
      expect(repository.state?.cwlsId).toBe(CWLS_ID);
      expect(repository.state?.members["10000001"]?.latestPostedAt).toBe(1100);
      expect(repository.state?.members["10000002"]?.latestPostedAt).toBeNull();
      expect(result).toMatchObject({ memberCount: 2, newMemberCount: 2, notifiedEntryCount: 0 });
    });

    it("新規メンバーの記録は、通知時の保存にまとめる", async () => {
      await recordInitialState([member(1)], { "10000001": [entry(100, 1000)] });
      lodestone.members = [member(2), member(1)];
      lodestone.blogs.set("10000001", [entry(101, 1100), entry(100, 1000)]);
      lodestone.blogs.set("10000002", [entry(200, 2000)]);

      await watch();

      expect(notifier.sent).toEqual([{ characterId: "10000001", entryId: "101" }]);
      expect(repository.saveCount).toBe(1);
      expect(repository.state?.members["10000002"]?.latestPostedAt).toBe(2000);
    });
  });

  describe("新着の通知", () => {
    it("既存メンバーの新着をメンバーごとに1回の通知（古い順）にまとめ、メンバーごとに保存する", async () => {
      await recordInitialState([member(1), member(2)], {
        "10000001": [entry(100, 1000)],
        "10000002": [entry(200, 2000)],
      });
      lodestone.blogs.set("10000001", [entry(102, 1200), entry(101, 1100), entry(100, 1000)]);
      lodestone.blogs.set("10000002", [entry(201, 2100), entry(200, 2000)]);

      const result = await watch();

      expect(notifier.sent).toEqual([
        { characterId: "10000001", entryId: "101" },
        { characterId: "10000001", entryId: "102" },
        { characterId: "10000002", entryId: "201" },
      ]);
      expect(notifier.batches).toEqual([["101", "102"], ["201"]]);
      expect(repository.saveCount).toBe(2);
      expect(repository.state?.members["10000001"]?.latestPostedAt).toBe(1200);
      expect(result.notifiedEntryCount).toBe(3);
    });

    it("新着がなければ保存しない", async () => {
      await recordInitialState([member(1)], { "10000001": [entry(100, 1000)] });

      await watch();

      expect(notifier.sent).toEqual([]);
      expect(repository.saveCount).toBe(0);
    });

    it("同じ内容で再実行しても重複通知しない", async () => {
      await recordInitialState([member(1)], { "10000001": [entry(100, 1000)] });
      lodestone.blogs.set("10000001", [entry(101, 1100), entry(100, 1000)]);

      await watch();
      await watch();

      expect(notifier.sent).toEqual([{ characterId: "10000001", entryId: "101" }]);
    });

    it("1メンバーあたりの通知は新しい方から上限件数までで、それより古い新着は通知しない", async () => {
      await recordInitialState([member(1)], { "10000001": [entry(100, 1000)] });
      lodestone.blogs.set("10000001", [entry(103, 1300), entry(102, 1200), entry(101, 1100), entry(100, 1000)]);
      const options = { ...OPTIONS, maxNotificationsPerMember: 2 };

      await watch(options);
      expect(notifier.sent.map((s) => s.entryId)).toEqual(["102", "103"]);

      await watch(options);
      expect(notifier.sent.map((s) => s.entryId)).toEqual(["102", "103"]);
    });

    it("記事なしで記録したメンバーの過去の日記が見えるようになっても、新しい方から上限件数だけ通知する", async () => {
      // 非公開のキャラは記事0件として記録される
      await recordInitialState([member(1)], {});
      lodestone.blogs.set("10000001", [entry(103, 1300), entry(102, 1200), entry(101, 1100), entry(100, 1000)]);
      const options = { ...OPTIONS, maxNotificationsPerMember: 2 };

      await watch(options);
      await watch(options);

      expect(notifier.batches).toEqual([["102", "103"]]);
    });
  });

  describe("部分的な失敗", () => {
    it("日記一覧の取得に失敗したメンバーはスキップし、状態は前回のまま", async () => {
      await recordInitialState([member(1), member(2)], {
        "10000001": [entry(100, 1000)],
        "10000002": [entry(200, 2000)],
      });
      lodestone.blogErrors.add("10000001");
      lodestone.blogs.set("10000002", [entry(201, 2100), entry(200, 2000)]);

      const result = await watch();

      expect(notifier.sent).toEqual([{ characterId: "10000002", entryId: "201" }]);
      expect(repository.state?.members["10000001"]?.latestPostedAt).toBe(1000);
      expect(result.skippedMemberCount).toBe(1);
    });

    it("日記一覧の取得に失敗した新規メンバーは記録しない", async () => {
      lodestone.members = [member(1)];
      lodestone.blogErrors.add("10000001");

      await watch();

      expect(repository.state?.members["10000001"]).toBeUndefined();
    });

    it("通知に失敗したら、そのメンバーの記事はまとめて次回に再試行する", async () => {
      await recordInitialState([member(1), member(2)], {
        "10000001": [entry(100, 1000)],
        "10000002": [entry(200, 2000)],
      });
      lodestone.blogs.set("10000001", [entry(102, 1200), entry(101, 1100), entry(100, 1000)]);
      lodestone.blogs.set("10000002", [entry(201, 2100), entry(200, 2000)]);
      notifier.failingEntryIds.add("101");

      const result = await watch();

      expect(notifier.sent).toEqual([{ characterId: "10000002", entryId: "201" }]);
      expect(repository.state?.members["10000001"]?.latestPostedAt).toBe(1000);
      expect(result.notificationFailedMemberCount).toBe(1);

      notifier.failingEntryIds.clear();
      await watch();

      expect(notifier.batches).toEqual([["201"], ["101", "102"]]);
    });

    it("通知に失敗したメンバーは、状態を更新せず保存もしない", async () => {
      await recordInitialState([member(1)], { "10000001": [entry(100, 1000)] });
      lodestone.blogs.set("10000001", [entry(102, 1200), entry(101, 1100), entry(100, 1000)]);
      notifier.failingEntryIds.add("102");

      const result = await watch();

      expect(repository.saveCount).toBe(0);
      expect(repository.state?.members["10000001"]?.latestPostedAt).toBe(1000);
      expect(result).toMatchObject({ notifiedEntryCount: 0, notificationFailedMemberCount: 1 });
    });
  });

  describe("ログ", () => {
    it("メンバーごとの処理のログにはキャラ ID と名前が自動で付く", async () => {
      await recordInitialState([member(1)], { "10000001": [entry(100, 1000)] });
      lodestone.blogs.set("10000001", [entry(101, 1100), entry(100, 1000)]);

      await watch();

      expect(logger.find("Notified new entries")?.fields).toEqual({
        characterId: "10000001",
        name: "Member1 Example",
        entryIds: ["101"],
      });
      // メンバーの処理の外のログには付かない
      expect(logger.find("Finished watching blog updates")?.fields).not.toHaveProperty("characterId");
    });
  });

  describe("脱退メンバー", () => {
    it("CWLS から抜けたメンバーを状態から削除して保存する", async () => {
      await recordInitialState([member(1), member(2)], {});
      lodestone.members = [member(1)];

      const result = await watch();

      expect(Object.keys(repository.state?.members ?? {})).toEqual(["10000001"]);
      expect(repository.saveCount).toBe(1);
      expect(result.removedMemberCount).toBe(1);
    });
  });

  describe("中断するケース", () => {
    it("メンバー一覧の取得に失敗したら、通知も保存もせず例外を投げる", async () => {
      await recordInitialState([member(1)], {});
      lodestone.memberListError = new Error("maintenance");

      await expect(watch()).rejects.toThrow("maintenance");
      expect(repository.saveCount).toBe(0);
    });

    it("メンバーが0人なら MemberListIncompleteError", async () => {
      await recordInitialState([member(1)], {});
      lodestone.members = [];

      await expect(watch()).rejects.toThrow(MemberListIncompleteError);
      expect(repository.state?.members["10000001"]).toBeDefined();
    });

    it("総数 > パースした人数なら MemberListIncompleteError", async () => {
      lodestone.members = [member(1)];
      lodestone.reportedTotal = 2;

      await expect(watch()).rejects.toThrow(MemberListIncompleteError);
      expect(repository.saveCount).toBe(0);
    });

    it("状態の CWLS ID が設定と違えば CwlsMismatchError", async () => {
      repository.stored = { state: createEmptyState("another-cwls", new Date()), version: "1" };

      await expect(watch()).rejects.toThrow(CwlsMismatchError);
      expect(repository.state?.cwlsId).toBe("another-cwls");
    });

    it("保存が競合したら StateConflictError で中断する", async () => {
      await recordInitialState([member(1), member(2)], {
        "10000001": [entry(100, 1000)],
        "10000002": [entry(200, 2000)],
      });
      lodestone.blogs.set("10000001", [entry(101, 1100), entry(100, 1000)]);
      lodestone.blogs.set("10000002", [entry(201, 2100), entry(200, 2000)]);
      repository.forceConflict = true;

      await expect(watch()).rejects.toThrow(StateConflictError);
      expect(notifier.sent).toEqual([{ characterId: "10000001", entryId: "101" }]);
    });
  });
});

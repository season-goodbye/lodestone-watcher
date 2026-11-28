import type { Bucket } from "@google-cloud/storage";
import { describe, expect, it } from "vitest";
import { StateConflictError } from "../../../src/application/ports.js";
import type { WatchState } from "../../../src/domain/watchState.js";
import {
  GcsStateRepository,
  InvalidStateError,
  parseState,
  serializeState,
} from "../../../src/infrastructure/storage/gcsStateRepository.js";

const state: WatchState = {
  version: 1,
  cwlsId: "0123456789abcdef0123456789abcdef01234567",
  updatedAt: "2026-11-27T12:00:00.000Z",
  members: {
    "10000001": {
      characterId: "10000001",
      name: "Member01 Example",
      blogListUrl: "https://jp.finalfantasyxiv.com/lodestone/character/10000001/blog/",
      latestPostedAt: 1767225600,
    },
    "10000002": {
      characterId: "10000002",
      name: "Member02 Example",
      blogListUrl: "https://jp.finalfantasyxiv.com/lodestone/character/10000002/blog/",
      latestPostedAt: null,
    },
  },
};

const httpError = (code: number) => Object.assign(new Error(`HTTP ${code}`), { code });

/** GCS fake that implements only what GcsStateRepository uses */
class FakeBucket {
  objects = new Map<string, { contents: string; generation: number }>();
  saveCalls: { name: string; options: unknown }[] = [];
  private nextGeneration = 100;

  file(name: string, options: { generation?: string } = {}) {
    const bucket = this;
    return {
      metadata: {} as { generation?: string },
      async getMetadata() {
        const object = bucket.objects.get(name);
        if (object === undefined) throw httpError(404);
        return [{ generation: String(object.generation) }];
      },
      async download() {
        const object = bucket.objects.get(name);
        if (object === undefined || String(object.generation) !== options.generation) {
          throw httpError(404);
        }
        return [Buffer.from(object.contents, "utf8")];
      },
      async save(contents: string, saveOptions: { preconditionOpts: { ifGenerationMatch: string | number } }) {
        bucket.saveCalls.push({ name, options: saveOptions });
        const current = bucket.objects.get(name)?.generation ?? 0;
        if (String(current) !== String(saveOptions.preconditionOpts.ifGenerationMatch)) {
          throw httpError(412);
        }
        const generation = bucket.nextGeneration++;
        bucket.objects.set(name, { contents, generation });
        this.metadata = { generation: String(generation) };
      },
    };
  }

  asBucket(): Bucket {
    return this as unknown as Bucket;
  }
}

describe("parseState / serializeState", () => {
  it("シリアライズした状態をパースすると元に戻る", () => {
    expect(parseState(serializeState(state))).toEqual(state);
  });

  it("JSON 上は members を配列、latestPostedAt を JST の ISO 8601 で書き出す", () => {
    expect(JSON.parse(serializeState(state))).toEqual({
      version: 1,
      cwlsId: state.cwlsId,
      // updatedAt はそのまま
      updatedAt: state.updatedAt,
      members: [
        {
          characterId: "10000001",
          name: "Member01 Example",
          blogListUrl: "https://jp.finalfantasyxiv.com/lodestone/character/10000001/blog/",
          latestPostedAt: "2026-01-01T09:00:00+09:00",
        },
        {
          characterId: "10000002",
          name: "Member02 Example",
          blogListUrl: "https://jp.finalfantasyxiv.com/lodestone/character/10000002/blog/",
          latestPostedAt: null,
        },
      ],
    });
  });

  it("同じキャラ ID が重複していれば InvalidStateError", () => {
    const json = JSON.parse(serializeState(state));
    json.members.push({ ...json.members[0], name: "Duplicate" });
    expect(() => parseState(JSON.stringify(json))).toThrow(/Duplicate characterId: 10000001/);
  });

  it("latestPostedAt は他のオフセットやミリ秒付きでも読み込める", () => {
    const json = serializeState(state).replace("2026-01-01T09:00:00+09:00", "2026-01-01T00:00:00.900Z");
    expect(parseState(json).members["10000001"]?.latestPostedAt).toBe(1767225600);
  });

  it("latestPostedAt が数値（UNIX 秒）なら InvalidStateError", () => {
    const json = serializeState(state).replace('"2026-01-01T09:00:00+09:00"', "1767225600");
    expect(() => parseState(json)).toThrow(InvalidStateError);
  });

  it("JSON として壊れていれば InvalidStateError", () => {
    expect(() => parseState("{")).toThrow(InvalidStateError);
  });

  it("スキーマと合わなければ InvalidStateError", () => {
    const broken = { ...state, members: [{ characterId: "10000001" }] };
    expect(() => parseState(JSON.stringify(broken))).toThrow(InvalidStateError);
    // 旧形式（キャラ ID をキーにしたオブジェクト）は受け付けない
    expect(() => parseState(JSON.stringify(state))).toThrow(InvalidStateError);
    expect(() => parseState(JSON.stringify({ ...state, version: 2 }))).toThrow(InvalidStateError);
  });
});

describe("GcsStateRepository", () => {
  it("オブジェクトがなければ null", async () => {
    const repository = new GcsStateRepository(new FakeBucket().asBucket(), "state.json");
    await expect(repository.load()).resolves.toBeNull();
  });

  it("状態と世代番号を読み込む", async () => {
    const bucket = new FakeBucket();
    bucket.objects.set("state.json", { contents: serializeState(state), generation: 42 });

    const loaded = await new GcsStateRepository(bucket.asBucket(), "state.json").load();

    expect(loaded).toEqual({ state, version: "42" });
  });

  it("中身が不正なら InvalidStateError", async () => {
    const bucket = new FakeBucket();
    bucket.objects.set("state.json", { contents: "not json", generation: 42 });

    await expect(new GcsStateRepository(bucket.asBucket(), "state.json").load()).rejects.toThrow(InvalidStateError);
  });

  it("新規作成時は ifGenerationMatch=0 で保存し、新しい世代番号を返す", async () => {
    const bucket = new FakeBucket();
    const repository = new GcsStateRepository(bucket.asBucket(), "local/state.json");

    const version = await repository.save(state, null);

    expect(version).toBe("100");
    expect(bucket.saveCalls[0]?.options).toMatchObject({
      contentType: "application/json",
      resumable: false,
      preconditionOpts: { ifGenerationMatch: 0 },
    });
    await expect(repository.load()).resolves.toEqual({ state, version: "100" });
  });

  it("世代番号を指定して上書き保存できる", async () => {
    const bucket = new FakeBucket();
    const repository = new GcsStateRepository(bucket.asBucket(), "state.json");
    const first = await repository.save(state, null);

    const second = await repository.save({ ...state, updatedAt: "2026-11-27T12:15:00.000Z" }, first);

    expect(second).toBe("101");
  });

  it("世代番号が一致しなければ StateConflictError", async () => {
    const bucket = new FakeBucket();
    const repository = new GcsStateRepository(bucket.asBucket(), "state.json");
    await repository.save(state, null);

    await expect(repository.save(state, "999")).rejects.toThrow(StateConflictError);
    await expect(repository.save(state, null)).rejects.toThrow(StateConflictError);
  });

  it("412 以外のエラーはそのまま投げる", async () => {
    const bucket = new FakeBucket();
    const file = bucket.file("state.json");
    file.save = async () => {
      throw httpError(500);
    };
    bucket.file = () => file;

    await expect(new GcsStateRepository(bucket.asBucket(), "state.json").save(state, null)).rejects.toThrow("HTTP 500");
  });
});

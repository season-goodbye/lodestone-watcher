import type { Bucket } from "@google-cloud/storage";
import { z } from "zod";
import { type LoadedState, StateConflictError, type StateRepository, type StateVersion } from "../../application/ports.js";
import type { MemberState, WatchState } from "../../domain/watchState.js";

/** 状態 JSON 上の投稿日時のタイムゾーン。日本語圏で手で読み書きしやすいよう JST 固定 */
const JST_OFFSET = "+09:00";
const JST_OFFSET_SECONDS = 9 * 60 * 60;

/** UNIX 秒 → `2026-01-01T09:00:00+09:00` 形式 */
function formatJstIso(unixSeconds: number): string {
  const shifted = new Date((unixSeconds + JST_OFFSET_SECONDS) * 1000);
  return `${shifted.toISOString().slice(0, 19)}${JST_OFFSET}`;
}

/**
 * JSON 上は ISO 8601（JST）、アプリ内では UNIX 秒として扱う日時。
 * 手で編集しやすいよう、読み込み時は他のオフセットやミリ秒付きも受け付ける
 */
const unixSecondsAsJstIso = z.codec(z.iso.datetime({ offset: true }), z.number().int().nonnegative(), {
  decode: (iso) => Math.floor(Date.parse(iso) / 1000),
  encode: formatJstIso,
});

const memberStateSchema = z.object({
  characterId: z.string().min(1),
  name: z.string(),
  blogListUrl: z.url(),
  latestPostedAt: unixSecondsAsJstIso.nullable(),
});

/**
 * JSON 上は配列（手で読み書きしやすい）、アプリ内ではキャラ ID をキーにしたオブジェクトとして扱うメンバー一覧。
 * 配列では同じキャラが重複しうるため、読み込み時に検証する
 */
const membersAsArray = z.codec(
  z.array(memberStateSchema).superRefine((members, ctx) => {
    const seen = new Set<string>();
    for (const [index, member] of members.entries()) {
      if (seen.has(member.characterId)) {
        ctx.addIssue({ code: "custom", message: `Duplicate characterId: ${member.characterId}`, path: [index, "characterId"] });
      }
      seen.add(member.characterId);
    }
  }),
  // 各要素は配列側のスキーマで検証済み
  z.record(z.string(), z.custom<MemberState>()),
  {
    decode: (members) => Object.fromEntries(members.map((member) => [member.characterId, member])),
    encode: (members) => Object.values(members),
  },
);

const watchStateSchema = z.object({
  version: z.literal(1),
  cwlsId: z.string().min(1),
  updatedAt: z.iso.datetime(),
  members: membersAsArray,
});

/** 状態 JSON が壊れている・スキーマと合わない */
export class InvalidStateError extends Error {
  override readonly name = "InvalidStateError";
}

/** JSON 文字列を検証して WatchState にする。不正なら InvalidStateError */
export function parseState(json: string): WatchState {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch (error) {
    throw new InvalidStateError("State JSON is not valid JSON", { cause: error });
  }
  const result = watchStateSchema.safeParse(raw);
  if (!result.success) {
    throw new InvalidStateError(`State JSON does not match schema: ${z.prettifyError(result.error)}`);
  }
  return result.data;
}

export function serializeState(state: WatchState): string {
  return `${JSON.stringify(z.encode(watchStateSchema, state), null, 2)}\n`;
}

/**
 * 状態 JSON を GCS の1オブジェクトとして読み書きする。
 * 楽観ロックに GCS の世代番号（generation）と `ifGenerationMatch` を使う。
 */
export class GcsStateRepository implements StateRepository {
  constructor(
    private readonly bucket: Bucket,
    private readonly objectName: string,
  ) {}

  async load(): Promise<LoadedState | null> {
    let generation: string;
    try {
      const [metadata] = await this.bucket.file(this.objectName).getMetadata();
      generation = String(metadata.generation);
    } catch (error) {
      if (httpStatusOf(error) === 404) {
        return null;
      }
      throw error;
    }

    let contents: Buffer;
    try {
      // メタデータ取得後に上書きされても内容と世代番号がずれないよう、世代を指定して読む
      [contents] = await this.bucket.file(this.objectName, { generation }).download();
    } catch (error) {
      if (httpStatusOf(error) === 404) {
        throw new StateConflictError(`State was overwritten while loading: ${this.objectName}`, {
          cause: error,
        });
      }
      throw error;
    }
    return { state: parseState(contents.toString("utf8")), version: generation };
  }

  async save(state: WatchState, expectedVersion: StateVersion | null): Promise<StateVersion> {
    const file = this.bucket.file(this.objectName);
    try {
      await file.save(serializeState(state), {
        contentType: "application/json",
        resumable: false,
        // 0 は「オブジェクトが存在しないこと」を意味する
        preconditionOpts: { ifGenerationMatch: expectedVersion ?? 0 },
      });
    } catch (error) {
      if (httpStatusOf(error) === 412) {
        throw new StateConflictError(`State was modified by another process: ${this.objectName}`, {
          cause: error,
        });
      }
      throw error;
    }
    const generation = file.metadata.generation;
    if (generation === undefined) {
      throw new Error(`Saved state has no generation: ${this.objectName}`);
    }
    return String(generation);
  }
}

function httpStatusOf(error: unknown): number | undefined {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = Number(error.code);
    return Number.isInteger(code) ? code : undefined;
  }
  return undefined;
}

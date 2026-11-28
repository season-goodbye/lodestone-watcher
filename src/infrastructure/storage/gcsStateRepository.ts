import type { Bucket } from "@google-cloud/storage";
import { z } from "zod";
import {
  type LoadedState,
  StateConflictError,
  type StateRepository,
  type StateVersion,
} from "../../application/ports.js";
import type { WatchState } from "../../domain/watchState.js";

const memberStateSchema = z.object({
  characterId: z.string().min(1),
  name: z.string(),
  blogListUrl: z.url(),
  latestPostedAt: z.number().int().nonnegative().nullable(),
  notifiedEntryIds: z.array(z.string().min(1)),
});

const watchStateSchema = z.object({
  version: z.literal(1),
  cwlsId: z.string().min(1),
  updatedAt: z.iso.datetime(),
  members: z.record(z.string(), memberStateSchema),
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
    throw new InvalidStateError(
      `State JSON does not match schema: ${z.prettifyError(result.error)}`,
    );
  }
  return result.data;
}

export function serializeState(state: WatchState): string {
  return `${JSON.stringify(state, null, 2)}\n`;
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

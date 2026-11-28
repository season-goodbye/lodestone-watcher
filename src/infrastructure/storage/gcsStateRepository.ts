import type { Bucket } from "@google-cloud/storage";
import { z } from "zod";
import { type LoadedState, StateConflictError, type StateRepository, type StateVersion } from "../../application/ports.js";
import type { MemberState, WatchState } from "../../domain/watchState.js";

/** Time zone of posted times in the state JSON. Fixed to JST so Japanese users can read and edit it easily. */
const JST_OFFSET = "+09:00";
const JST_OFFSET_SECONDS = 9 * 60 * 60;

/** Formats UNIX seconds as `2026-01-01T09:00:00+09:00` */
function formatJstIso(unixSeconds: number): string {
  const shifted = new Date((unixSeconds + JST_OFFSET_SECONDS) * 1000);
  return `${shifted.toISOString().slice(0, 19)}${JST_OFFSET}`;
}

/**
 * A timestamp stored as ISO 8601 (JST) in JSON and handled as UNIX seconds in the app.
 * For easier manual editing, other offsets and milliseconds are also accepted when reading.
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
 * Members stored as an array in JSON (easier to read and edit) and handled as an object keyed by character ID in the app.
 * An array can contain duplicate characters, so this is validated when reading.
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

/** The state JSON is malformed or does not match the schema */
export class InvalidStateError extends Error {
  override readonly name = "InvalidStateError";
}

/** Validates a JSON string and converts it into a WatchState. Throws InvalidStateError if invalid. */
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
 * Reads and writes the state JSON as a single GCS object.
 * Uses the GCS generation and `ifGenerationMatch` for optimistic locking.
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

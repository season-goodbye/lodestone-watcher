import type { BlogEntry } from "../domain/blogEntry.js";
import type { Member } from "../domain/member.js";
import type { WatchState } from "../domain/watchState.js";

export type CwlsMemberList = {
  members: Member[];
  /** Lodestone に表示されている総メンバー数。表示がない場合は undefined */
  reportedTotal?: number;
};

export interface LodestoneClient {
  /** CWLS のメンバーを全ページ分取得する。取得できなければ例外を投げる */
  fetchCwlsMembers(cwlsId: string): Promise<CwlsMemberList>;
  /** メンバーの日記一覧（1ページ目）を取得する。取得できなければ例外を投げる */
  fetchBlogEntries(member: Member): Promise<BlogEntry[]>;
}

export interface Notifier {
  /**
   * 1メンバーの新着記事（古い順）を1回の通知にまとめて送る。
   * 全件が届くか、まったく届かないかのどちらかになる。リトライしても送れなければ例外を投げる
   */
  notifyNewEntries(member: Member, entries: readonly BlogEntry[]): Promise<void>;
}

/** 楽観ロック用のバージョン（GCS の世代番号など）。中身は実装に依存する */
export type StateVersion = string;

export type LoadedState = {
  state: WatchState;
  version: StateVersion;
};

export interface StateRepository {
  /** 状態を読み込む。存在しなければ null */
  load(): Promise<LoadedState | null>;
  /**
   * 状態を保存し、新しいバージョンを返す。
   * 保存先のバージョンが `expectedVersion` と異なる場合は StateConflictError を投げる。
   * `expectedVersion` が null の場合は「まだ存在しないこと」を期待する。
   */
  save(state: WatchState, expectedVersion: StateVersion | null): Promise<StateVersion>;
}

export class StateConflictError extends Error {
  override readonly name = "StateConflictError";
}

export type LogFields = Record<string, unknown>;

export interface Logger {
  debug(message: string, fields?: LogFields): void;
  info(message: string, fields?: LogFields): void;
  warn(message: string, fields?: LogFields): void;
  error(message: string, fields?: LogFields): void;
}

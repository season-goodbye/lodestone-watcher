# Coding Rules

フォーマット・lint は Biome（`biome.json`）に従う。ここではツールで強制できないルールをまとめる。

## Naming Conventions

### Files and Directories

| 対象 | 規則 | 例 |
|---|---|---|
| ソースファイル | camelCase。主な export 名に合わせる | `watchBlogUpdates.ts`, `gcsStateRepository.ts` |
| テストファイル | `<対象>.test.ts`。`test/` 配下に `src/` と同じ構成で置く | `test/domain/watchState.test.ts` |
| fixture | kebab-case。内容が分かる名前にする | `cwls-members-page1-of-2.html` |
| ディレクトリ | 小文字。レイヤー名・外部サービス名で切る | `domain/`, `infrastructure/lodestone/` |

- import は拡張子 `.js` 付きの相対パスで書く（`nodenext` のため）

### Types, Classes, and Interfaces

| 対象 | 規則 | 例 |
|---|---|---|
| 型・クラス・interface | PascalCase | `WatchState`, `JsonLogger` |
| port（interface） | 役割の名前にする。`I` などの接頭辞は付けない | `LodestoneClient`, `Notifier`, `StateRepository` |
| port の実装 | 使う技術・サービス名を前に付ける | `HttpLodestoneClient`, `DiscordWebhookNotifier`, `GcsStateRepository` |
| 振る舞いを足すラッパー | 足す振る舞いを前に付ける | `SkipSaveStateRepository` |
| エラー | `<内容>Error`。`Error` を継承し、`override readonly name` にクラス名を入れる | `StateConflictError`, `LodestoneParseError` |
| コンストラクタのオプション | `<クラス名>Options` | `LodestoneHttpClientOptions` |
| テスト用の偽物 | `Fake<port名>` / `InMemory<port名>` / `Recording<port名>` | `FakeNotifier`, `InMemoryStateRepository`, `RecordingLogger` |

- データの形は `type`、実装させる契約（port）は `interface` で書く
- port を実装するクラスは `implements` を明示する（「実装へ移動」で辿れるようにするため）

### Functions and Variables

| 対象 | 規則 | 例 |
|---|---|---|
| 関数・変数 | camelCase。関数は動詞から始める | `detectNewEntries`, `markEntriesNotified` |
| 真偽値を返す関数・真偽値の変数 | `is` / `has` などで始める | `isPrivatePage`, `isMemberListIncomplete` |
| 外部から取ってくる | `fetch〜` | `fetchCwlsMembers`, `fetchBlogEntries` |
| 文字列（HTML / JSON）を解釈する | `parse〜` | `parseBlogListPage`, `parseState` |
| 組み立てる・変換する | `build〜` / `serialize〜` / `format〜` | `buildEmbed`, `serializeState`, `formatJstIso` |
| 状態を返す純粋関数 | 何をしたかを表す動詞 | `recordNewMember`, `removeLeftMembers` |
| zod のスキーマ | `<対象>Schema` | `watchStateSchema`, `envSchema` |
| zod の codec | `<アプリ内の形>As<保存形式>` | `unixSecondsAsJstIso`, `membersAsArray` |

### Constants

- モジュール直下の定数は UPPER_SNAKE_CASE（`MAX_MEMBER_PAGES`, `DEFAULT_TIMEOUT_MS`）
- 単位があるものは名前の末尾に付ける（定数は `_MS` / `_SECONDS`、変数・プロパティは `Ms`。例: `FALLBACK_RETRY_AFTER_MS`, `intervalMs`）
- 日時は単位を名前で区別する

  | 形式 | 名前 | 例 |
  |---|---|---|
  | UNIX 秒（number） | `〜At` | `postedAt`, `latestPostedAt` |
  | ISO 8601（string） | `〜At` + JSDoc で `ISO 8601` と明記 | `updatedAt` |
  | ミリ秒の長さ | `〜Ms` | `timeoutMs` |

### Environment Variables

- UPPER_SNAKE_CASE（`CWLS_ID`, `MAX_NOTIFICATIONS_PER_MEMBER`）
- 読み込むのは `config.ts` だけ。`Config` では camelCase に変換して持つ（`maxNotificationsPerMember`）

## Comment Rules

### JSDoc

- **英語** で書く
- export する関数・型・クラス、意味が名前だけで伝わらないフィールドに付ける
- 何をするかに加えて、**契約**（例外を投げる条件、`null` / `undefined` を返す条件、単位）と **理由**（なぜそうしているか）を書く
- 名前を言い換えるだけの JSDoc は書かない

```ts
/**
 * Detects new entries.
 *
 * Returns up to `limit` entries with `postedAt > latestPostedAt`, oldest first.
 * Entries beyond the limit stay newer than latestPostedAt, so they are notified on the next run.
 */
```

### Inline Comments

- `//` の補足コメントは **日本語** で書く
- コードを読めば分かる「何をしているか」ではなく、「なぜそうしているか」を書く

```ts
// 1回の通知にまとめているため、どの記事も届いていない。状態は更新せず次回まとめて再試行する
```

- コメントアウトしたコードは残さない（履歴は git で追う）

### Tests

- テスト名（`describe` / `it`）は **日本語** で、条件と期待する振る舞いを書く（例: `通知に失敗したら、そのメンバーの記事はまとめて次回に再試行する`）
- テスト内の補足は Inline Comments と同じく日本語の `//` で書く

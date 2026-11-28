# Processing Flow

FF14 Lodestone の CWLS メンバーの日記更新を検知し、Discord Webhook へ通知する。

## Runtime Overview

```mermaid
flowchart LR
    scheduler["Cloud Scheduler<br/>(定期実行)"] -->|起動| job["Cloud Run Jobs<br/>lodestone-watcher"]
    job -->|スクレイピング| lodestone["Lodestone"]
    job -->|状態の読み書き| gcs[("Cloud Storage<br/>state.json")]
    job -->|Webhook URL取得| secret["Secret Manager"]
    job -->|通知| discord["Discord Webhook"]
```

## Main Flow

```mermaid
flowchart TD
    start([開始]) --> loadConfig[設定読み込み<br/>環境変数 + Secret]
    loadConfig --> loadState[GCSから状態JSONを読み込み<br/>世代番号も取得]
    loadState --> stateExists{状態JSONあり?}
    stateExists -->|なし| emptyState[空の状態で開始]
    stateExists -->|あり| cwlsMatch{状態のCWLS IDが<br/>設定と一致?}
    cwlsMatch -->|いいえ| abort
    cwlsMatch -->|はい| fetchMembers
    emptyState --> fetchMembers[CWLSメンバー一覧を取得<br/>全ページ]

    fetchMembers --> membersOk{取得成功?}
    membersOk -->|失敗 / メンテ中| abort([異常終了 exit 1])
    membersOk -->|成功| membersEmpty{メンバー0人?}
    membersEmpty -->|はい| abort
    membersEmpty -->|いいえ| membersShort{"総メンバー数の表示あり<br/>かつ 総数 &gt; パースした人数?"}
    membersShort -->|はい| abort
    membersShort -->|いいえ| loop

    subgraph loop [メンバーごとに順番に処理（リクエスト間隔は REQUEST_INTERVAL_MS）]
        fetchBlog[日記一覧 1ページ目を取得] --> blogOk{取得成功?}
        blogOk -->|失敗| skip[スキップ<br/>状態は前回のまま]
        blogOk -->|成功| isNew{状態に<br/>存在する?}
        isNew -->|いいえ 新規メンバー| recordOnly[最新の投稿日時・IDを記録<br/>通知しない<br/>保存は後続の保存にまとめる]
        isNew -->|はい| detect["新着判定<br/>投稿日時 &gt; latestPostedAt"]
        detect --> hasNew{新着あり?}
        hasNew -->|なし| nextMember
        hasNew -->|あり| notify[新しい方から上限件数を<br/>古い順に並べて1メッセージで通知]
        notify --> notifyOk{通知成功?}
        notifyOk -->|失敗| keep[状態は前回のまま<br/>次回まとめて再試行]
        keep --> nextMember
        notifyOk -->|成功| updateState[状態を更新]
        recordOnly --> nextMember
        updateState --> saveState[GCSへ保存<br/>ifGenerationMatch]
        saveState --> saveOk{保存成功?}
        saveOk -->|競合| conflict([保存せず終了])
        saveOk -->|成功| nextMember[次のメンバーへ]
        skip --> nextMember
    end

    nextMember --> removeLeft[CWLSを抜けたメンバーを<br/>状態から削除]
    removeLeft --> dirty{未保存の変更あり?}
    dirty -->|あり| finalSave[GCSへ保存<br/>ifGenerationMatch]
    dirty -->|なし| finish
    finalSave --> finish([正常終了])
```

## Notification Flow

```mermaid
flowchart TD
    entries[1メンバーの新着記事<br/>新しい方から上限件数・古い順] --> post[Webhook へ POST<br/>1メッセージに記事ごとの Embed を並べる]
    post --> status{レスポンス}
    status -->|2xx| record[latestPostedAt を<br/>通知した記事の最新投稿日時に更新]
    status -->|429| waitCheck{待ち時間が60秒以内?}
    waitCheck -->|はい| wait[retry_after だけ待機] --> post
    waitCheck -->|いいえ| stop
    status -->|その他エラー / リトライ上限| stop[状態を更新しない<br/>→ 次回まとめて再試行]
    record --> done([完了])
```

- 1メッセージは全件届くか、まったく届かないかのどちらかになるため、通知の失敗はメンバー単位で扱う
- 待ち時間の上限（60秒）は `webhookNotifier.ts` の定数で決めている
- Discord の Embed 上限（1メッセージ10個）を超えないよう、`MAX_NOTIFICATIONS_PER_MEMBER` は最大10に制限する

### Message Format

1メッセージ = 本文（`content`）+ 記事ごとの Embed（古い順、最大 `MAX_NOTIFICATIONS_PER_MEMBER` 個）。

- `content`: `<キャラ名> さんの日記を見つけたよ！`
- `allowed_mentions`: `{ "parse": [] }`（キャラ名・タイトルに含まれる `@everyone` などでメンションしない）

### Embed Format

| 項目 | 内容 |
|---|---|
| author | キャラ名 + アイコン（キャラページへリンク） |
| title | 日記タイトル（日記URLへリンク） |
| description | 日記URL |
| timestamp | 投稿日時 |
| thumbnail | 日記のサムネイル（画像付きの日記のみ。110x110 のため右上の小さい枠に表示） |

## State Schema

```json
{
  "version": 1,
  "cwlsId": "xxxxxxxx",
  "updatedAt": "2026-11-27T12:00:00Z",
  "members": [
    {
      "characterId": "12345678",
      "name": "Alice Example",
      "blogListUrl": "https://jp.finalfantasyxiv.com/lodestone/character/12345678/blog/",
      "latestPostedAt": "2025-11-27T08:33:20+09:00"
    }
  ]
}
```

- `latestPostedAt`: 記録済みの最新投稿日時。手で読み書きしやすいよう ISO 8601（JST、`+09:00`）で保存する（アプリ内では UNIX 秒に変換して比較する。読み込み時は他のオフセットも可）。記事がなければ `null`
- `members`: 手で読み書きしやすいよう配列で保存する（アプリ内ではキャラ ID をキーにしたオブジェクトに変換する）。同じ `characterId` が重複していれば不正な状態として異常終了する
- 新着の判定は `latestPostedAt` だけで行い、通知済みの記事 ID は持たない（下記 Detection Rules の制約を許容してシンプルさを優先）

## Detection Rules

| ケース | 挙動 |
|---|---|
| 状態にいないメンバー（初回・新規加入） | 最新の投稿日時を記録のみ。通知しない |
| 既存メンバー | `投稿日時 > latestPostedAt` を新着とする。上限（`MAX_NOTIFICATIONS_PER_MEMBER`）を超えた場合は新しい方から上限件数だけ通知し、それより古い新着は通知しない |
| CWLSを抜けたメンバー | 状態から削除（再加入時は新規扱い） |

既知の制約（いずれもまれなため許容する）:

- 1回の実行の間に上限を超える数の日記が投稿されると、古い方は通知されない（記事0件・非公開で記録したキャラの過去の日記が見えるようになった場合に、まとめて通知されるのを防ぐため）
- 記事の編集で投稿日時が新しくなる場合、その記事は再通知される（Lodestone の挙動は未確認）

## Error Handling

| 状況 | 挙動 |
|---|---|
| メンバー一覧の取得失敗 / メンテ中 | 何もせず異常終了（exit 1） |
| メンバー一覧が0人 | パース崩れとみなして中断（状態の全消去を防ぐ） |
| 総メンバー数（`.parts__total`）> パースした人数 | 一部メンバーのパース漏れとみなして中断（漏れたメンバーが脱退扱いになるのを防ぐ） |
| 総メンバー数（`.parts__total`）が取得できない | ガードをスキップして続行（表示がなくなっても動き続けるようにする） |
| 状態 JSON の `cwlsId` が設定の `CWLS_ID` と異なる | 状態を上書きせず異常終了（CWLS ごとに `STATE_OBJECT` を分ける） |
| 個別キャラの日記取得失敗（404など） | スキップ。状態は前回のまま（日記0件・キャラ非公開の場合は失敗ではなく「記事0件」として扱う） |
| Discord が 429 を返す | `retry_after` だけ待ってリトライ。待ち時間が60秒を超える場合は待たずに通知失敗とする（ジョブのタイムアウトを避ける） |
| Discord 通知失敗 | そのメンバーの状態は更新しない → 次回まとめて再試行（他のメンバーの処理は続行し、終了コードは 1） |
| 状態保存の競合（世代番号不一致） | 保存せず異常終了（exit 1）。処理しきれなかったメンバーは次の実行で処理される |
| 実行が重なる（手動実行と定期実行など） | 防げない（下記 Design Principles）。どちらの実行も通知してから保存するため、同じ新着が二重に通知されうる。後から保存しようとした方は競合で異常終了する |

## Design Principles

- **取りこぼしより重複を許容**: 次の場合は同じ新着が重複して通知されうる
  - 通知に成功してから保存するまでの間に異常終了した（次の実行で再通知される）
  - 実行が重なった（どちらの実行も、相手の保存前の状態を見て通知する）
- **通知したキャラ単位で保存**: 重複が起きうる範囲を最小化する
- **記録のみの変更はまとめて保存**: 新規メンバーの記録・脱退メンバーの削除は通知を伴わないため、次の保存か最後の保存に相乗りさせる（途中で異常終了しても次回また記録されるだけ）。GCS の同一オブジェクトへの書き込み制限（約1回/秒）も避けられる
- **1メンバー1メッセージ**: 1回の実行で同じメンバーの新着は1メッセージにまとめ、チャンネルが通知で埋まるのを防ぐ
- **通知の上限**: 1キャラあたり1回の実行で `MAX_NOTIFICATIONS_PER_MEMBER` 件まで（新しい方から。超えた分は次回に回さず捨てる）
- **実行の重なり**: Cloud Run Jobs の `parallelism=1` は1回の実行の中のタスク数の設定で、実行どうしの重なりは防げない。定期実行は1回の所要時間より十分長い間隔にし、手動実行は定期実行の時刻を避ける。重なった場合も `ifGenerationMatch` の楽観ロックで状態の上書き（取りこぼし）は防ぐ

# lodestone-watcher

FF14 の CWLS（クロスワールドリンクシェル）メンバーが The Lodestone に日記を投稿したら、Discord に通知するアプリ。

## Overview

- Cloud Scheduler から定期的に起動される Cloud Run Jobs のバッチとして動く
- Lodestone の CWLS メンバー一覧と各メンバーの日記一覧をスクレイピングし、前回からの新着を Discord Webhook に通知する
- 前回の状態（メンバーごとの最新投稿日時）は Cloud Storage の JSON に保存する
- 初回の実行や新しく加入したメンバーは、過去の日記を通知せず記録だけする

```mermaid
flowchart LR
    scheduler["Cloud Scheduler"] -->|定期起動| job["Cloud Run Jobs<br/>lodestone-watcher"]
    job -->|スクレイピング| lodestone["The Lodestone"]
    job -->|状態の読み書き| gcs[("Cloud Storage")]
    job -->|新着を通知| discord["Discord Webhook"]
```

通知は、メンバーごとに新着の日記を1メッセージにまとめ、日記1件ずつを Embed（タイトル・リンク・投稿日時・サムネイル）として並べる。

詳しい設計は [docs/](docs/) を参照。

| ドキュメント | 内容 |
|---|---|
| [processing-flow.md](docs/processing-flow.md) | 処理フロー・状態 JSON・新着の判定・エラー時の挙動 |
| [architecture.md](docs/architecture.md) | 技術スタック・レイヤー構成・ディレクトリ構成 |
| [implementation-plan.md](docs/implementation-plan.md) | 実装計画・環境変数の一覧・ローカル開発用の GCP 設定 |
| [lodestone-investigation.md](docs/lodestone-investigation.md) | Lodestone の HTML 構造の調査結果 |
| [coding-rules.md](docs/coding-rules.md) | 命名規則・コメントのルール |
| [gcp-setup.md](docs/gcp-setup.md) | 本番環境（GCP）の構築手順と運用コマンド |

## Requirements

- Node.js 26（`.nvmrc`）
- Google Cloud SDK（`gcloud`）
- Docker（コンテナをビルドする場合）

## Local Development

ローカルでも本物の Cloud Storage と Discord を使う。状態はローカル用のバケットに、通知はテスト用チャンネルに送る。

### Setup

```bash
npm ci
cp .env.example .env
```

`.env` の値を埋める。

| 変数 | 内容 |
|---|---|
| `CWLS_ID` | 監視する CWLS の ID（`https://jp.finalfantasyxiv.com/lodestone/crossworld_linkshell/<CWLS_ID>/`） |
| `DISCORD_WEBHOOK_URL` | テスト用チャンネルの Webhook URL |
| `STATE_BUCKET` | 状態 JSON を保存するバケット（本番とは別の、ローカル用のバケット。例: `<project>-<cwls>-dev`） |
| `GOOGLE_CLOUD_PROJECT` / `GOOGLE_CLOUD_QUOTA_PROJECT` | GCP のプロジェクト ID（Cloud Storage の SDK が読む） |

任意の設定（リクエスト間隔・通知の上限件数・ログレベルなど）は [implementation-plan.md の Configuration](docs/implementation-plan.md#configuration) を参照。

Cloud Storage へは Application Default Credentials で接続する。

```bash
gcloud auth application-default login
```

gcloud のデフォルト構成を他のプロジェクトで使っている場合は、[implementation-plan.md の gcloud Configuration](docs/implementation-plan.md#gcloud-configuration) の手順で専用の構成を作る。

### Run

```bash
# 1回実行する（状態を保存する）
npm run dev

# 状態を保存せずに実行する（通知は送る）
npm run dev:skip-save
```

`dev:skip-save` は状態を書き換えないため、同じ状態から何度でも通知を試せる。通知を試すときは、状態 JSON のメンバーの `latestPostedAt` を過去の日時に書き換えてから実行する。

### Test and Lint

```bash
npm test            # テスト
npm run typecheck   # 型チェック
npm run lint        # lint + フォーマットのチェック
npm run lint:fix    # 自動修正
```

## Contributing

ビルド・デプロイの方法とコミットのルールは [CONTRIBUTING.md](CONTRIBUTING.md) を参照。

## Exit Codes

| コード | 意味 |
|---|---|
| `0` | 正常終了 |
| `1` | 設定エラー・メンバー一覧の取得失敗などで中断した、または通知に失敗したメンバーがいる（失敗した分は次回の実行で再試行される） |

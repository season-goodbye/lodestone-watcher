# Implementation Plan

各フェーズは「実装 → テスト → レビュー（ユーザー確認） → コミット」の順で進める。

## Phases

| # | フェーズ | 内容 | 成果物 |
|---|---|---|---|
| 0 | Project Setup | npm 初期化、TypeScript 7 / Biome / Vitest の設定、npm scripts、`.gitignore`、`.env.example`、`engines: node>=26` | `package.json`, `tsconfig.json`, `biome.json`, `vitest.config.ts`, `.gitignore`, `.env.example` |
| 1 | Lodestone Investigation | 実際の HTML を取得して構造を確認（メンバー一覧のページング、日記の投稿日時・ID、非公開時・メンテ時の画面）し、匿名化した fixture として保存 | `test/fixtures/*.html` |
| 2 | Domain | 型定義、新着判定・新規記録・通知済み記録・脱退メンバー削除の純粋関数 | `src/domain/*` + テスト |
| 3 | Application | port 定義、ユースケース本体（フロー進行・キャラ単位保存・通知上限） | `src/application/*` + モックでのテスト |
| 4 | Infrastructure | Lodestone（HTTP・パーサー）、Discord（Embed・429 リトライ）、GCS（世代番号による楽観ロック）、logger | `src/infrastructure/*` + テスト |
| 5 | Entry Point | 設定読み込み（zod で検証）、依存の組み立て、終了コード、ローカル実行 | `src/main.ts`, `src/config.ts` |
| 6 | Container & CI | マルチステージ Dockerfile、PR 時の lint / typecheck / test | `Dockerfile`, `.github/workflows/ci.yml` |
| 7 | GCP Setup & Deployment | gcloud による構築手順（Artifact Registry + 3世代保持ポリシー、GCS、Secret Manager、サービスアカウント、Workload Identity 連携、Cloud Run Jobs、Cloud Scheduler）、自動デプロイ | `docs/gcp-setup.md`, `README.md`, `CONTRIBUTING.md`, `.github/workflows/deploy.yml`, `deploy/` |
| 8 | Review | 全体のコードレビュー、ドキュメントとの整合チェック | 修正コミット |

## Configuration

すべての設定は環境変数で受け取る。ローカルでは `.env`（gitignore 対象）を Node 標準の `--env-file` で読み込み、テンプレートとして `.env.example` をコミットする。

| 変数名 | 必須 | デフォルト | 説明 |
|---|---|---|---|
| `CWLS_ID` | ✅ | - | 監視対象の CWLS ID（Lodestone の URL `/crossworld_linkshell/<ID>/` の部分） |
| `DISCORD_WEBHOOK_URL` | ✅ | - | 通知先の Discord Webhook URL（本番は Secret Manager からマウント） |
| `STATE_BUCKET` | ✅ | - | 状態 JSON を保存する GCS バケット名（ローカル `{project}-{cwls}-dev` / 本番 `{project}-{cwls}-prod`） |
| `STATE_OBJECT` | - | `lodestone-watcher/state.json` | 状態 JSON のオブジェクトパス |
| `LODESTONE_BASE_URL` | - | `https://jp.finalfantasyxiv.com` | Lodestone のベース URL |
| `REQUEST_INTERVAL_MS` | - | `1500` | Lodestone へのリクエスト間隔（ミリ秒） |
| `MAX_NOTIFICATIONS_PER_MEMBER` | - | `5` | 1キャラあたり1回の実行で通知する最大件数（1〜10。1メッセージにまとめるため Discord の Embed 上限 10 まで）。超えた場合は新しい方から通知し、古い方は通知しない |
| `LOG_LEVEL` | - | `info` | ログレベル（`debug` / `info` / `warn` / `error`） |

## Local Development

- ローカルでも本物の GCS / Discord を使う
- GCS の認証は Application Default Credentials（`gcloud auth application-default login`）
- 対象プロジェクトは `.env` の `GOOGLE_CLOUD_PROJECT` / `GOOGLE_CLOUD_QUOTA_PROJECT` で指定する（GCP SDK が読む。gcloud のデフォルト構成や ADC の quota project は変更しない）
- Discord はテスト用チャンネルの Webhook を使う
- 実行: `npm run dev`（`tsx --env-file=.env src/main.ts`）
- 状態を保存せずに実行: `npm run dev:skip-save`（`--skip-save`。通知は送るが状態は書き換えないため、同じ状態から繰り返し検証できる）

### gcloud Configuration

他プロジェクトのデフォルト構成を変えないよう、専用の名前付き構成を使う。

```powershell
# 初回のみ（--no-activate でデフォルト構成は切り替えない）
gcloud config configurations create lodestone-watcher --no-activate
$env:CLOUDSDK_ACTIVE_CONFIG_NAME = "lodestone-watcher"
gcloud config set account {account}
gcloud config set project {project}
gcloud config set compute/region asia-northeast1

# 以降、このプロジェクトを操作するシェルでのみ設定する
$env:CLOUDSDK_ACTIVE_CONFIG_NAME = "lodestone-watcher"
```

### State Bucket

ローカルと本番はバケットで分ける。バケットはプロジェクト内のアプリで共用し、このアプリのオブジェクトは `lodestone-watcher/` 配下に置く。

| 環境 | バケット | オブジェクト |
|---|---|---|
| ローカル | `{project}-{cwls}-dev` | `lodestone-watcher/state.json` |
| 本番 | `{project}-{cwls}-prod` | `lodestone-watcher/state.json` |

```powershell
foreach ($b in "{project}-{cwls}-prod", "{project}-{cwls}-dev") {
  gcloud storage buckets create "gs://$b" `
    --location=asia-northeast1 --uniform-bucket-level-access --public-access-prevention
}
```

## Test Fixtures

- Lodestone の実 HTML をもとに作成する
- キャラ名・キャラ ID・日記タイトル・本文・画像 URL などはダミー値に置換し、HTML 構造のみ残す

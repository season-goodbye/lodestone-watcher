# Architecture

## Tech Stack

| 項目 | 選定 |
|---|---|
| 言語 / ランタイム | TypeScript 7（Go 製ネイティブ tsc） / Node.js 26 LTS |
| ビルド | `tsc` で `dist/` に JS を出力し、`node dist/main.js` で実行（マルチステージ Docker、`node:26-slim`） |
| 実行環境 | Cloud Run Jobs + Cloud Scheduler（定期実行。間隔・時間帯は Scheduler のスケジュールで決める） |
| 状態保存 | Cloud Storage（JSON 1ファイル） |
| シークレット | Secret Manager（Cloud Run Jobs の環境変数としてマウント） |
| 通知 | Discord Webhook |
| デプロイ | GitHub Actions → Artifact Registry → Cloud Run Jobs（Workload Identity 連携） |
| イメージ管理 | Artifact Registry。タグはコミット SHA。古いイメージはクリーンアップポリシー（`deploy/artifact-registry-cleanup-policy.json`）で削除する |

### Dependencies

| 種別 | パッケージ | 用途 |
|---|---|---|
| 本体 | `cheerio` | Lodestone の HTML パース |
| 本体 | `@google-cloud/storage` | 状態 JSON の読み書き |
| 本体 | `zod` | 状態 JSON・設定値のスキーマ検証 |
| 開発 | `typescript`（v7） | 型チェック・ビルド |
| 開発 | `discord-api-types` | Discord Webhook の body・Embed・429 レスポンスの型（`import type` のみで使うため実行時には不要） |
| 開発 | `tsx` | ローカル開発時の `.ts` 直接実行（本番では使わない） |
| 開発 | `vitest` | テスト |
| 開発 | `@biomejs/biome` | lint + format |

## Layers

```mermaid
flowchart LR
    main["main.ts<br/>依存の組み立て"] --> infrastructure
    main --> application
    infrastructure["infrastructure<br/>外部I/Oの実装"] --> application["application<br/>ユースケース / port"]
    application --> domain["domain<br/>純粋なロジック"]
    infrastructure --> domain
```

| レイヤー | 責務 | 依存してよいもの |
|---|---|---|
| domain | 型定義、新着判定・状態更新などの純粋関数 | なし |
| application | フローの進行（ユースケース）、外部I/Oのインターフェース（port）定義 | domain |
| infrastructure | Lodestone スクレイピング、Discord 送信、GCS 読み書き、ログ | domain, application（port）、外部ライブラリ |
| main.ts | 設定読み込み、依存の組み立て、終了コード | すべて |

## Directory Structure

```
lodestone-watcher/
├── src/
│   ├── main.ts                         # エントリポイント・依存の組み立て
│   ├── config.ts                       # 環境変数の読み込み・検証
│   ├── domain/
│   │   ├── member.ts                   # Member 型
│   │   ├── blogEntry.ts                # BlogEntry 型
│   │   └── watchState.ts               # 状態の型 + 新着判定・記録・削除の純粋関数
│   ├── application/
│   │   ├── ports.ts                    # LodestoneClient / Notifier / StateRepository / Logger
│   │   ├── context.ts                  # ログ・時刻を渡す ExecutionContext（AsyncLocalStorage）
│   │   └── watchBlogUpdates.ts         # ユースケース本体（フローの進行）
│   └── infrastructure/
│       ├── lodestone/
│       │   ├── httpClient.ts           # fetch + リクエスト間隔制御 + メンテ検知
│       │   ├── cwlsMemberParser.ts     # CWLS メンバー一覧 HTML のパース
│       │   ├── blogListParser.ts       # 日記一覧 HTML のパース
│       │   ├── parseError.ts           # HTML が想定した構造でないときのエラー
│       │   └── lodestoneClient.ts      # 上記をまとめた LodestoneClient 実装
│       ├── discord/
│       │   ├── embedBuilder.ts         # BlogEntry → Embed 変換
│       │   └── webhookNotifier.ts      # Webhook 送信 + 429 リトライ
│       ├── storage/
│       │   ├── gcsStateRepository.ts   # GCS 読み書き（世代番号 / ifGenerationMatch）
│       │   └── skipSaveStateRepository.ts # 保存をスキップするラッパー（ローカル検証用）
│       └── logger.ts                   # Cloud Logging 向け JSON ログ
├── test/
│   ├── fixtures/                       # Lodestone の HTML サンプル（匿名化済み）
│   ├── helpers/                        # テスト用ヘルパー（fixture の読み込みなど）
│   ├── domain/
│   ├── application/
│   └── infrastructure/
├── docs/                               # 設計・調査・構築手順・コーディングルール
├── deploy/
│   └── artifact-registry-cleanup-policy.json # 古いイメージを削除するクリーンアップポリシー
├── .github/workflows/
│   ├── ci.yml                          # PR / main push 時: lint / typecheck / test / build + Docker ビルド
│   └── deploy.yml                      # main push 時: build → Artifact Registry → Cloud Run Jobs
├── Dockerfile
├── .dockerignore
├── biome.json
├── package.json
├── tsconfig.json
├── vitest.config.ts
├── README.md                           # 概要・ローカルでの実行方法
├── AGENTS.md                           # AI エージェント向けの docs への案内
├── CLAUDE.md                           # Claude Code 用。AGENTS.md を読み込む
└── CONTRIBUTING.md                     # 開発の流れ・コミットと PR のルール・ビルド・デプロイ
```

## Design Principles

- **port によるI/O分離**: ユースケースは port（interface）にのみ依存し、テストではモックを注入する
- **ログ・時刻は ExecutionContext で渡す**: 横断的な依存のため、引数（deps）ではなく AsyncLocalStorage で渡す（`runWithContext` / `getLogger` / `now`）。`withLogFields` で囲んだ処理のログにはフィールド（キャラ ID など）が自動で付く。`runWithContext` の外で使うとエラーにする（入れ忘れに気づけるよう、デフォルトは持たない）。domain は純粋関数のまま保つため参照せず、時刻は引数で受け取る
- **パーサーの分離**: Lodestone の HTML 変更に備え、パーサー単体を fixture の HTML でテストする
- **Webhook URL は環境変数で受け取る**: Secret Manager の値を Cloud Run Jobs が環境変数としてマウントするため、アプリに Secret Manager SDK は不要
- **ログは JSON で標準出力**: Cloud Logging が `severity` を解釈するため、ロガーライブラリは使わない
- **状態 JSON は読み込み時に検証**: 壊れた JSON で状態が失われないよう zod で検証し、不正なら異常終了する

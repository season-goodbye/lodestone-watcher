# Contributing

開発環境のセットアップとローカルでの実行方法は [README](README.md#local-development) を、命名規則・コメントのルールは [docs/coding-rules.md](docs/coding-rules.md) を参照。

## Development Workflow

1. main からブランチを切る（[Branches](#branches)）
2. 変更して、コミットを分けて積む（[Commit Rules](#commit-rules)）
3. push する前に、ローカルで CI と同じチェックを通す

   ```bash
   npm run lint
   npm run typecheck
   npm test
   npm run build
   ```

4. Pull Request を作る（[Pull Requests](#pull-requests)）。CI（[ci.yml](.github/workflows/ci.yml)）の lint / typecheck / test / build と Docker のビルドが通ったらマージする
5. main にマージすると自動でデプロイされる（[Deployment](#deployment)）

## Branches

`<type>/<内容>` の形で、type は [Commit Rules](#commit-rules) と同じものを使う。

```
feat/notify-multiple-cwls
fix/private-character-parse
chore/init-project
```

## Commit Rules

[Conventional Commits](https://www.conventionalcommits.org/ja/v1.0.0/) に従う。

```
<type>[!]: <subject>

[body]

[footer]
```

### Type

| type | 使うとき |
|---|---|
| `feat` | 機能の追加・変更 |
| `fix` | バグの修正 |
| `refactor` | 振る舞いを変えないコードの整理 |
| `test` | テストの追加・修正だけ |
| `docs` | ドキュメント・JSDoc だけの変更 |
| `style` | フォーマットだけの変更（Biome の設定変更に伴う一括整形など） |
| `build` | ビルド・依存パッケージ・Dockerfile の変更 |
| `ci` | GitHub Actions・デプロイ設定の変更 |
| `chore` | 上のどれにも当てはまらない雑務（設定ファイルの調整など） |

### Subject

- 英語で、命令形で書く（`add` / `fix` / `drop`。`added` / `adds` にしない）
- 先頭は小文字、末尾にピリオドを付けない
- 何をしたかが一目で分かるように書く（`update code` のような曖昧な書き方はしない）

```
feat: batch new entries per member into a single Discord message
fix: treat private characters as having no blog entries
```

### Body

- なぜその変更が必要か、どう解決したかを書く（何を変えたかは差分を見れば分かる）
- 英語で書き、1行72文字程度で折り返す
- subject だけで十分なら省略してよい

### Breaking Changes

状態 JSON の形式や環境変数など、既存の環境に手作業が必要になる変更は、type の後ろに `!` を付け、footer に `BREAKING CHANGE:` で必要な対応を書く。

```
refactor!: simplify state JSON format

BREAKING CHANGE: state JSON written by earlier versions can no longer be
read. Delete the existing state object to recreate it.
```

### Granularity

- 1コミット1つの関心事にする。機能の変更とリファクタリング、フォーマットの変更は分ける
- どのコミットでも lint / typecheck / test が通る状態にする（途中のコミットに戻っても動くように）
- 依存パッケージの追加は、それを使う変更と同じコミットに含める

## Pull Requests

### Title

[Commit Rules](#commit-rules) と同じ形式（`<type>[!]: <subject>`）で、PR 全体の変更を表す。

**ドキュメントやテストの更新だけ** の PR は、タイトルの先頭に `[skip ci]` を付ける。

```
fix: address review findings
[skip ci] docs: add AGENTS.md and CLAUDE.md
```

- マージコミットのメッセージにタイトルが入るため、マージ後の main で CI と Deploy が動かない（コードが変わらないのに、イメージのビルドとデプロイをしない）
- PR 自体の CI は、通常どおり動く（タイトルでは止まらない）

### Body

```markdown
## Summary
- 何を・なぜ変えたか（箇条書き）

## Test plan
- [x] ローカルで確認したこと（lint / typecheck / test / build、手動での動作確認など）
- [ ] この PR の CI が通る
- [ ] マージ後に確認すること（デプロイ後の動作など）
```

### Merge

- CI が通ってからマージする
- マージ方法は **マージコミット**（コミットを分けて積んだ経緯を残すため、Squash しない）
- マージ済みのブランチは削除する

## Build

### Node.js

```bash
npm run build   # dist/ に JavaScript を出力する
npm start       # node dist/main.js（環境変数は自分で渡す）
```

### Container

本番と同じコンテナイメージをビルドする。

```bash
docker build -t lodestone-watcher .
```

コンテナはマルチステージビルドで、実行用のイメージには本番依存とビルド済みの `dist/` だけが入る。起動コマンドは `node --enable-source-maps dist/main.js`。

ローカルのコンテナで動かす場合は、環境変数と GCP の認証情報を渡す。

```bash
docker run --rm --env-file .env \
  -e GOOGLE_APPLICATION_CREDENTIALS=/gcloud/application_default_credentials.json \
  -v "$HOME/.config/gcloud:/gcloud:ro" \
  lodestone-watcher
```

Windows の場合、ADC のファイルは `%APPDATA%\gcloud\application_default_credentials.json` にある。

## Deployment

main ブランチへの push で [deploy.yml](.github/workflows/deploy.yml) が動く。

GCP 側のリソース（Cloud Run Jobs・Workload Identity 連携など）の構築手順は [docs/gcp-setup.md](docs/gcp-setup.md) を参照。

1. Workload Identity 連携で GCP に認証する（鍵ファイルは使わない）
2. イメージをビルドし、コミット SHA をタグにして Artifact Registry に push する
3. Cloud Run Jobs のイメージを更新する（次回の実行から新しいイメージが使われる）

ワークフローが使う値は、リポジトリの Actions Variables で設定する。

| Variable | 内容 |
|---|---|
| `GCP_PROJECT_ID` | GCP のプロジェクト ID |
| `GCP_REGION` | Artifact Registry と Cloud Run Jobs のリージョン |
| `GCP_ARTIFACT_REPOSITORY` | Artifact Registry のリポジトリ名 |
| `GCP_WORKLOAD_IDENTITY_PROVIDER` | Workload Identity プロバイダのリソース名 |
| `GCP_DEPLOYER_SERVICE_ACCOUNT` | デプロイ用サービスアカウントのメールアドレス |
| `CLOUD_RUN_JOB` | 更新する Cloud Run Jobs のジョブ名 |

再デプロイは、Actions の画面から Deploy ワークフローを手動実行する（main ブランチのみ）。

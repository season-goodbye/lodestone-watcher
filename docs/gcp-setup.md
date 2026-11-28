# GCP Setup

本番環境（Cloud Run Jobs + Cloud Scheduler）を gcloud で構築する手順。コマンドは PowerShell で書いている。

`{project}` は GCP のプロジェクト ID、`{cwls}` は CWLS を区別する短い名前（リソース名に使う）。

## Resources

| リソース | 名前 | 役割 |
|---|---|---|
| Cloud Storage バケット | `{project}-{cwls}-prod` / `{project}-{cwls}-dev` | 状態 JSON（`lodestone-watcher/state.json`）。本番とローカルで分ける。バケットはプロジェクト内のアプリで共用する |
| Artifact Registry | `lodestone-watcher`（`asia-northeast1`） | コンテナイメージ。古いイメージはクリーンアップポリシーで削除する |
| Secret Manager | `{cwls}-discord-webhook-url` | 本番の Discord Webhook URL |
| Cloud Run Jobs | `lodestone-watcher-{cwls}` | アプリ本体 |
| Cloud Scheduler | `lodestone-watcher-{cwls}-scheduler-trigger` | ジョブの定期起動 |
| サービスアカウント（実行用） | `cwls-{cwls}-runner` | ジョブの実行。バケットの `lodestone-watcher/` 配下とシークレットだけにアクセスできる |
| サービスアカウント（起動用） | `cwls-{cwls}-scheduler` | Scheduler からジョブを起動する |
| サービスアカウント（デプロイ用） | `lodestone-watcher-deployer` | GitHub Actions からイメージの push とジョブの更新を行う |
| Workload Identity プール / プロバイダ | `github` / `github-actions` | GitHub Actions から鍵ファイルなしで認証する |

権限は、どれもプロジェクト全体ではなく対象のリソースに付ける。

## Prerequisites

- 課金が有効な GCP プロジェクト
- gcloud の名前付き構成（[implementation-plan.md の gcloud Configuration](implementation-plan.md#gcloud-configuration)）
- `gh`（GitHub CLI）にログイン済み（Actions Variables の設定に使う）

## Parameters

以降のコマンドはこの変数を使う。CWLS を増やすときは `CWLS` 以下を変えて Step 5 以降を繰り返す。

```powershell
$env:CLOUDSDK_ACTIVE_CONFIG_NAME = "lodestone-watcher"

$PROJECT_ID     = "{project}"
$PROJECT_NUMBER = "{project_number}"   # gcloud projects describe $PROJECT_ID --format="value(projectNumber)"
$REGION         = "asia-northeast1"
$REPOSITORY     = "lodestone-watcher"
$IMAGE_BASE     = "$REGION-docker.pkg.dev/$PROJECT_ID/$REPOSITORY/lodestone-watcher"
$GITHUB_REPO_ID = "{repository_id}"    # gh api repos/{owner}/{repo} --jq .id

# CWLS ごとの値
$CWLS          = "{cwls}"
$CWLS_ID       = "{cwls_id}"
$JOB           = "lodestone-watcher-$CWLS"
$STATE_BUCKET  = "$PROJECT_ID-$CWLS-prod"
$SECRET        = "$CWLS-discord-webhook-url"
$RUNNER_SA     = "cwls-$CWLS-runner@$PROJECT_ID.iam.gserviceaccount.com"
$SCHEDULER_SA  = "cwls-$CWLS-scheduler@$PROJECT_ID.iam.gserviceaccount.com"
$DEPLOYER_SA   = "lodestone-watcher-deployer@$PROJECT_ID.iam.gserviceaccount.com"
```

## Steps

### 1. Enable APIs

```powershell
gcloud services enable run.googleapis.com cloudscheduler.googleapis.com artifactregistry.googleapis.com `
  secretmanager.googleapis.com iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com
```

### 2. State Buckets

```powershell
foreach ($env_ in "prod", "dev") {
  gcloud storage buckets create "gs://$PROJECT_ID-$CWLS-$env_" `
    --location=$REGION --uniform-bucket-level-access --public-access-prevention
}
```

### 3. Artifact Registry

```powershell
gcloud artifacts repositories create $REPOSITORY --repository-format=docker --location=$REGION `
  --description="lodestone-watcher container images"

# --no-dry-run を付けないと、削除対象を記録するだけで実際には消えない
gcloud artifacts repositories set-cleanup-policies $REPOSITORY --location=$REGION `
  --policy=deploy/artifact-registry-cleanup-policy.json --no-dry-run
```

### 4. First Image

ジョブの作成にはイメージが必要なため、最初の1回だけローカルから push する（以降は GitHub Actions がデプロイする）。

```powershell
gcloud auth configure-docker "$REGION-docker.pkg.dev"

$IMAGE = "${IMAGE_BASE}:$(git rev-parse HEAD)"
# Cloud Run は amd64 で動く。provenance を付けるとマニフェストが複雑になるため外す
docker build --platform linux/amd64 --provenance=false -t $IMAGE .
docker push $IMAGE
```

### 5. Runtime Service Account

```powershell
gcloud iam service-accounts create "cwls-$CWLS-runner" --display-name="CWLS ${CWLS}: job runtime"

# 共用バケットのうち lodestone-watcher/ 配下だけを読み書きできるようにする
gcloud storage buckets add-iam-policy-binding "gs://$STATE_BUCKET" `
  --member="serviceAccount:$RUNNER_SA" --role="roles/storage.objectUser" `
  --condition="expression=resource.name.startsWith('projects/_/buckets/$STATE_BUCKET/objects/lodestone-watcher/'),title=lodestone-watcher-objects-only"
```

### 6. Secret

Webhook URL はシェルの履歴に残さないよう、Console で登録する。

1. Secret Manager でシークレット `$SECRET` を作成し、値に本番チャンネルの Webhook URL を入れる
2. 実行用 SA に読み取り権限を付ける

```powershell
gcloud secrets add-iam-policy-binding $SECRET `
  --member="serviceAccount:$RUNNER_SA" --role="roles/secretmanager.secretAccessor"
```

### 7. Cloud Run Job

```powershell
gcloud run jobs create $JOB --region=$REGION `
  --image=$IMAGE `
  --service-account=$RUNNER_SA `
  "--set-env-vars=CWLS_ID=$CWLS_ID,STATE_BUCKET=$STATE_BUCKET,REQUEST_INTERVAL_MS=700,LOG_LEVEL=info" `
  "--set-secrets=DISCORD_WEBHOOK_URL=${SECRET}:latest" `
  --tasks=1 --parallelism=1 --max-retries=0 --task-timeout=10m `
  --cpu=1 --memory=512Mi

# 初回は全メンバーを記録するだけで、通知はしない
gcloud run jobs execute $JOB --region=$REGION --wait
```

| 設定 | 値 | 理由 |
|---|---|---|
| `--max-retries=0` | リトライしない | 次の定期実行が再試行を兼ねる。メンテナンス中に連続でアクセスしない |
| `--task-timeout=10m` | 10分 | 1回の実行は30秒程度 |
| `DISCORD_WEBHOOK_URL` | シークレットの `latest` | 実行のたびに読むため、URL を差し替えると次の実行から反映される |

### 8. Cloud Scheduler

Console のジョブ詳細 → トリガー → 「スケジューラ トリガーを追加」で作るのが確実（トリガータブに表示される）。サービスアカウントは既定の Compute Engine SA（プロジェクトの編集者権限を持つ）ではなく、起動用 SA を指定する。

```powershell
gcloud iam service-accounts create "cwls-$CWLS-scheduler" --display-name="CWLS ${CWLS}: scheduler invoker"

gcloud run jobs add-iam-policy-binding $JOB --region=$REGION `
  --member="serviceAccount:$SCHEDULER_SA" --role="roles/run.invoker"
```

gcloud で作る場合は、Console と同じ名前・URL の形式にする。

```powershell
# 0:00〜0:59 と 7:00〜23:59 に10分ごと（深夜は止める）
gcloud scheduler jobs create http "$JOB-scheduler-trigger" --location=$REGION `
  "--schedule=*/10 0,7-23 * * *" --time-zone="Asia/Tokyo" `
  --uri="https://$REGION-run.googleapis.com/apis/run.googleapis.com/v1/namespaces/$PROJECT_ID/jobs/${JOB}:run" `
  --http-method=POST `
  --oauth-service-account-email=$SCHEDULER_SA `
  --oauth-token-scope="https://www.googleapis.com/auth/cloud-platform"

gcloud scheduler jobs run "$JOB-scheduler-trigger" --location=$REGION
```

### 9. Deployer Service Account

```powershell
gcloud iam service-accounts create lodestone-watcher-deployer --display-name="lodestone-watcher: GitHub Actions deployer"

gcloud artifacts repositories add-iam-policy-binding $REPOSITORY --location=$REGION `
  --member="serviceAccount:$DEPLOYER_SA" --role="roles/artifactregistry.writer"

# CWLS（ジョブ）ごとに付ける
gcloud run jobs add-iam-policy-binding $JOB --region=$REGION `
  --member="serviceAccount:$DEPLOYER_SA" --role="roles/run.developer"
gcloud iam service-accounts add-iam-policy-binding $RUNNER_SA `
  --member="serviceAccount:$DEPLOYER_SA" --role="roles/iam.serviceAccountUser"
```

### 10. Workload Identity Federation

リポジトリ名ではなくリポジトリ ID で絞る（名前を変えても壊れず、同名のリポジトリを作られても通らない）。

```powershell
gcloud iam workload-identity-pools create github --location=global --display-name="GitHub Actions"

gcloud iam workload-identity-pools providers create-oidc github-actions `
  --location=global --workload-identity-pool=github `
  --issuer-uri="https://token.actions.githubusercontent.com" `
  "--attribute-mapping=google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.repository_id=assertion.repository_id,attribute.ref=assertion.ref" `
  "--attribute-condition=assertion.repository_id == '$GITHUB_REPO_ID' && assertion.ref == 'refs/heads/main'"

gcloud iam service-accounts add-iam-policy-binding $DEPLOYER_SA --role="roles/iam.workloadIdentityUser" `
  --member="principalSet://iam.googleapis.com/projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/github/attribute.repository_id/$GITHUB_REPO_ID"
```

### 11. GitHub Actions Variables

```powershell
gh variable set GCP_PROJECT_ID --body $PROJECT_ID
gh variable set GCP_REGION --body $REGION
gh variable set GCP_ARTIFACT_REPOSITORY --body $REPOSITORY
gh variable set GCP_WORKLOAD_IDENTITY_PROVIDER --body "projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/github/providers/github-actions"
gh variable set GCP_DEPLOYER_SERVICE_ACCOUNT --body $DEPLOYER_SA
gh variable set CLOUD_RUN_JOB --body $JOB
```

## Operations

```powershell
# 定期実行の一時停止・再開
gcloud scheduler jobs pause "$JOB-scheduler-trigger" --location=$REGION
gcloud scheduler jobs resume "$JOB-scheduler-trigger" --location=$REGION

# 手動で1回実行する
gcloud run jobs execute $JOB --region=$REGION --wait

# 実行履歴とログ
gcloud run jobs executions list --job=$JOB --region=$REGION --limit=10
gcloud logging read "resource.type=`"cloud_run_job`" AND resource.labels.job_name=`"$JOB`"" --freshness=1h

# リクエスト間隔を変える（403 / 429 が出始めたら広げる）。デプロイは不要
gcloud run jobs update $JOB --region=$REGION "--update-env-vars=REQUEST_INTERVAL_MS=1500"

# 前のイメージに戻す（タグはコミット SHA）
gcloud run jobs update $JOB --region=$REGION --image="${IMAGE_BASE}:<commit sha>"
```

Webhook URL を差し替えるときは、Console でシークレットに新しいバージョンを追加する（次の実行から反映される）。

## Pitfalls

| 症状 | 原因と対処 |
|---|---|
| 環境変数がひとつにつながって設定される（`CWLS_ID` の値に `STATE_BUCKET=...` まで入る） | PowerShell はクォートしていないカンマを配列の区切りとして扱う。`--set-env-vars` など、カンマを含む引数は全体をクォートする |
| SA を作った直後のコマンドが `NOT_FOUND` になる | SA の反映待ち。数十秒待って再実行する |
| Scheduler で起動できるのに、Console のトリガータブに表示されない | URL を v1 形式（`https://<region>-run.googleapis.com/apis/run.googleapis.com/v1/namespaces/<プロジェクト ID>/jobs/<job>:run`）にする。v2 の URL やプロジェクト番号の namespace だと表示されない |
| Console で作った Scheduler が Compute Engine の既定 SA で動く | 作成時に SA を選び直すか、`gcloud scheduler jobs update http --oauth-service-account-email` で起動用 SA に差し替える |
| GitHub Actions の WIF 認証が通らない | プロバイダの条件と実際のトークンが合っていない。リポジトリ名の変更に注意（条件はリポジトリ ID で書く） |
| SA を削除したあと、権限が `deleted:serviceAccount:...` として残る | SA を消す前に、バケット・シークレット・ジョブなどに付けた権限を外す |
| 手動実行と定期実行が重なる | `--parallelism` は1回の実行の中のタスク数で、実行どうしの重なりは防げない。どちらの実行も通知してから保存するため、同じ新着が二重に通知されうる。状態 JSON の楽観ロックで上書きは防がれ、後から保存しようとした方が `StateConflictError` で終わる。手動実行は定期実行の時刻を避ける |

# Lodestone Investigation

2026-11-27 時点の Lodestone（`jp.finalfantasyxiv.com`）の HTML 構造の調査結果。
テスト用 fixture は `test/fixtures/lodestone/` に匿名化して保存している。

## CWLS Member List

- URL: `/lodestone/crossworld_linkshell/<CWLS_ID>/`（2ページ目以降は `?page=N`）
- **1ページ50人**
- 存在しない CWLS ID は **HTTP 404**

| 取得したい値 | セレクタ / 取得方法 |
|---|---|
| メンバー要素 | `.ls__member .entry` |
| キャラ ID | `a.entry__link` の `href`（`/lodestone/character/<ID>/`、相対パス） |
| キャラ名 | `.entry__name` |
| アイコン URL | `.entry__chara__face img` の `src` |
| 総メンバー数 | `.parts__total`（例: `31 人`） |
| CWLS 名 | `.heading__linkshell__name` の先頭テキストノード |
| 現在ページ / 総ページ数 | `.btn__pager__current`（例: `1ページ / 2ページ`） |
| 次ページ | `a.btn__pager__next` の `href`（絶対URL）。最終ページでは `href="javascript:void(0);"` かつ `btn__pager__no` クラスが付く |

- ページャー（`.btn__pager`）はメンバー一覧の上下に2つある
- FC 未所属のメンバーは `.entry__freecompany__link` がない（今回は使わない）

## Blog List

- URL: `/lodestone/character/<CHARACTER_ID>/blog/`（2ページ目以降は `?page=N`）
- **1ページ20件**、デフォルトは**投稿の新しい順**
- 存在しないキャラ ID は **HTTP 404**
- キャラクターが非公開のときは、プロフィール・日記一覧とも **HTTP 403** のエラーページ（`body.error__body` 内の `.error__text` が `このページは非公開に設定されています。`）。404 も同じエラーページの雛形で文言だけが異なる

| 取得したい値 | セレクタ / 取得方法 |
|---|---|
| 記事要素 | `li.entry__blog` |
| 記事 URL / 記事 ID | `a.entry__blog__link` の `href`（`/lodestone/character/<CHARACTER_ID>/blog/<BLOG_ID>/`、相対パス） |
| タイトル | `.entry__blog__title` |
| 投稿日時 | `time script` の中の `ldst_strftime(<UNIX秒>, 'YMDHM')` から数値を抜き出す |
| サムネイル URL（任意） | `.entry__blog__img img` の `src`。画像なしの記事には要素自体がない |
| 総件数 | `.parts__total`（例: `38 件`） |

- 日記が0件のときは `li.entry__blog` がなく、`p.parts__zero`（`表示できる日記がありません。`）が出る。`.parts__total` も出ない
- 未ログインでは公開記事のみ表示される（`.entry__blog__status--open`）
- サイドバーにも `ldst_strftime(...)` があるため、日時は必ず `li.entry__blog` の内側から取る

## Findings Affecting Design

| # | 発見 | 設計への影響 |
|---|---|---|
| 1 | 投稿日時は HTML 内の `ldst_strftime(<UNIX秒>)` から取得できる | 想定どおり。ブラウザ実行は不要で cheerio で足りる |
| 2 | 記事 ID は**数値**で、新しい記事ほど大きい（例: 5732222 > 5729736） | 新着判定は投稿日時（`latestPostedAt`）のみで行う。ID は数値文字列として扱う |
| 3 | 日記一覧は新しい順で1ページ20件 | 1回の実行で1キャラ20件超の投稿は想定しないため、**1ページ目だけ**の取得で足りる |
| 4 | CWLS は1ページ50人 | 〜50人規模でも50人ちょうどを超えると2ページになるため、**ページング対応は必須** |
| 5 | `.parts__total` に総メンバー数がある | 「0人なら中断」に加え、**総数 > パースした人数なら中断**する。`.parts__total` 自体がなくなる可能性もあるため、取得できない場合はこのガードをスキップする（必須項目にはしない） |
| 6 | 日記0件は `.parts__zero`、キャラ非公開は 403 のエラーページで返る | どちらも「記事0件」として扱う。新規メンバーなら記録のみ。非公開は 403 かつ文言で判別し、それ以外の 403 は取得失敗のまま（日本語版の文言のみ対応） |
| 7 | 存在しないキャラ / CWLS は 404 | キャラは「取得失敗 → スキップ」、CWLS は「異常終了」で現設計どおり |
| 8 | アイコン URL は CWLS メンバー一覧から取れる | Embed の author アイコンに使う。日記一覧ページを別途パースする必要はない |

## Not Verified

- **メンテナンス時のレスポンス**: 調査時点でメンテナンス中でなかったため未確認。2xx 以外はすべて取得失敗として扱う
- **レート制限**: 公式の基準は公開されていない。2秒間隔で十数リクエスト、700ms 間隔で CWLS 1つ分（30人強）を取得した範囲では制限されなかった。`REQUEST_INTERVAL_MS`（デフォルト1500ms）で調整でき、本番は 700ms で運用している。403 / 429 が出始めたら、デプロイせずに Cloud Run Jobs の環境変数で間隔を広げる

## Fixtures

| ファイル | 元データ | 内容 |
|---|---|---|
| `cwls-members-single-page.html` | 調査用 CWLS（31人） | 1ページのみ。メンバー3人に削減 |
| `cwls-members-page1-of-2.html` | 公開 CWLS（51人） | 2ページ中1ページ目。メンバー3人に削減、総数4人 |
| `cwls-members-page2-of-2.html` | 同上 | 2ページ中2ページ目。メンバー1人 |
| `blog-list-with-entries.html` | 調査用 CWLS のメンバー | 記事3件（1件目のみサムネイルあり）、2ページ中1ページ目 |
| `blog-list-empty.html` | 同上 | 日記0件 |
| `blog-list-private.html` | 同上（キャラ非公開のメンバー） | 403 のエラーページ。ヘッダー・フッター・スクリプト類を除去 |

匿名化の内容:

- キャラ ID → `10000001` 〜、キャラ名 → `MemberNN Example`
- CWLS ID → `0123456789abcdef0123456789abcdef01234567`、CWLS 名 → `Example_Linkshell`
- FC ID / FC 名 → ダミー値、アイコン・サムネイル URL → ダミー URL
- 記事 ID → `5000000` から降順、タイトル → `Diary Title N`、投稿日時 → `2026-01-01T00:00:00Z` から1日ずつ過去
- ページ本体（`.ldst__main`）の必要部分のみ残し、サイドバー・ヘッダー・スクリプト類は除去

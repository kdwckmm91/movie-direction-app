# 動画ディレクション用ローカルWebアプリ 要件定義書

* **対象リポジトリ**: `/Users/kuwekcm91/dev/ai-driven-moviemake`

* **配置推奨パス**: `docs/direction_app_requirements.md`

* **作成日**: 2026-12-10

* **ステータス**: Draft v1.0

## 1. 背景と目的

現在の動画制作パイプライン（`script.json` → `prepare_remotion.py` → Remotion レンダリング → `final.mp4` ＋ `direction_sheet.csv` / `.json`）では、書き出した動画を別プレーヤーで確認しながら、タイムスタンプと該当 `Beat ID` を目視で照合して修正指示をテキストでやり取りしている。

本アプリは、**動画の再生・一時停止とディレクションシート（Beat / Cue単位）をリアルタイムに双方向同期**させ、視聴しながらその場で修正指示を記録・出力できるローカルWebアプリを提供することで、レビューから再ビルドまでのサイクルを高速化することを目的とする。

## 2. 想定利用環境・前提

| 項目 | 仕様・前提 | 
| ----- | ----- | 
| **実行環境** | 自宅Mac（macOS / Apple Silicon）上のローカルサーバー（`http://localhost:<port>`） | 
| **対象ブラウザ** | Google Chrome / Safari（最新版） | 
| **対象ファイル** | `channels/<channel_id>/episodes/<episode_id>/output/` 配下の `final.mp4`, `subtitles.srt`, `direction_sheet.json`, `direction_sheet.csv` | 
| **認証・クラウド** | 不要（ローカル完結・外部への動画アップロードを行わない） | 

## 3. 機能要件（フェーズ別）

### 3.1 MVP（Phase 1：最優先実装）

| ID | カテゴリ | 要件名 | 詳細仕様 | 
| ----- | ----- | ----- | ----- | 
| **F-01** | プロジェクト管理 | エピソード自動スキャン・切替 | `channels/*/episodes/*` を自動走査し、`final.mp4` と `direction_sheet.json` が存在するエピソードをプルダウンで選択できること。 | 
| **F-02** | 動画再生 | 基本再生・倍速・シーク | 再生/一時停止、倍速再生（`0.5x` / `1.0x` / `1.25x` / `1.5x` / `2.0x`）、±1秒/±5秒スキップ、音量調整。500MB超の `final.mp4` でもストレスなくシークできるよう **HTTP `206 Partial Content`（Rangeリクエスト）** に対応すること。 | 
| **F-03** | 同期 | 動画 ⇄ シート双方向同期 | 再生時刻に応じて該当する Cue 行を自動ハイライト＆自動スクロールする。逆にシート上の Cue 行（または時間列）をクリックすると、その Cue の `start_sec` に即シークすること。 | 
| **F-04** | ディレクション | 停止即コメント（Stop & Comment） | 再生中に一時停止（`Space` または専用ボタン）した際、現在時刻に該当する `(beat_id, cue_index)` の入力欄へ即座にフォーカスし、コメントを記入できること。 | 
| **F-05** | ディレクション | タグ・ステータス管理 | 各 Cue に対してステータス（`未確認` / `OK` / `要修正` / `修正済`）と修正カテゴリタグ（`画像変更` / `タイミング` / `字幕` / `演出・動き` / `ナレーション` / `レイアウト`）を付与できること。 | 
| **F-06** | タイムライン可視化 | コメントマーカー表示 | 動画シークバー上に、コメント入力済み・`要修正` ステータスの Cue 位置を色付きマーカーで表示し、クリックで該当箇所へジャンプできること。 | 
| **F-07** | 保存・出力 | 自動保存・CSV/JSON書き出し | 編集内容をローカルの `direction_sheet.json` へ自動保存（デバウンス保存）し、ワンクリックで既存フォーマット互換の `direction_sheet.csv`（UTF-8 BOM）を上書き出力できること。 | 
| **F-08** | AI連携 | 修正指示プロンプトコピー | `要修正` またはコメントありの行だけを抽出し、`Beat ID`・時間帯・ナレーション・修正指示をまとめた Markdown テキストをクリップボードへ1クリックコピーできること。 | 

### 3.2 Phase 2（レビュー精度向上）

| ID | カテゴリ | 要件名 | 詳細仕様 | 
| ----- | ----- | ----- | ----- | 
| **F-09** | フィルタ | 絞り込み表示 | 「コメントありのみ」「`要修正` のみ」「特定タグのみ」でシート行をフィルタリング表示。 | 
| **F-10** | 字幕確認 | `subtitles.srt` 重畳・照合 | 動画上の焼き込み字幕と `subtitles.srt` のテキスト・タイミングを並べて確認できるトグル表示。 | 
| **F-11** | 比較再生 | バージョン比較（v1 vs v2） | 同一テーマの別バージョン（例：`..._aitm` と `..._aitm_v2`）を同一タイムスタンプで切り替え比較再生。 | 
| **F-12** | メモ拡張 | フレーム静止画キャプチャ | 停止中のフレームを PNG としてクリップボードコピー／コメント添付し、位置ズレや被りを視覚的に指示できる機能。 | 

### 3.3 Phase 3（制作パイプライン直接連携）

| ID | カテゴリ | 要件名 | 詳細仕様 | 
| ----- | ----- | ----- | ----- | 
| **F-13** | ビルド連携 | 部分プレビュー静止画生成 | 指定した `Beat ID` の代表フレーム静止画をアプリ上から `remotion still` で再生成し、修正結果を即座にプレビュー。 | 
| **F-14** | ビルド連携 | バリデーション・再ビルド起動 | アプリから `validate_script.py` および本編再ビルドコマンドをバックグラウンド実行し、進捗ログを表示。 | 

## 4. データ設計・既存パイプライン連携

### 4.1 主キー設計

1つの `Beat ID`（例：`sec_04_b2`）に対して複数のナレーション Cue が存在するため、レコードの一意キーは **`(beat_id, cue_index)`** とする。

### 4.2 `direction_sheet.json` 拡張スキーマ

既存の `pipeline/export_direction_sheet.py` を拡張し、以下のフィールドを出力・保持する。

```json
{
  "episode_id": "20261209_rakuten_sec_aitm_v2",
  "channel": "ch1_cyber_defense",
  "fps": 60,
  "duration_sec": 352.13,
  "updated_at": "2026-12-10T07:35:00+09:00",
  "rows": [
    {
      "id": "sec_04_b2__0",
      "beat_id": "sec_04_b2",
      "cue_index": 0,
      "time_label": "02:55 - 03:02",
      "start_sec": 175.18,
      "end_sec": 182.40,
      "narration": "しかも証券口座の乗っ取りは、銀行のように他人名義の口座へ直接出金する手口とは違います。",
      "current_direction": "[flow_steps] / 全体俯瞰・導入",
      "direction_comment": "",
      "tags": [],
      "status": "unreviewed"
    }
  ]
}
```

* `status` 取りうる値：`unreviewed`（未確認）/ `ok`（OK）/ `needs_fix`（要修正）/ `resolved`（修正済）

* `direction_sheet.csv` への出力時は、従来通りの5列（`時間`, `Beat ID`, `ナレーション内容`, `現状の演出・動きの狙い`, `ディレクション`）を維持し、必要に応じ `ステータス`, `タグ` 列を末尾に追加可能とする。

## 5. UI・操作性要件

### 5.1 画面レイアウト（2ペイン構成）

* **ヘッダー**: エピソード選択プルダウン、フィルタボタン（すべて / 要修正のみ）、保存状態インジケータ、`CSV書き出し`・`AI指示文コピー` ボタン。

* **左ペイン（約 55〜60%幅）**:

  * 16:9 動画プレーヤー（`final.mp4`）

  * カスタムコントロールバー（再生/停止、倍速、現在時刻 / 総尺、現在の `Beat ID` バッジ）

  * コメントマーカー付きタイムラインバー

  * 停止中 Cue のクイックコメント入力エリア（タグ選択ボタン＋テキストエリア＋ステータス切替）

* **右ペイン（約 40〜45%幅）**:

  * Cue 一覧テーブル／カードリスト（時間、Beat ID、ナレーション、現状演出、ディレクションコメント、ステータスバッジ）

  * 再生中の Cue を常時ハイライトし、クリックで該当位置へシーク

### 5.2 キーボードショートカット（キーボードファースト）

※コメント入力欄にフォーカス中（テキスト入力中）は `Cmd/Ctrl + Enter` と `Esc` のみ有効とし、通常の文字入力を妨げないこと。

| キー | 動作 | 
| ----- | ----- | 
| `Space` | 再生 / 一時停止（一時停止時は該当 Cue を選択状態にする） | 
| `C` | 再生を一時停止し、現在 Cue のコメント入力欄へフォーカス | 
| `←` / `→` | 1秒戻す / 1秒進める（`Shift` 併用で 5秒） | 
| `↑` / `↓` | 前の Cue / 次の Cue へジャンプ | 
| `O` | 現在の Cue を `OK` にして次の Cue へ進む | 
| `Cmd / Ctrl + Enter` | コメントを確定・保存して入力フォーカスを解除（または再生再開） | 
| `Esc` | コメント入力欄からフォーカスを外す | 

## 6. 推奨技術構成・ローカルAPI仕様

### 6.1 技術スタック案（リポジトリ親和性重視）

既存の `ai-driven-moviemake` には Python（パイプライン）と Node.js / React / TypeScript（`remotion-studio`）が既に導入済みであるため、新規環境構築を最小限に抑える構成を推奨する。

* **フロントエンド**: React + TypeScript + Vite（`direction-app/frontend`）

* **バックエンド**: Python FastAPI + Uvicorn（`direction-app/server.py`）または Node.js（Express / Fastify）

  * Python（FastAPI）にすると `pipeline/export_direction_sheet.py` や将来の `validate_script.py` 呼び出しと直接連携しやすい。

* **起動方法**: リポジトリルートから単一コマンド（例：`./scripts/run_direction_app.sh` または `npm run direction`）で起動し、自動でブラウザを開く。

### 6.2 バックエンド API エンドポイント（MVP）

| Method | Path | 概要 | 
| ----- | ----- | ----- | 
| `GET` | `/api/episodes` | `channels/*/episodes/*` をスキャンし、利用可能なエピソード一覧を返却 | 
| `GET` | `/api/episodes/{channel}/{episode_id}/sheet` | `direction_sheet.json` を返却（未生成の場合は `export_direction_sheet.py` を自動実行して生成） | 
| `PUT` | `/api/episodes/{channel}/{episode_id}/sheet` | 編集済みシートを `direction_sheet.json` に保存 | 
| `POST` | `/api/episodes/{channel}/{episode_id}/export-csv` | `direction_sheet.csv`（UTF-8 BOM）を書き出し | 
| `GET` | `/api/episodes/{channel}/{episode_id}/video` | `final.mp4` を **HTTP Range（206 Partial Content）対応** でストリーミング配信 | 

## 7. 非機能要件

* **パフォーマンス**:

  * 動画シーク・Cue ジャンプの応答時間は 200ms 以内を目標とする。

  * コメント入力は 500ms デバウンスで自動保存し、ブラウザリロードや誤操作による入力内容の消失を防ぐ。

* **データ整合性**:

  * `direction_sheet.json` の書き込みは一時ファイル経由のアトミック置換（write → rename）で行い、破損を防止する。

  * パイプライン側で `export_direction_sheet.py` を再実行した際、既存の `direction_comment`・`status`・`tags` が消えないよう、マージオプション（`--preserve-comments`）を用意する。

* **セキュリティ**:

  * サーバーは `127.0.0.1`（ループバック）のみにバインドし、外部ネットワークへ公開しない。

  * API の `channel` / `episode_id` パラメータはパストラバーサル対策（`..` や `/` の拒否、リポジトリ配下の正規化パス検証）を実施する。

## 8. 開発マイルストーン

1. **Step 1（データ基盤整備）**: `pipeline/export_direction_sheet.py` を拡張し、`direction_sheet.json` に `start_sec` / `end_sec` / `cue_index` / `status` / `tags` を含めるとともに、再生成時の既存コメント保持（`--preserve-comments`）を実装する。

2. **Step 2（MVP構築）**: FastAPI ローカルサーバー（Range配信・シート保存API）＋ React/Vite 2ペインUI を `direction-app/` に実装し、1エピソードを通しでレビュー・指示出力できる状態にする。

3. **Step 3（実運用改善・Phase 2）**: 実際に運用しながら、フィルタ・SRT確認・フレームキャプチャ・v1/v2比較機能を追加する。

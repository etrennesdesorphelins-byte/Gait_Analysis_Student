# 歩行動作分析 学習支援Webアプリ

理学療法学科「動作分析学」正常歩行演習のための、端末内で完結する静的Webアプリです。仕様の正本は [Requirements_Definition.md](Requirements_Definition.md)、技術方針は [Technical_Proposal.md](Technical_Proposal.md)、実装状況は [docs/Implementation_Status.md](docs/Implementation_Status.md) を参照してください。

> **現在の段階：開発版（0.2.0）。全8画面（学生情報〜PDF保存）を実装済みですが、iPad 実機・人物が写った実動画での確認が未完了です。授業では使用しないでください。**
>
> 未対応：CSV・PNG・JSON の保存と再読込（R10）、説明ページ（R11）、発展項目・歩行戦略マップ・詳細8イベント・動画ハッシュ（SHOULD）。

## 個人情報の方針

- 動画・氏名・学籍番号・座標・PDF は端末内（ブラウザ内）でのみ処理し、外部へ送信しません。
- モデル・WASM・フォントはすべてこのサイトから配信します（外部 CDN なし）。
- 外部通信は CSP（`connect-src 'self'`）と通信ガード（[src/security/networkGuard.ts](src/security/networkGuard.ts)）の二重で遮断します。
  - 注意：`@mediapipe/tasks-vision` 1.3.0 は推定タスク生成時に `https://odml.pa.googleapis.com/v1/log` へ利用統計の送信を試みます（無効化オプションなし）。本アプリではこれを接続前に遮断します（PC 実測で遮断を確認済み）。
- 学生の動画・PDF・JSON・CSV をリポジトリや Issue に登録しないでください（`.gitignore` で主な形式を除外）。

## 開発

Node.js 24 以上。

```bash
npm ci            # 依存（版固定）の導入
npm run dev       # 開発サーバ（http://localhost:5173/）
npm test          # 単体テスト（Vitest）
npm run build     # 本番ビルド（dist/、CSP を注入）
npm run preview   # ビルド結果の確認（http://localhost:4173/Gait_Analysis_Student/）
npm run smoke     # PC 補助の自動試験：技術検証ページ（preview 起動中に実行。ローカルの Microsoft Edge を使用）
npm run ui-smoke  # PC 補助の自動試験：本体画面の通し操作（下記）
```

### 本体画面の通し試験

```bash
VITE_E2E=1 npm run build   # 試験用フック入りでビルド（公開版には含めない）
npm run preview
npm run ui-smoke           # 学生情報 → … → PDF 作成・ダウンロードまで
```

合成動画には人物が写っていないため、試験用フックで骨格データを注入して手動修正・結果・PDF を試験します。フックのない公開版に対して実行すると、画面1〜5のみを試験します。

### iPad での確認

WebCodecs は HTTPS（安全なコンテキスト）でのみ利用できるため、iPad から PC の開発サーバへ `http://` で接続しても動画処理は動きません。GitHub Pages（HTTPS）に配信して確認します。

### GitHub Pages への公開

1. GitHub にリポジトリ `Gait_Analysis_Student` を作成し、このフォルダを push します。
2. リポジトリの Settings → Pages → Build and deployment の Source で「GitHub Actions」を選びます。
3. `main` への push で [.github/workflows/deploy.yml](.github/workflows/deploy.yml) が テスト → ビルド → 配信 を行います。
4. 公開URL：`https://<アカウント名>.github.io/Gait_Analysis_Student/`

## 同梱アセットとライセンス

| ファイル | 内容 | ライセンス |
|---|---|---|
| `public/models/pose_landmarker_{lite,full}.task` | MediaPipe Pose Landmarker（float16/1） | Apache-2.0（[public/models/LICENSE.txt](public/models/LICENSE.txt)） |
| `public/fonts/NotoSansJP-{Regular,Bold}.ttf` | Noto Sans JP 静的インスタンス（Google Fonts v57） | SIL OFL 1.1（[public/fonts/OFL.txt](public/fonts/OFL.txt)） |
| `public/wasm/` | MediaPipe WASM（ビルド時に node_modules からコピー） | Apache-2.0 |

## 技術メモ（実装上の決定）

- **フレーム取得**：mp4box.js で moov のみ読み込み（moov 末尾の動画にも対応）、WebCodecs `VideoDecoder` でキーフレームから必要区間だけデコード。各フレームの時刻は提示時刻（PTS）を使用し、固定 fps で割らない。
- **日本語 PDF**：pdf-lib の文書構造のみ使用し、フォント埋め込みは自前実装（[src/export/font/](src/export/font/)）。pdf-lib + fontkit では Noto Sans JP のサブセット化で文字欠落、文字配置（GSUB `locl`）で数字の幅ずれが起きることを確認したため。字形 ID を保持したサブセットで、異体字（髙・﨑・𠮷）も区別して出力する。

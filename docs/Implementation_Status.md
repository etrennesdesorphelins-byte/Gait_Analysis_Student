# 実装状況（要件ID対応表）

- 更新：2026-12-11
- 凡例：**未着手** / **基盤のみ**（計算・部品はあるが画面なし）/ **実装済・未検証**（PC 試験のみ、iPad 未確認）/ **合格**（iPad 実機で確認）
- 「合格」は iPad 実機での確認後にのみ記入する。PC（Edge）での自動試験は補助的な確認であり、合格の根拠にしない。

## 要件（R01–R16）

| ID | 内容 | 状況 | 実装・根拠 |
|---|---|---|---|
| R01 | 学生情報・同意 | 実装済・未検証 | 画面1（[StudentScreen.tsx](../src/app/screens/StudentScreen.tsx)）。身長の全角数字変換・範囲検査、PDF非対応字の警告、同意。PC UI 試験のみ |
| R02 | 動画選択・再生・コマ送り | 実装済・未検証 | 画面2（[VideoScreen.tsx](../src/app/screens/VideoScreen.tsx)）、[FrameViewer.tsx](../src/components/FrameViewer.tsx)（±1/±10、0.25/0.5/1倍再生、拡大・ピンチ）。iPad 実機・実撮影動画は未確認 |
| R03 | 身長による距離補正 | 実装済・未検証 | 画面3（[CalibrationScreen.tsx](../src/app/screens/CalibrationScreen.tsx)）。低速度は共通係数（撮影条件の確認必須）または個別補正。拡大時のタップ座標変換を PC で確認 |
| R04 | 手動5イベント | 実装済・未検証 | 画面4（[EventsScreen.tsx](../src/app/screens/EventsScreen.tsx)）。順序エラー表示、時間系指標の即時表示 |
| R05 | 骨格推定・進捗・中止 | 実装済・未検証 | 画面5（[PoseScreen.tsx](../src/app/screens/PoseScreen.tsx)、[runPose.ts](../src/pose/runPose.ts)）。E1〜E5 全フレーム（間引きなし）、Full/Lite・入力解像度・GPU/CPU 選択、進捗・残り時間・中止・再試行、品質表示（[quality.ts](../src/pose/quality.ts)）。E1/E5 変更で無効化。**人物が写った動画では未確認**（PC 試験は人物なし合成動画で流れのみ確認） |
| R06 | ランドマーク手動修正・履歴 | 未着手 | |
| R07 | 時間距離因子・角度・品質 | 基盤のみ | 時間距離因子・3関節角度・101点正規化・ピーク値（[normalize.ts](../src/domain/normalize.ts)、[kinematics.ts](../src/domain/kinematics.ts)）、単体テスト合格。結果画面は未実装 |
| R08 | 条件比較・グラフ同期 | 未着手 | 差・変化率・%pt の関数のみ |
| R09 | 日本語PDF | 基盤のみ | 日本語フォント埋め込みを自前実装（[src/export/font/](../src/export/font/)）、検証ページ3。iPad での保存は未確認 |
| R10 | CSV/PNG/JSON・全消去 | 未着手 | |
| R11 | 説明ページ | 未着手 | |
| R12 | 発展項目 | 基盤のみ | SVA・TLA相当角の式のみ |
| R13 | 歩行戦略マップ・同期比較 | 未着手 | 等速度線の式のみ |
| R14 | 詳細8イベント | 未着手 | |
| R15 | 動画ハッシュ | 未着手 | hash-wasm を導入済み |
| R16 | 自動推定・複数周期 | 対象外（LATER） | |

## 受入条件（A01–A12）

| ID | 状況 | メモ |
|---|---|---|
| A01 | 未検証 | 画面1〜4は PC UI 試験（[scripts/ui-smoke.mjs](../scripts/ui-smoke.mjs)）で一連の操作を確認。骨格推定以降は未実装 |
| A02 | 一部 | 順序エラー検出の単体テストと PC UI 試験での表示確認 |
| A03 | 単体テスト合格 | 1.70 m / 850 px → 0.002 m/px |
| A04 | 単体テスト合格 | 技術提案 §11.1 の時間距離因子・角度の期待値 |
| A05 | 単体テスト合格 | 画像左右反転＋進行方向反転で角度一致 |
| A06 | 未着手 | |
| A07 | 未着手 | |
| A08 | 未検証 | PDF 生成は PC で確認（Acrobat エンジン・pdf.js で字形・幅を目視確認）。iPad 保存は未確認 |
| A09 | 未着手 | |
| A10 | 一部 | 時刻（混在スロー・編集リスト）・イベント順序・未補正の拒否は単体テスト済 |
| A11 | PC 予備確認のみ | Edge で外部要求 0 件。MediaPipe の利用統計送信を通信ガードで遮断。iPad で要確認 |
| A12 | 未検証 | |

## 技術検証（Phase 2）の確認項目

iPad で GitHub Pages（HTTPS）の検証ページを開き、「結果をコピー」の内容を記録する。

| 項目 | PC（Edge）結果 | iPad 結果 |
|---|---|---|
| 合成動画のフレーム精度（連続・ランダム・キーフレーム境界） | 不一致 0 | 未 |
| video 要素シークの精度（比較用） | 24/24 | 未 |
| 実際の iPad 撮影動画（60fps）の読込・コマ送り・回転 | — | 未 |
| MediaPipe Lite/Full、GPU/CPU の処理時間（1周期） | 人物なしで実行経路のみ確認 | 未 |
| 漢字入り PDF の生成・共有シート保存・ダウンロード | 生成 0.5 s、0.46 MB | 未 |

## PC UI 試験（scripts/ui-smoke.mjs、Edge・1180×820・タッチ・DPR 2）

合成動画（120フレーム）で画面1〜4を通しで操作。補正係数 1.70 m / 500 px = 0.0034、拡大2.25倍後のタップで 1.70 m / 300 px = 0.005667（画像座標に正しく変換）、イベント 10/20/30/40/50 で周期 0.667 s・歩行率 180.0・立脚/遊脚 75/25 %・両脚支持 50 %、順序エラー検出、再生、全消去を確認。iPad 実機の代わりにはならない。

## 実装中に判明した事項

1. **pdf-lib + fontkit の日本語不具合**：Noto Sans JP で `subset:true` は文字欠落、文字配置（GSUB `locl`）で数字の幅ずれ。フォント埋め込みを自前実装に置換し、字形 ID 保持サブセットで解決（単体テスト・2ビューアで目視確認）。
2. **MediaPipe の外部送信**：`@mediapipe/tasks-vision` 1.3.0 は `https://odml.pa.googleapis.com/v1/log` へ利用統計を送信しようとする（無効化オプションなし）。CSP と通信ガードで二重に遮断。
3. **WebCodecs は HTTPS 必須**：iPad での確認は GitHub Pages 経由で行う。

// R05：選択区間（E1〜E5）の骨格推定。全フレームを提示順に1枚ずつ推定し、間引きはしない。
// 推定ごとに Pose Landmarker を新規作成して追跡状態をリセットし（技術提案 §5.3）、終了時に解放する。
import type { LoadedVideo } from '../video/loadVideo';
import { drawFrameTo } from '../video/frameReader';
import { PoseEstimator, type PoseDelegate, type PoseModel, type RawPose } from './poseEstimator';

export interface PoseSettings {
  model: PoseModel;
  /** 要求した実行方式 */
  delegate: PoseDelegate;
  /** 推定入力の長辺 px（元画像より大きい場合は原寸）。座標は元画像 px に戻して保存する */
  inputLongSide: number;
  /** 低信頼度とみなす visibility の閾値（初期候補 0.5、実機検証で決定） */
  threshold: number;
}

export interface PoseRun {
  /** 推定した提示フレーム範囲 [first, last] */
  first: number;
  last: number;
  /** frames[i] は提示フレーム first + i の推定結果（人物を検出できなければ null）。原推定データとして不変 */
  frames: readonly (RawPose | null)[];
  settings: PoseSettings;
  /** 実際に使われた実行方式（GPU 失敗時は CPU） */
  delegateUsed: PoseDelegate;
  modelVersion: string;
  elapsedMs: number;
}

export interface PoseProgress {
  done: number;
  total: number;
  elapsedMs: number;
}

export async function runPose(
  loaded: LoadedVideo,
  first: number,
  last: number,
  settings: PoseSettings,
  onProgress: (p: PoseProgress) => void,
  signal: AbortSignal,
): Promise<PoseRun> {
  const { video, reader } = loaded;
  const total = last - first + 1;
  const t0 = performance.now();
  onProgress({ done: 0, total, elapsedMs: 0 });
  const est = await PoseEstimator.create(settings.model, settings.delegate);
  try {
    if (signal.aborted) throw new DOMException('中止しました', 'AbortError');
    const full = document.createElement('canvas');
    const long = Math.max(video.width, video.height);
    const scale = long > settings.inputLongSide ? long / settings.inputLongSide : 1;
    const inW = Math.round(video.width / scale);
    const inH = Math.round(video.height / scale);
    const input = scale === 1 ? full : document.createElement('canvas');
    if (input !== full) {
      input.width = inW;
      input.height = inH;
    }
    const inputCtx = input === full ? null : input.getContext('2d')!;
    const origin = video.frames[0]!.ptsSec;
    const frames: (RawPose | null)[] = [];
    await reader.readRange(
      first,
      last,
      async (frame, idx) => {
        drawFrameTo(frame, full, video);
        if (inputCtx) inputCtx.drawImage(full, 0, 0, inW, inH);
        // 実スケール（縦横で丸め誤差が出ないよう各軸で戻す）
        const pose = est.detect(input, inW, inH, 1, (video.frames[idx]!.ptsSec - origin) * 1000);
        frames.push(pose ? rescale(pose, video.width / inW, video.height / inH) : null);
        onProgress({ done: frames.length, total, elapsedMs: performance.now() - t0 });
        // UI 更新と中止のために制御を返す
        if (frames.length % 3 === 0) await new Promise((r) => setTimeout(r, 0));
      },
      signal,
    );
    full.width = full.height = 0;
    input.width = input.height = 0;
    if (frames.length !== total) throw new Error(`推定したフレーム数（${frames.length}）が区間（${total}）と一致しません。`);
    return {
      first,
      last,
      frames,
      settings,
      delegateUsed: est.info.delegate,
      modelVersion: est.info.modelVersion,
      elapsedMs: performance.now() - t0,
    };
  } finally {
    est.close();
  }
}

function rescale(p: RawPose, sx: number, sy: number): RawPose {
  const out = {} as RawPose;
  for (const k of Object.keys(p) as (keyof RawPose)[]) {
    const v = p[k];
    out[k] = v ? { ...v, xPx: v.xPx * sx, yPx: v.yPx * sy } : null;
  }
  return out;
}

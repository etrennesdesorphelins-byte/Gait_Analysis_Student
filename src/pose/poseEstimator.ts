// MediaPipe Pose Landmarker のアダプター（メインスレッド・小バッチ、技術提案 §5.3・§10）。
// モデル・WASM は自己配信（BASE_URL 配下）。正規化座標は推定入力画像の幅・高さを乗じて元画像 px に戻す。
import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import { LANDMARK_KEYS, MEDIAPIPE_INDEX, type LandmarkKey } from './landmarks';

export type PoseModel = 'lite' | 'full';
export type PoseDelegate = 'GPU' | 'CPU';

export interface RawLandmark {
  xPx: number;
  yPx: number;
  visibility?: number;
  presence?: number;
}
export type RawPose = Record<LandmarkKey, RawLandmark | null>;

export interface PoseEstimatorInfo {
  model: PoseModel;
  delegate: PoseDelegate;
  modelVersion: string;
  initMs: number;
}

const base = import.meta.env.BASE_URL;
export const MODEL_FILES: Record<PoseModel, string> = {
  lite: `${base}models/pose_landmarker_lite.task`,
  full: `${base}models/pose_landmarker_full.task`,
};
export const MODEL_VERSION: Record<PoseModel, string> = {
  lite: 'pose_landmarker_lite/float16/1 + tasks-vision 1.3.0',
  full: 'pose_landmarker_full/float16/1 + tasks-vision 1.3.0',
};

export class PoseEstimator {
  private lastTs = -1;
  private constructor(
    private landmarker: PoseLandmarker,
    readonly info: PoseEstimatorInfo,
  ) {}

  /** GPU 指定で失敗した場合は CPU へフォールバックし、info.delegate に実際の値を記録する。 */
  static async create(model: PoseModel, delegate: PoseDelegate): Promise<PoseEstimator> {
    const t0 = performance.now();
    const fileset = await FilesetResolver.forVisionTasks(`${base}wasm`);
    const make = (d: PoseDelegate) =>
      PoseLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: MODEL_FILES[model], delegate: d },
        runningMode: 'VIDEO',
        numPoses: 1,
        minPoseDetectionConfidence: 0.5,
        minPosePresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
        outputSegmentationMasks: false,
      });
    let used = delegate;
    let lm: PoseLandmarker;
    try {
      lm = await make(delegate);
    } catch (e) {
      if (delegate !== 'GPU') throw e;
      used = 'CPU';
      lm = await make('CPU');
    }
    return new PoseEstimator(lm, {
      model,
      delegate: used,
      modelVersion: MODEL_VERSION[model],
      initMs: performance.now() - t0,
    });
  }

  /**
   * 1 フレームを推定する。
   * @param input 推定入力（元画像を縮小したものでもよい）
   * @param scale 元画像 px / 入力 px
   * @param timestampMs 撮影時刻（ms）。単調増加を保証する。
   */
  detect(input: TexImageSource, inputW: number, inputH: number, scale: number, timestampMs: number): RawPose | null {
    let ts = Math.round(timestampMs);
    if (ts <= this.lastTs) ts = this.lastTs + 1;
    this.lastTs = ts;
    const result = this.landmarker.detectForVideo(input, ts);
    const pose = result.landmarks[0];
    if (!pose) return null;
    const out = {} as RawPose;
    for (const key of LANDMARK_KEYS) {
      const p = pose[MEDIAPIPE_INDEX[key]];
      out[key] =
        p && Number.isFinite(p.x) && Number.isFinite(p.y)
          ? { xPx: p.x * inputW * scale, yPx: p.y * inputH * scale, visibility: p.visibility, presence: p.presence }
          : null;
    }
    return out;
  }

  close(): void {
    this.landmarker.close();
  }
}

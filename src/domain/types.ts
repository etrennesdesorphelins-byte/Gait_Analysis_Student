// ドメイン型（技術提案 §3）。数値は内部で丸めない。欠測は null。NaN/Infinity を保存しない。
import type { LandmarkKey } from '../pose/landmarks';

export type Condition = 'comfortable' | 'slow';
export type Side = 'right' | 'left';
/** 進行方向：+1 = 画面左→右、-1 = 画面右→左 */
export type Direction = 1 | -1;
export type EventKey = 'ic1' | 'contraTO' | 'contraIC' | 'to' | 'ic2';
export const EVENT_KEYS: readonly EventKey[] = ['ic1', 'contraTO', 'contraIC', 'to', 'ic2'];

export interface FrameRef {
  /** 提示順のフレーム番号 */
  index: number;
  /** 提示時刻（秒） */
  ptsSec: number;
  /** 撮影時刻（秒）＝ (ptsSec − 原点) × captureTimeFactor */
  captureSec: number;
}

export interface Landmark {
  xPx: number;
  yPx: number;
  visibility?: number;
  presence?: number;
}

export type PoseRecord = Partial<Record<LandmarkKey, Landmark | null>>;

export interface FramePose {
  frame: FrameRef;
  raw: PoseRecord;
}

export interface Edit {
  frameIndex: number;
  landmark: LandmarkKey;
  xPx: number;
  yPx: number;
}

export interface Calibration {
  heightM: number;
  frame: FrameRef;
  top: [number, number];
  floor: [number, number];
  heightPx: number;
  mPerPx: number;
  source: Condition;
  shared: boolean;
}

/** 物理座標（px 単位）：X = d·xPx（進行方向正）、Y = −yPx（上向き正） */
export interface Vec2 {
  X: number;
  Y: number;
}

// 1条件の解析（要件 §8、技術提案 §6〜§8）。原推定データ＋手動修正から有効座標を作り、
// 時間距離因子・3関節角度・101点正規化・代表値・品質を計算する。入力が変われば丸ごと再計算する（純粋関数）。
import { jointAnglesFromPose } from '../domain/angles';
import { summarizeKinematics, type KinematicSummary } from '../domain/kinematics';
import { normalize101, type Sample } from '../domain/normalize';
import { computeSpatiotemporal, validateEventOrder, type Spatiotemporal } from '../domain/spatiotemporal';
import { EVENT_KEYS, type Direction, type EventKey, type FrameRef, type Landmark, type PoseRecord, type Side } from '../domain/types';
import { LANDMARK_KEYS, type LandmarkKey } from '../pose/landmarks';
import { eventPointKey, pointStatus } from '../pose/quality';
import type { PoseRun } from '../pose/runPose';
import type { EditMap, LowConfidencePolicy } from '../app/state';

export type PointSource = 'auto' | 'manual' | 'manualMissing' | 'lowExcluded' | 'missing';

export interface EffectivePose {
  pose: PoseRecord;
  source: Record<LandmarkKey, PointSource>;
}

/** 有効座標：手動点を最優先。自動点は欠測、または（設定により）低信頼度なら除外する。 */
export function effectivePose(run: PoseRun, edits: EditMap, frameIndex: number, policy: LowConfidencePolicy): EffectivePose {
  const raw = frameIndex >= run.first && frameIndex <= run.last ? run.frames[frameIndex - run.first] : null;
  const manual = edits[frameIndex] ?? {};
  const pose: PoseRecord = {};
  const source = {} as Record<LandmarkKey, PointSource>;
  for (const k of LANDMARK_KEYS) {
    if (k in manual) {
      const m = manual[k];
      pose[k] = m ? { xPx: m.xPx, yPx: m.yPx } : null;
      source[k] = m ? 'manual' : 'manualMissing';
      continue;
    }
    const p = raw?.[k] ?? null;
    const st = pointStatus(p, run.settings.threshold);
    if (st === 'missing') {
      pose[k] = null;
      source[k] = 'missing';
    } else if (st === 'low' && policy === 'exclude') {
      pose[k] = null;
      source[k] = 'lowExcluded';
    } else {
      pose[k] = p as Landmark;
      source[k] = 'auto';
    }
  }
  return { pose, source };
}

export type Joint = 'hip' | 'knee' | 'ankle';
export const JOINTS: readonly Joint[] = ['hip', 'knee', 'ankle'];
export const JOINT_LABEL: Record<Joint, string> = { hip: '股関節', knee: '膝関節', ankle: '足関節' };
export const JOINT_AXIS: Record<Joint, string> = { hip: '屈曲(+) / 伸展(−)', knee: '屈曲(+) / 伸展(−)', ankle: '背屈(+) / 底屈(−)' };

export interface TrialAnalysisInput {
  side: Side;
  direction: Direction;
  events: Partial<Record<EventKey, FrameRef>>;
  run: PoseRun;
  edits: EditMap;
  policy: LowConfidencePolicy;
  /** 提示フレーム番号 → 撮影時刻（秒） */
  frameTime: (index: number) => number;
  mPerPx: number | null;
  heightM: number | null;
}

export interface EventPointState {
  event: EventKey;
  frameIndex: number;
  key: LandmarkKey;
  source: PointSource;
}

export interface TrialQuality {
  frames: number;
  /** 手動修正した点の数（欠測指定を含む） */
  manualPoints: number;
  manualFrames: number;
  /** 解析側6点のうち、低信頼度で除外した点の延べ数 */
  lowExcluded: number;
  /** 解析側6点の欠測（未検出・欠測指定）の延べ数 */
  missing: number;
  /** 角度を算出できなかったフレーム数 */
  angleMissing: Record<Joint, number>;
  eventPoints: EventPointState[];
  messages: string[];
}

export interface TrialAnalysis {
  times: Required<Record<EventKey, number>>;
  spatiotemporal: Spatiotemporal;
  /** 実フレームの角度列（時刻昇順） */
  samples: Record<Joint, Sample[]>;
  /** 実フレームの番号（samples と同じ並び） */
  frameIndices: number[];
  /** 101 点（0〜100%）。欠測区間は null */
  normalized: Record<Joint, (number | null)[]>;
  kinematics: KinematicSummary;
  /** 各イベントの周期 %（E1=0、E5=100） */
  eventPct: Record<EventKey, number>;
  quality: TrialQuality;
}

export class AnalysisError extends Error {}

export function analyzeTrial(input: TrialAnalysisInput): TrialAnalysis {
  const { side, direction: d, events, run, edits, policy, frameTime } = input;
  const missingEv = EVENT_KEYS.filter((k) => !events[k]);
  if (missingEv.length) throw new AnalysisError('5イベントが揃っていません。');
  const times = Object.fromEntries(EVENT_KEYS.map((k) => [k, events[k]!.captureSec])) as Required<Record<EventKey, number>>;
  const order = validateEventOrder(times, side);
  if (order.errors.length) throw new AnalysisError(order.errors.join(' '));
  if (events.ic1!.index !== run.first || events.ic2!.index !== run.last) throw new AnalysisError('骨格推定の区間が現在のイベント（E1〜E5）と一致しません。推定し直してください。');

  const refKeys = LANDMARK_KEYS.filter((k) => k.startsWith(side));
  const samples: Record<Joint, Sample[]> = { hip: [], knee: [], ankle: [] };
  const frameIndices: number[] = [];
  let lowExcluded = 0;
  let missing = 0;
  const angleMissing: Record<Joint, number> = { hip: 0, knee: 0, ankle: 0 };
  for (let i = run.first; i <= run.last; i++) {
    const eff = effectivePose(run, edits, i, policy);
    for (const k of refKeys) {
      if (eff.source[k] === 'lowExcluded') lowExcluded++;
      else if (eff.source[k] === 'missing' || eff.source[k] === 'manualMissing') missing++;
    }
    const a = jointAnglesFromPose(eff.pose, side, d);
    const t = frameTime(i);
    frameIndices.push(i);
    for (const j of JOINTS) {
      samples[j].push({ t, v: a[j] });
      if (a[j] === null) angleMissing[j]++;
    }
  }

  // 接地時の踵の進行方向座標 X = d·xPx（技術提案 §6）
  const contra: Side = side === 'right' ? 'left' : 'right';
  const heelX = (ev: EventKey, s: Side): number | null => {
    const p = effectivePose(run, edits, events[ev]!.index, policy).pose[`${s}Heel` as LandmarkKey];
    return p ? d * p.xPx : null;
  };
  const spatiotemporal = computeSpatiotemporal({
    side,
    times,
    heelX: { A1: heelX('ic1', side), B3: heelX('contraIC', contra), A5: heelX('ic2', side) },
    mPerPx: input.mPerPx,
    heightM: input.heightM,
  });

  const t1 = times.ic1;
  const t5 = times.ic2;
  const normalized = {
    hip: normalize101(samples.hip, t1, t5),
    knee: normalize101(samples.knee, t1, t5),
    ankle: normalize101(samples.ankle, t1, t5),
  };
  const kinematics = summarizeKinematics(samples, times);
  const eventPct = Object.fromEntries(EVENT_KEYS.map((k) => [k, (100 * (times[k] - t1)) / (t5 - t1)])) as Record<EventKey, number>;

  const eventPoints: EventPointState[] = EVENT_KEYS.map((ev) => {
    const key = eventPointKey(ev, side);
    return { event: ev, frameIndex: events[ev]!.index, key, source: effectivePose(run, edits, events[ev]!.index, policy).source[key] };
  });
  const manualPoints = Object.values(edits).reduce((n, f) => n + Object.keys(f).length, 0);
  const messages: string[] = [];
  const frames = run.last - run.first + 1;
  for (const j of JOINTS) {
    if (angleMissing[j] === frames) messages.push(`${JOINT_LABEL[j]}角度は全フレームで算出できませんでした（必要な点が欠測）。`);
    else if (angleMissing[j] > 0) messages.push(`${JOINT_LABEL[j]}角度は ${angleMissing[j]} / ${frames} フレームで欠測です（グラフの線が切れます）。`);
  }
  const heelEvents = eventPoints.filter((e) => e.key.endsWith('Heel') && (e.source === 'missing' || e.source === 'manualMissing' || e.source === 'lowExcluded'));
  if (heelEvents.length) messages.push('接地時の踵が欠測のため、歩幅・速度などの距離は算出できません（手動修正で踵を指定してください）。');

  return {
    times,
    spatiotemporal,
    samples,
    frameIndices,
    normalized,
    kinematics,
    eventPct,
    quality: { frames, manualPoints, manualFrames: Object.keys(edits).length, lowExcluded, missing, angleMissing, eventPoints, messages },
  };
}

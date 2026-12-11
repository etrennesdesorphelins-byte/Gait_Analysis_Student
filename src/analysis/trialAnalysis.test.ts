import { describe, expect, it } from 'vitest';
import { initialState, reducer, type AppState } from '../app/state';
import type { EventKey, FrameRef } from '../domain/types';
import { LANDMARK_KEYS } from '../pose/landmarks';
import type { RawPose } from '../pose/poseEstimator';
import type { PoseRun } from '../pose/runPose';
import { analyzeTrial, effectivePose, type TrialAnalysisInput } from './trialAnalysis';

const FPS = 60;
const ref = (index: number): FrameRef => ({ index, ptsSec: index / FPS, captureSec: index / FPS });
const EVENTS: Record<EventKey, FrameRef> = { ic1: ref(0), contraTO: ref(6), contraIC: ref(30), to: ref(36), ic2: ref(60) };

/** 右側を解析。画像座標（y 下向き）。大腿は鉛直、下腿は 30° 後傾（膝屈曲 30°）。 */
function pose(i: number, vis = 0.9): RawPose {
  const p = (x: number, y: number) => ({ xPx: x, yPx: y, visibility: vis });
  const s = Math.sin(Math.PI / 6) * 300;
  const c = Math.cos(Math.PI / 6) * 300;
  // 踵の位置：E1 で右踵 400、E3 で左踵 1000、E5 で右踵 1600
  const rightHeelX = i < 30 ? 400 : 1600;
  const leftHeelX = 1000;
  const base = Object.fromEntries(LANDMARK_KEYS.map((k) => [k, p(500, 500)])) as RawPose;
  return {
    ...base,
    rightShoulder: p(500, 300),
    rightHip: p(500, 600),
    rightKnee: p(500, 900),
    rightAnkle: p(500 - s, 900 + c),
    rightHeel: p(rightHeelX, 1180),
    rightToe: p(rightHeelX + 200, 1180),
    leftHeel: p(leftHeelX, 1180),
  };
}

function run(frames = Array.from({ length: 61 }, (_, i) => pose(i))): PoseRun {
  return { first: 0, last: 60, frames, settings: { model: 'lite', delegate: 'CPU', inputLongSide: 640, threshold: 0.5 }, delegateUsed: 'CPU', modelVersion: 't', elapsedMs: 0 };
}

function input(r: PoseRun, s: AppState = stateWith(r)): TrialAnalysisInput {
  return {
    side: 'right',
    direction: 1,
    events: EVENTS,
    run: r,
    edits: s.trials.comfortable.edits,
    policy: s.lowConfidencePolicy,
    frameTime: (i) => i / FPS,
    mPerPx: 0.001,
    heightM: 1.7,
  };
}

function stateWith(r: PoseRun): AppState {
  let s = initialState();
  s = reducer(s, { type: 'side', side: 'right' });
  for (const [k, f] of Object.entries(EVENTS)) s = reducer(s, { type: 'event', cond: 'comfortable', key: k as EventKey, frame: f });
  return reducer(s, { type: 'poseDone', cond: 'comfortable', run: r });
}

describe('1条件の解析', () => {
  it('膝屈曲 30°、歩幅・速度が期待値と一致', () => {
    const a = analyzeTrial(input(run()));
    expect(a.samples.knee.every((x) => Math.abs(x.v! - 30) < 1e-9)).toBe(true);
    expect(a.normalized.knee[50]).toBeCloseTo(30, 9);
    expect(a.spatiotemporal.stepLengthM.left).toBeCloseTo(0.6, 9); // 対側：1000 − 400
    expect(a.spatiotemporal.stepLengthM.right).toBeCloseTo(0.6, 9); // 基準側：1600 − 1000
    expect(a.spatiotemporal.speedMps).toBeCloseTo(1.2, 9);
    expect(a.eventPct.contraIC).toBeCloseTo(50, 9);
    expect(a.quality.manualPoints).toBe(0);
  });

  it('修正・Undo・Redo・リセットで結果が更新／復元される（受入 A06）', () => {
    const r = run();
    let s = stateWith(r);
    // フレーム 20 の右足関節を膝の真下へ → 膝屈曲 0°
    s = reducer(s, { type: 'editPoint', cond: 'comfortable', frame: 20, key: 'rightAnkle', point: { xPx: 500, yPx: 1200 } });
    expect(analyzeTrial(input(r, s)).samples.knee[20]!.v).toBeCloseTo(0, 9);
    expect(analyzeTrial(input(r, s)).quality.manualPoints).toBe(1);
    expect(effectivePose(r, s.trials.comfortable.edits, 20, 'exclude').source.rightAnkle).toBe('manual');
    // 原推定データは不変
    expect(r.frames[20]!.rightAnkle!.xPx).toBeCloseTo(350, 9);
    s = reducer(s, { type: 'editUndo', cond: 'comfortable' });
    expect(analyzeTrial(input(r, s)).samples.knee[20]!.v).toBeCloseTo(30, 9);
    s = reducer(s, { type: 'editRedo', cond: 'comfortable' });
    expect(analyzeTrial(input(r, s)).samples.knee[20]!.v).toBeCloseTo(0, 9);
    s = reducer(s, { type: 'editRevertPoint', cond: 'comfortable', frame: 20, key: 'rightAnkle' });
    expect(analyzeTrial(input(r, s)).samples.knee[20]!.v).toBeCloseTo(30, 9);
    // 全体リセットも Undo で戻せる
    s = reducer(s, { type: 'editPoint', cond: 'comfortable', frame: 5, key: 'rightKnee', point: { xPx: 510, yPx: 900 } });
    s = reducer(s, { type: 'editPoint', cond: 'comfortable', frame: 6, key: 'rightKnee', point: { xPx: 510, yPx: 900 } });
    s = reducer(s, { type: 'editRevertAll', cond: 'comfortable' });
    expect(analyzeTrial(input(r, s)).quality.manualPoints).toBe(0);
    s = reducer(s, { type: 'editUndo', cond: 'comfortable' });
    expect(analyzeTrial(input(r, s)).quality.manualPoints).toBe(2);
  });

  it('推定し直すと手動修正は破棄される', () => {
    const r = run();
    let s = stateWith(r);
    s = reducer(s, { type: 'editPoint', cond: 'comfortable', frame: 1, key: 'rightKnee', point: null });
    s = reducer(s, { type: 'poseDone', cond: 'comfortable', run: run() });
    expect(s.trials.comfortable.edits).toEqual({});
    expect(s.trials.comfortable.undo).toEqual([]);
  });

  it('低信頼度の点：除外設定では欠測、使用設定では採用', () => {
    const frames = Array.from({ length: 61 }, (_, i) => pose(i));
    frames[10] = { ...frames[10]!, rightAnkle: { ...frames[10]!.rightAnkle!, visibility: 0.2 } };
    const r = run(frames);
    const s = stateWith(r);
    const excluded = analyzeTrial(input(r, s));
    expect(excluded.samples.knee[10]!.v).toBeNull();
    expect(excluded.samples.ankle[10]!.v).toBeNull();
    expect(excluded.samples.hip[10]!.v).not.toBeNull(); // 股は足関節を使わない
    expect(excluded.quality.lowExcluded).toBe(1);
    const used = analyzeTrial(input(r, reducer(s, { type: 'lowConfidencePolicy', policy: 'use' })));
    expect(used.samples.knee[10]!.v).toBeCloseTo(30, 9);
  });

  it('足趾の欠測は足関節角度のみ欠測にする。接地時の踵が欠測なら距離を出さない', () => {
    const frames = Array.from({ length: 61 }, (_, i) => pose(i));
    frames[15] = { ...frames[15]!, rightToe: null };
    frames[30] = { ...frames[30]!, leftHeel: null };
    const a = analyzeTrial(input(run(frames)));
    expect(a.samples.ankle[15]!.v).toBeNull();
    expect(a.samples.knee[15]!.v).toBeCloseTo(30, 9);
    expect(a.spatiotemporal.speedMps).toBeNull();
    expect(a.spatiotemporal.cadenceStepsPerMin).toBeCloseTo(120, 9);
    expect(a.quality.messages.some((m) => m.includes('踵が欠測'))).toBe(true);
  });

  it('推定区間とイベントが一致しない場合は計算しない', () => {
    const r = { ...run(), last: 59, frames: run().frames.slice(0, 60) };
    expect(() => analyzeTrial(input(r))).toThrow(/推定し直/);
  });
});

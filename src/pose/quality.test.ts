import { describe, expect, it } from 'vitest';
import { initialState, poseIsCurrent, reducer } from '../app/state';
import type { FrameRef } from '../domain/types';
import { LANDMARK_KEYS } from './landmarks';
import type { RawPose } from './poseEstimator';
import { eventPointKey, pointStatus, poseQuality } from './quality';
import type { PoseRun } from './runPose';

const full = (vis: number): RawPose =>
  Object.fromEntries(LANDMARK_KEYS.map((k) => [k, { xPx: 1, yPx: 2, visibility: vis }])) as RawPose;

describe('pointStatus', () => {
  it('閾値未満は低信頼度、null は欠損、信頼度なしは良好', () => {
    expect(pointStatus(null, 0.5)).toBe('missing');
    expect(pointStatus({ xPx: 0, yPx: 0, visibility: 0.49 }, 0.5)).toBe('low');
    expect(pointStatus({ xPx: 0, yPx: 0, visibility: 0.5 }, 0.5)).toBe('ok');
    expect(pointStatus({ xPx: 0, yPx: 0, presence: 0.2 }, 0.5)).toBe('low');
    expect(pointStatus({ xPx: 0, yPx: 0 }, 0.5)).toBe('ok');
  });
});

describe('poseQuality', () => {
  it('接地は踵・離地は足趾、E2・E3 は対側', () => {
    expect(eventPointKey('ic1', 'right')).toBe('rightHeel');
    expect(eventPointKey('contraTO', 'right')).toBe('leftToe');
    expect(eventPointKey('contraIC', 'right')).toBe('leftHeel');
    expect(eventPointKey('to', 'left')).toBe('leftToe');
    expect(eventPointKey('ic2', 'left')).toBe('leftHeel');
  });

  it('点ごとの低信頼度・欠損とイベント時の状態を数える', () => {
    const lowHeel = full(0.9);
    lowHeel.rightHeel = { xPx: 0, yPx: 0, visibility: 0.1 };
    const missingToe = full(0.9);
    missingToe.leftToe = null;
    // 提示フレーム 10〜13
    const frames = [lowHeel, null, missingToe, full(0.9)];
    const q = poseQuality(frames, 10, 0.5, 'right', { ic1: { index: 10 }, contraTO: { index: 12 }, ic2: { index: 13 }, to: { index: 20 } });
    expect(q.total).toBe(4);
    expect(q.noPerson).toBe(1);
    const get = (k: string) => q.perLandmark.find((l) => l.key === k)!;
    expect(get('rightHeel')).toEqual({ key: 'rightHeel', low: 1, missing: 1 });
    expect(get('leftToe')).toEqual({ key: 'leftToe', low: 0, missing: 2 });
    expect(get('rightKnee')).toEqual({ key: 'rightKnee', low: 0, missing: 1 });
    const ev = Object.fromEntries(q.eventPoints.map((e) => [e.event, e.status]));
    expect(ev).toEqual({ ic1: 'low', contraTO: 'missing', to: 'outside', ic2: 'ok' });
  });
});

describe('推定結果の無効化', () => {
  const f = (index: number): FrameRef => ({ index, ptsSec: index / 60, captureSec: index / 60 });
  const run = (first: number, last: number): PoseRun => ({
    first,
    last,
    frames: Array.from({ length: last - first + 1 }, () => null),
    settings: { model: 'lite', delegate: 'CPU', inputLongSide: 640, threshold: 0.5 },
    delegateUsed: 'CPU',
    modelVersion: 'test',
    elapsedMs: 0,
  });

  it('E1・E5 が推定区間と一致するときのみ有効。中間イベントの変更では無効にならない', () => {
    let s = initialState();
    s = reducer(s, { type: 'side', side: 'right' });
    s = reducer(s, { type: 'event', cond: 'comfortable', key: 'ic1', frame: f(10) });
    s = reducer(s, { type: 'event', cond: 'comfortable', key: 'ic2', frame: f(50) });
    s = reducer(s, { type: 'poseDone', cond: 'comfortable', run: run(10, 50) });
    expect(poseIsCurrent(s.trials.comfortable)).toBe(true);
    s = reducer(s, { type: 'event', cond: 'comfortable', key: 'to', frame: f(40) });
    expect(poseIsCurrent(s.trials.comfortable)).toBe(true);
    s = reducer(s, { type: 'event', cond: 'comfortable', key: 'ic2', frame: f(52) });
    expect(poseIsCurrent(s.trials.comfortable)).toBe(false);
  });

  it('解析側の変更で推定結果を破棄する', () => {
    let s = initialState();
    s = reducer(s, { type: 'side', side: 'right' });
    s = reducer(s, { type: 'poseDone', cond: 'slow', run: run(0, 5) });
    s = reducer(s, { type: 'side', side: 'left' });
    expect(s.trials.slow.pose).toBeNull();
  });
});

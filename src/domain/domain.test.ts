import { describe, expect, it } from 'vitest';
import { computeCalibration, scaleCalibration } from './calibration';
import { beta, jointsFromPose, sagittalAngles, wrap } from './angles';
import { compareValues, computeSpatiotemporal, isoSpeedCadence, validateEventOrder } from './spatiotemporal';
import type { Joints } from './angles';
import type { Vec2 } from './types';

const near = (a: number | null, b: number, eps = 1e-9) => {
  expect(a).not.toBeNull();
  expect(Math.abs((a as number) - b)).toBeLessThan(eps);
};

describe('身長補正（§5、受入 A03）', () => {
  it('1.70 m / 850 px → 0.002 m/px', () => {
    const c = computeCalibration(1.7, [500, 100], [500, 950]);
    expect(c.errors).toEqual([]);
    near(c.mPerPx, 0.002);
  });
  it('1.70 m / 325 px → 0.65 m 相当の係数（k=0.0052…、325px の長さが 1.70 m となる値は 0.00523…）', () => {
    const c = computeCalibration(1.7, [500, 100], [500, 425]);
    near(c.mPerPx, 1.7 / 325);
    near((c.mPerPx as number) * 325, 1.7);
  });
  it('ゼロ距離・頭頂が床より下は拒否', () => {
    expect(computeCalibration(1.7, [0, 100], [0, 100]).errors.length).toBeGreaterThan(0);
    expect(computeCalibration(1.7, [0, 900], [0, 100]).errors.length).toBeGreaterThan(0);
  });
  it('共通画角の 2 倍解像度では係数が 1/2', () => {
    near(scaleCalibration(0.002, { width: 1920, height: 1080 }, { width: 3840, height: 2160 }), 0.001);
  });
  it('縦横比が違う（トリミング等）の換算は null（個別補正へ）', () => {
    expect(scaleCalibration(0.002, { width: 1920, height: 1080 }, { width: 1280, height: 1080 })).toBeNull();
  });
});

const TIMES = { ic1: 0, contraTO: 0.1, contraIC: 0.5, to: 0.6, ic2: 1.0 };
const base = {
  side: 'right' as const,
  times: TIMES,
  heelX: { A1: 100, B3: 425, A5: 750 },
  mPerPx: 0.002,
  heightM: 1.7,
};

describe('時間距離因子（§6、受入 A04）', () => {
  it('技術提案の期待値（歩幅 0.65 m、速度 1.30 m/s など）と一致', () => {
    const r = computeSpatiotemporal(base);
    near(r.cycleTimeSec, 1.0);
    near(r.stepLengthM.right, 0.65);
    near(r.stepLengthM.left, 0.65);
    near(r.strideLengthM, 1.3);
    near(r.meanStepLengthM, 0.65);
    near(r.speedMps, 1.3);
    near(r.cadenceStepsPerMin, 120);
    near(r.walkRatio, 0.0054166667, 1e-9);
    near(r.stepAsymmetryRatio, 1);
    near(r.stepLengthHeightPct.mean, 38.2352941176, 1e-6);
    near(r.pct.stance, 60);
    near(r.pct.swing, 40);
    near(r.pct.doubleSupportTotal, 20);
    near(r.pct.singleSupportReference, 40);
    expect(r.warnings).toEqual([]);
  });

  it('v = L·C/60 の一致（§6）', () => {
    const r = computeSpatiotemporal(base);
    near(r.speedMps, (r.meanStepLengthM! * r.cadenceStepsPerMin!) / 60, 1e-12);
  });

  it('非対称例 L_A=0.60、L_B=0.40 → 平均 0.50、SR 1.5', () => {
    // k=0.002：L_B = k·(B3−A1)=0.40 → 200px、L_A = k·(A5−B3)=0.60 → 300px
    const r = computeSpatiotemporal({ ...base, heelX: { A1: 100, B3: 300, A5: 600 } });
    near(r.stepLengthM.left, 0.4);
    near(r.stepLengthM.right, 0.6);
    near(r.meanStepLengthM, 0.5);
    near(r.stepAsymmetryRatio, 1.5);
  });

  it('左基準にすると左右名が入れ替わる（値は同じ）', () => {
    const r = computeSpatiotemporal({ ...base, side: 'left', heelX: { A1: 100, B3: 300, A5: 600 } });
    near(r.stepLengthM.left, 0.6);
    near(r.stepLengthM.right, 0.4);
    near(r.pct.stance, 60);
  });

  it('距離補正が無い場合は距離・速度を出さず、時間は出す', () => {
    const r = computeSpatiotemporal({ ...base, mPerPx: null });
    expect(r.speedMps).toBeNull();
    expect(r.stepLengthM.right).toBeNull();
    near(r.cadenceStepsPerMin, 120);
    expect(r.warnings.some((w) => w.includes('距離補正'))).toBe(true);
  });

  it('イベント順序エラーでは時間系を出さない（誤った数値を出さない）', () => {
    const r = computeSpatiotemporal({ ...base, times: { ...TIMES, contraIC: 0.7, to: 0.6 } });
    expect(r.cycleTimeSec).toBeNull();
    expect(r.warnings.some((w) => w.includes('順序エラー'))).toBe(true);
  });

  it('分母ゼロは null', () => {
    const r = computeSpatiotemporal({ ...base, heelX: { A1: 100, B3: 100, A5: 750 } });
    expect(r.stepAsymmetryRatio).toBeNull();
    expect(r.warnings.some((w) => w.includes('0以下'))).toBe(true);
  });

  it('未設定イベントを検出', () => {
    const v = validateEventOrder({ ic1: 0, contraTO: null, contraIC: 0.5, to: 0.6, ic2: 1 }, 'right');
    expect(v.complete).toBe(false);
    expect(v.errors[0]).toContain('左足部離地');
  });

  it('比較：差と相対変化率（低速 0.50 m、C=78 の例）', () => {
    const slowStep = 0.5;
    const cmp = compareValues(0.65, slowStep);
    near(cmp.delta, -0.15, 1e-12);
    near(cmp.changePct, -23.0769230769, 1e-6);
    near(compareValues(120, 78).changePct, -35);
    near(isoSpeedCadence(0.65, 0.5), 78);
  });

});

// 角度（§7）：大腿 30°・体幹 0° → 股 30°、膝 60°、足部水平・下腿上向き 80° → 背屈 10°
function legAt(opts: { thighDeg: number; shankDeg: number; trunkDeg?: number; footDeg?: number }): Joints {
  const H: Vec2 = { X: 0, Y: 0 };
  const rad = (d: number) => (d * Math.PI) / 180;
  const trunk = opts.trunkDeg ?? 0;
  const S: Vec2 = { X: -Math.sin(rad(trunk)), Y: Math.cos(rad(trunk)) };
  // 大腿・下腿は下向き。beta(v)=atan2(X,−Y) なので X=sin(β), Y=−cos(β) とする
  const K: Vec2 = { X: Math.sin(rad(opts.thighDeg)), Y: -Math.cos(rad(opts.thighDeg)) };
  const A: Vec2 = { X: K.X + Math.sin(rad(opts.shankDeg)), Y: K.Y - Math.cos(rad(opts.shankDeg)) };
  const f = opts.footDeg ?? 0;
  const heel: Vec2 = { X: A.X, Y: A.Y - 0.1 };
  const toe: Vec2 = { X: heel.X + Math.cos(rad(f)), Y: heel.Y + Math.sin(rad(f)) };
  return { S, H, K, A, heel, toe };
}

describe('矢状面角度（§7）', () => {
  it('直立で股・膝・足 0°', () => {
    const a = sagittalAngles(legAt({ thighDeg: 0, shankDeg: 0 }));
    near(a.hip, 0);
    near(a.knee, 0);
    near(a.ankle, 0);
  });
  it('大腿 β=30、体幹 0 → 股 30°、膝 60°（下腿 β=−30）', () => {
    // 下腿は大腿から見て −30 方向 → 膝屈曲 60
    const a = sagittalAngles(legAt({ thighDeg: 30, shankDeg: -30 }));
    near(a.hip, 30, 1e-9);
    near(a.knee, 60, 1e-9);
  });
  it('足部水平、下腿上向きの方向角 80° → 背屈 10°', () => {
    const j = legAt({ thighDeg: 0, shankDeg: 0 });
    // 下腿の上向きベクトル u = K − A の方向角が 80° になるよう A を置く
    const r = (80 * Math.PI) / 180;
    const A = { X: j.K.X - Math.cos(r) * 0.5, Y: j.K.Y - Math.sin(r) * 0.5 };
    const heel = { X: A.X - 0.1, Y: A.Y - 0.1 };
    const toe = { X: heel.X + 1, Y: heel.Y }; // 足部は水平・前向き（方向角 0）
    const a = sagittalAngles({ ...j, A, heel, toe });
    near(a.ankle, 10, 1e-9);
  });
  it('左右反転（画像を反転し d=−1）で同じ角度', () => {
    const W = 1000;
    const p = (x: number, y: number) => ({ xPx: x, yPx: y });
    // 右向き歩行（d=+1）の骨格点
    const rightPose = {
      rightShoulder: p(400, 100), rightHip: p(420, 400), rightKnee: p(450, 600), rightAnkle: p(470, 800),
      rightHeel: p(460, 830), rightToe: p(500, 830),
    };
    const jR = jointsFromPose(rightPose as never, 'right', 1);
    // 同じ姿勢を左右反転した画像（x' = W − x）、進行方向 d=−1
    const mirror = (q: { xPx: number; yPx: number }) => ({ xPx: W - q.xPx, yPx: q.yPx });
    const mirroredPose = Object.fromEntries(Object.entries(rightPose).map(([k, v]) => [k, mirror(v as never)]));
    const jM = jointsFromPose(mirroredPose as never, 'right', -1);
    const aR = sagittalAngles(jR!);
    const aM = sagittalAngles(jM!);
    near(aM.hip, aR.hip);
    near(aM.knee, aR.knee);
    near(aM.ankle, aR.ankle);
  });
  it('wrap と beta の基本', () => {
    expect(wrap(190)).toBeCloseTo(-170, 9);
    expect(wrap(-180)).toBe(-180);
    expect(beta({ X: 0, Y: -1 })).toBeCloseTo(0, 9);
  });
});

import { describe, expect, it } from 'vitest';
import { extremum, nearestIndex, normalize101, percentAtTime, timeAtPercent, unwrapAngles, type Sample } from './normalize';
import { summarizeKinematics } from './kinematics';

const frames = (n: number, fps: number, f: (t: number) => number | null): Sample[] =>
  Array.from({ length: n }, (_, i) => ({ t: i / fps, v: f(i / fps) }));

describe('101点正規化（§8）', () => {
  it('端点は E1・E5 の実フレーム値、中央は補間値', () => {
    const s = frames(61, 60, (t) => 10 * t); // 0〜1 s、線形
    const n = normalize101(s, 0, 1, false);
    expect(n).toHaveLength(101);
    expect(n[0]).toBe(0);
    expect(n[100]).toBeCloseTo(10, 12);
    expect(n[50]).toBeCloseTo(5, 12);
    expect(n[33]).toBeCloseTo(3.3, 12); // 0.33 s は実フレーム間 → 線形補間
  });

  it('欠測を跨ぐ区間は null（線を切る）', () => {
    const s = frames(11, 10, (t) => (t > 0.25 && t < 0.45 ? null : t)); // 0.3, 0.4 が欠測
    const n = normalize101(s, 0, 1, false);
    expect(n[20]).toBeCloseTo(0.2, 12);
    expect(n[25]).toBeNull(); // 0.2–0.3 間（0.3 が欠測）
    expect(n[30]).toBeNull();
    expect(n[45]).toBeNull(); // 0.4–0.5 間（0.4 が欠測）
    expect(n[50]).toBeCloseTo(0.5, 12);
  });

  it('±180° を跨ぐ角度は連続化して補間する', () => {
    const s: Sample[] = [
      { t: 0, v: 170 },
      { t: 1, v: -170 },
    ];
    expect(unwrapAngles(s)[1]!.v).toBe(190);
    const n = normalize101(s, 0, 1, true);
    expect(n[50]).toBeCloseTo(-180, 9); // 180 → wrap で −180
    expect(n[25]).toBeCloseTo(175, 9);
  });

  it('時刻と周期%の変換', () => {
    expect(timeAtPercent(2, 3, 40)).toBeCloseTo(2.4, 12);
    expect(percentAtTime(2, 3, 2.4)).toBeCloseTo(40, 12);
    expect(percentAtTime(2, 2, 2)).toBeNull();
  });

  it('最寄り実フレーム（同距離は早い方）', () => {
    const times = [0, 0.1, 0.2, 0.3];
    expect(nearestIndex(times, 0.14)).toBe(1);
    expect(nearestIndex(times, 0.15)).toBe(1); // 0.1 と 0.2 の中点 → 早い方
    expect(nearestIndex(times, 0.16)).toBe(2);
  });
});

describe('代表値（§7）', () => {
  const times = { ic1: 0, contraTO: 0.1, contraIC: 0.5, to: 0.6, ic2: 1.0 };
  const knee = frames(11, 10, (t) => (t <= 0.1 ? 150 * t : t >= 0.6 ? 60 - Math.abs(t - 0.75) * 100 : 5));
  const hip = frames(11, 10, (t) => 30 - 50 * t);
  it('荷重応答期・遊脚期の最大膝屈曲と出現時期', () => {
    const k = summarizeKinematics({ hip, knee, ankle: hip }, times);
    expect(k.knee.loadingResponseMax.value).toBeCloseTo(15, 9);
    expect(k.knee.loadingResponseMax.pct).toBeCloseTo(10, 9);
    expect(k.knee.swingMax.value).toBeCloseTo(55, 9); // 実フレーム 0.7 / 0.8 → 55（補間しない）
    expect(k.knee.atToeOff.value).toBeCloseTo(45, 9);
    expect(k.knee.atInitialContact.value).toBe(0);
  });
  it('立脚後半の股最小値は（E2とE4の中点〜E4）の窓', () => {
    const k = summarizeKinematics({ hip, knee, ankle: hip }, times);
    expect(k.hip.lateStanceMin.value).toBeCloseTo(0, 9); // t=0.6 → 30−30
    expect(k.hip.lateStanceMin.window).toContain('立脚終期とは断定しない');
  });
  it('窓内に有効値がない場合は null', () => {
    expect(extremum([{ t: 0, v: null }], 0, 1, 'max')).toBeNull();
  });
});

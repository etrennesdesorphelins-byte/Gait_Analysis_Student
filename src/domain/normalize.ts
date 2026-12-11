// 周期正規化と最寄り実フレーム（技術提案 §8）。
// t(p) = t1 + (t5 − t1)·p/100、p = 0…100。角度は有効な隣接実フレーム間でのみ線形補間（欠測を跨がない）。
import { wrap } from './angles';

export interface Sample {
  /** 撮影時刻（秒） */
  t: number;
  /** 値（欠測は null） */
  v: number | null;
}

export function timeAtPercent(t1: number, t5: number, p: number): number {
  return t1 + ((t5 - t1) * p) / 100;
}

export function percentAtTime(t1: number, t5: number, t: number): number | null {
  return t5 > t1 ? (100 * (t - t1)) / (t5 - t1) : null;
}

/**
 * 隣接する有効サンプル間で ±180° の跳びを連続化する（欠測で連続化を打ち切る）。
 * 返す値は連続化後（[-180,180) を超えうる）。
 */
export function unwrapAngles(samples: Sample[]): Sample[] {
  const out: Sample[] = [];
  let prev: number | null = null;
  for (const s of samples) {
    if (s.v === null) {
      out.push(s);
      prev = null;
      continue;
    }
    let v = s.v;
    if (prev !== null) {
      while (v - prev > 180) v -= 360;
      while (v - prev < -180) v += 360;
    }
    out.push({ t: s.t, v });
    prev = v;
  }
  return out;
}

/**
 * 101 点（0…100%）へ正規化。samples は時刻昇順。範囲外・欠測を含む区間は null（線を切る）。
 * @param angular 角度なら連続化して補間し、結果を [-180,180) に戻す
 */
export function normalize101(samples: Sample[], t1: number, t5: number, angular = true): (number | null)[] {
  const s = angular ? unwrapAngles(samples) : samples;
  const out: (number | null)[] = [];
  let i = 0;
  const eps = 1e-9;
  for (let p = 0; p <= 100; p++) {
    const tp = timeAtPercent(t1, t5, p);
    while (i + 1 < s.length && s[i + 1]!.t <= tp + eps) i++;
    const a = s[i];
    if (!a || a.t > tp + eps) {
      out.push(null);
      continue;
    }
    if (Math.abs(a.t - tp) <= eps) {
      out.push(a.v === null ? null : angular ? wrap(a.v) : a.v);
      continue;
    }
    const b = s[i + 1];
    if (!b || a.v === null || b.v === null) {
      out.push(null);
      continue;
    }
    const v = a.v + ((b.v - a.v) * (tp - a.t)) / (b.t - a.t);
    out.push(angular ? wrap(v) : v);
  }
  return out;
}

/** t に最も近い実フレームの添字（同距離なら早い方）。times は昇順。 */
export function nearestIndex(times: number[], t: number): number {
  let best = -1;
  let bestD = Number.POSITIVE_INFINITY;
  for (let i = 0; i < times.length; i++) {
    const d = Math.abs(times[i]! - t);
    if (d < bestD - 1e-12) {
      best = i;
      bestD = d;
    }
  }
  return best;
}

export interface Extremum {
  value: number;
  t: number;
}

/** 区間 [from, to] の実フレーム（補間しない）から最大・最小を取る。同値は早い方。 */
export function extremum(samples: Sample[], from: number, to: number, kind: 'max' | 'min'): Extremum | null {
  let best: Extremum | null = null;
  for (const s of samples) {
    if (s.v === null || s.t < from - 1e-9 || s.t > to + 1e-9) continue;
    if (!best || (kind === 'max' ? s.v > best.value : s.v < best.value)) best = { value: s.v, t: s.t };
  }
  return best;
}

/** 時刻 t の実フレームの値（ちょうど一致する場合のみ）。イベント時角度に使う。 */
export function valueAt(samples: Sample[], t: number): number | null {
  const s = samples.find((x) => Math.abs(x.t - t) <= 1e-9);
  return s ? s.v : null;
}

// 運動学の代表値（要件 §8.2、技術提案 §7）。ピークは元解析フレーム（実フレーム）から抽出し、出現時期を併記する。
import { extremum, percentAtTime, valueAt, type Sample } from './normalize';
import type { EventTimes } from './spatiotemporal';

export interface PeakValue {
  value: number | null;
  /** 撮影時刻（秒） */
  t: number | null;
  /** 周期 % */
  pct: number | null;
  /** 対象窓の説明（PDF・画面に明記する） */
  window: string;
}

export interface JointSummary {
  max: PeakValue;
  min: PeakValue;
  atInitialContact: PeakValue;
  atToeOff: PeakValue;
}

export interface KinematicSummary {
  hip: JointSummary & { lateStanceMin: PeakValue };
  knee: JointSummary & { loadingResponseMax: PeakValue; swingMax: PeakValue };
  ankle: JointSummary;
}

function peak(samples: Sample[], from: number, to: number, kind: 'max' | 'min', t1: number, t5: number, window: string): PeakValue {
  const e = extremum(samples, from, to, kind);
  return { value: e?.value ?? null, t: e?.t ?? null, pct: e ? percentAtTime(t1, t5, e.t) : null, window };
}

function at(samples: Sample[], t: number, t1: number, t5: number, window: string): PeakValue {
  return { value: valueAt(samples, t), t, pct: percentAtTime(t1, t5, t), window };
}

function joint(samples: Sample[], t: Required<Record<keyof EventTimes, number>>): JointSummary {
  const { ic1: t1, to: t4, ic2: t5 } = t;
  return {
    max: peak(samples, t1, t5, 'max', t1, t5, '1周期（E1〜E5）'),
    min: peak(samples, t1, t5, 'min', t1, t5, '1周期（E1〜E5）'),
    atInitialContact: at(samples, t1, t1, t5, '初期接地（E1）'),
    atToeOff: at(samples, t4, t1, t5, '足部離地（E4）'),
  };
}

/**
 * @param angles 基準側の関節角度の実フレーム列（時刻昇順）
 * @param times 5イベントの撮影時刻（すべて設定済み・順序検証済みであること）
 */
export function summarizeKinematics(
  angles: { hip: Sample[]; knee: Sample[]; ankle: Sample[] },
  times: Required<Record<keyof EventTimes, number>>,
): KinematicSummary {
  const { ic1: t1, contraTO: t2, to: t4, ic2: t5 } = times;
  const lateFrom = (t2 + t4) / 2;
  return {
    hip: {
      ...joint(angles.hip, times),
      // 立脚終期とは断定しない（詳細イベント未設定時の対象窓を明記）
      lateStanceMin: peak(angles.hip, lateFrom, t4, 'min', t1, t5, '立脚後半（E2とE4の時間中点〜E4）の最小値。立脚終期とは断定しない'),
    },
    knee: {
      ...joint(angles.knee, times),
      loadingResponseMax: peak(angles.knee, t1, t2, 'max', t1, t5, '荷重応答期（E1〜E2）の最大屈曲'),
      swingMax: peak(angles.knee, t4, t5, 'max', t1, t5, '遊脚期（E4〜E5）の最大屈曲'),
    },
    ankle: joint(angles.ankle, times),
  };
}

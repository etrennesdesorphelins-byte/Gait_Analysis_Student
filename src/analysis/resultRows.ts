// 結果画面と PDF で共通に使う表の行・グラフ軸・周期%の実フレーム対応（同じ値を同じ規則で出す）。
import type { PeakValue } from '../domain/kinematics';
import { nearestIndex, percentAtTime, timeAtPercent } from '../domain/normalize';
import { compareValues, percentagePointDiff, type Spatiotemporal } from '../domain/spatiotemporal';
import type { Side } from '../domain/types';
import type { Joint, TrialAnalysis } from './trialAnalysis';

export interface CompareRow {
  label: string;
  unit: string;
  digits: number;
  comfortable: number | null;
  slow: number | null;
  delta: number | null;
  /** 相対変化率（%）。割合の行は百分点差を delta に入れ、ここは null */
  changePct: number | null;
  /** 割合（%）の行：差は %pt で表示 */
  isPercent: boolean;
  /** 身長補正による推定値 */
  estimated: boolean;
  group: string;
}

type Pick = (s: Spatiotemporal) => number | null;

export function spatiotemporalRows(a: Spatiotemporal | null, b: Spatiotemporal | null, side: Side): CompareRow[] {
  const ref = side === 'right' ? '右' : '左';
  const con = side === 'right' ? '左' : '右';
  const row = (group: string, label: string, unit: string, digits: number, pick: Pick, opts: { percent?: boolean; estimated?: boolean } = {}): CompareRow => {
    const ca = a ? pick(a) : null;
    const cb = b ? pick(b) : null;
    const cmp = compareValues(ca, cb);
    return {
      group,
      label,
      unit,
      digits,
      comfortable: ca,
      slow: cb,
      delta: opts.percent ? percentagePointDiff(ca, cb) : cmp.delta,
      changePct: opts.percent ? null : cmp.changePct,
      isPercent: !!opts.percent,
      estimated: !!opts.estimated,
    };
  };
  const est = { estimated: true };
  return [
    row('距離・速度（推定値）', '歩行速度', 'm/s', 2, (s) => s.speedMps, est),
    row('距離・速度（推定値）', '平均歩幅', 'm', 3, (s) => s.meanStepLengthM, est),
    row('距離・速度（推定値）', `${ref}歩幅（基準側）`, 'm', 3, (s) => (side === 'right' ? s.stepLengthM.right : s.stepLengthM.left), est),
    row('距離・速度（推定値）', `${con}歩幅（対側）`, 'm', 3, (s) => (side === 'right' ? s.stepLengthM.left : s.stepLengthM.right), est),
    row('距離・速度（推定値）', '重複歩距離', 'm', 3, (s) => s.strideLengthM, est),
    row('距離・速度（推定値）', '歩幅身長比（平均）', '%', 1, (s) => s.stepLengthHeightPct.mean, est),
    row('距離・速度（推定値）', '歩幅非対称性比（大/小）', '', 3, (s) => s.stepAsymmetryRatio, est),
    row('距離・速度（推定値）', '歩行比（Walk Ratio）', 'm/(歩/分)', 4, (s) => s.walkRatio, est),
    row('時間', '歩行率（ケイデンス）', '歩/分', 1, (s) => s.cadenceStepsPerMin),
    row('時間', '歩行周期', 's', 3, (s) => s.cycleTimeSec),
    row('時間', `${ref}ステップ時間`, 's', 3, (s) => (side === 'right' ? s.stepTimeSec.right : s.stepTimeSec.left)),
    row('時間', `${con}ステップ時間`, 's', 3, (s) => (side === 'right' ? s.stepTimeSec.left : s.stepTimeSec.right)),
    row('時間', `${ref}立脚時間`, 's', 3, (s) => s.stanceSec),
    row('時間', `${ref}遊脚時間`, 's', 3, (s) => s.swingSec),
    row('時間', `${ref}単脚支持時間`, 's', 3, (s) => s.singleSupportSec.reference),
    row('時間', '第1両脚支持時間', 's', 3, (s) => s.doubleSupportSec.first),
    row('時間', '第2両脚支持時間', 's', 3, (s) => s.doubleSupportSec.second),
    row('時間', '合計両脚支持時間', 's', 3, (s) => s.doubleSupportSec.total),
    row('周期に対する割合', `${ref}立脚期`, '%', 1, (s) => s.pct.stance, { percent: true }),
    row('周期に対する割合', `${ref}遊脚期`, '%', 1, (s) => s.pct.swing, { percent: true }),
    row('周期に対する割合', `${ref}単脚支持`, '%', 1, (s) => s.pct.singleSupportReference, { percent: true }),
    row('周期に対する割合', '第1両脚支持', '%', 1, (s) => s.pct.doubleSupportFirst, { percent: true }),
    row('周期に対する割合', '第2両脚支持', '%', 1, (s) => s.pct.doubleSupportSecond, { percent: true }),
    row('周期に対する割合', '合計両脚支持', '%', 1, (s) => s.pct.doubleSupportTotal, { percent: true }),
  ];
}

/** 丸めた結果が 0 のときは符号を付けない（-0.0 を出さない） */
function fixed(v: number, digits: number): string {
  const s = v.toFixed(digits);
  return Number(s) === 0 ? (0).toFixed(digits) : s;
}

export function fmt(v: number | null | undefined, digits: number): string {
  return v === null || v === undefined || !Number.isFinite(v) ? '—' : fixed(v, digits);
}

export function fmtSigned(v: number | null | undefined, digits: number): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const s = fixed(v, digits);
  return Number(s) > 0 ? `+${s}` : s;
}

export interface KinematicRow {
  joint: Joint;
  label: string;
  comfortable: PeakValue | null;
  slow: PeakValue | null;
  /** 角度差（度）＝ 低速度 − 快適速度。ゼロ近傍の変化率は出さない */
  delta: number | null;
}

export function kinematicRows(a: TrialAnalysis | null, b: TrialAnalysis | null): KinematicRow[] {
  const rows: KinematicRow[] = [];
  const add = (joint: Joint, label: string, pick: (t: TrialAnalysis) => PeakValue) => {
    const ca = a ? pick(a) : null;
    const cb = b ? pick(b) : null;
    rows.push({ joint, label, comfortable: ca, slow: cb, delta: compareValues(ca?.value ?? null, cb?.value ?? null).delta });
  };
  add('hip', '最大（屈曲）', (t) => t.kinematics.hip.max);
  add('hip', '最小（伸展）', (t) => t.kinematics.hip.min);
  add('hip', '立脚後半の最小', (t) => t.kinematics.hip.lateStanceMin);
  add('hip', '初期接地時', (t) => t.kinematics.hip.atInitialContact);
  add('hip', '足部離地時', (t) => t.kinematics.hip.atToeOff);
  add('knee', '荷重応答期の最大屈曲', (t) => t.kinematics.knee.loadingResponseMax);
  add('knee', '遊脚期の最大屈曲', (t) => t.kinematics.knee.swingMax);
  add('knee', '最小', (t) => t.kinematics.knee.min);
  add('knee', '初期接地時', (t) => t.kinematics.knee.atInitialContact);
  add('knee', '足部離地時', (t) => t.kinematics.knee.atToeOff);
  add('ankle', '最大（背屈）', (t) => t.kinematics.ankle.max);
  add('ankle', '最小（底屈）', (t) => t.kinematics.ankle.min);
  add('ankle', '初期接地時', (t) => t.kinematics.ankle.atInitialContact);
  add('ankle', '足部離地時', (t) => t.kinematics.ankle.atToeOff);
  return rows;
}

export function fmtPeak(p: PeakValue | null): string {
  if (!p || p.value === null) return '—';
  return p.pct === null ? `${fmt(p.value, 1)}°` : `${fmt(p.value, 1)}°（${fmt(p.pct, 0)}%）`;
}

/** グラフの縦軸：データ範囲を 10° 単位で囲み、最低 40° 幅を確保 */
export function angleAxis(series: ((number | null)[] | null | undefined)[]): { min: number; max: number; ticks: number[] } {
  const vals = series.flatMap((s) => (s ?? []).filter((v): v is number => v !== null && Number.isFinite(v)));
  let lo = vals.length ? Math.min(...vals) : -10;
  let hi = vals.length ? Math.max(...vals) : 30;
  lo = Math.floor((lo - 2) / 10) * 10;
  hi = Math.ceil((hi + 2) / 10) * 10;
  while (hi - lo < 40) {
    lo -= 10;
    if (hi - lo < 40) hi += 10;
  }
  const step = hi - lo > 100 ? 20 : 10;
  const ticks: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) ticks.push(v);
  return { min: lo, max: hi, ticks };
}

/** null で線を切った折れ線の区間 */
export function segments(values: (number | null)[]): { p: number; v: number }[][] {
  const out: { p: number; v: number }[][] = [];
  let cur: { p: number; v: number }[] = [];
  values.forEach((v, p) => {
    if (v === null || !Number.isFinite(v)) {
      if (cur.length) out.push(cur);
      cur = [];
    } else cur.push({ p, v });
  });
  if (cur.length) out.push(cur);
  return out;
}

export interface FrameAtPercent {
  frameIndex: number;
  /** 実フレームの撮影時刻 */
  t: number;
  /** 実フレームの実際の周期 % */
  actualPct: number | null;
}

/** 周期 p% の時刻に最も近い実フレーム（同距離なら早い方）。画像と PDF の11枚で共通 */
export function frameAtPercent(a: TrialAnalysis, p: number): FrameAtPercent {
  const times = a.samples.knee.map((s) => s.t);
  const i = nearestIndex(times, timeAtPercent(a.times.ic1, a.times.ic2, p));
  const t = times[i]!;
  return { frameIndex: a.frameIndices[i]!, t, actualPct: percentAtTime(a.times.ic1, a.times.ic2, t) };
}

/** 立脚・遊脚・両脚支持の帯（周期 %） */
export function phaseBands(a: TrialAnalysis): { label: string; from: number; to: number; kind: 'ds' | 'ss' | 'swing' }[] {
  const e = a.eventPct;
  return [
    { label: '両脚支持', from: 0, to: e.contraTO, kind: 'ds' },
    { label: '単脚支持', from: e.contraTO, to: e.contraIC, kind: 'ss' },
    { label: '両脚支持', from: e.contraIC, to: e.to, kind: 'ds' },
    { label: '遊脚', from: e.to, to: 100, kind: 'swing' },
  ];
}

// 時間距離因子（要件 §8.1、技術提案 §6）。基準側 A、対側 B。
// E1=A初期接地, E2=B離地, E3=B初期接地, E4=A離地, E5=次のA初期接地。時刻は撮影時刻（秒）。
import { add, div, finite, mul, sub } from './num';
import { EVENT_KEYS, type EventKey, type Side } from './types';

export type EventTimes = Partial<Record<EventKey, number | null>>;

export const EVENT_LABEL_JA: Record<Side, Record<EventKey, string>> = {
  right: { ic1: '右初期接地', contraTO: '左足部離地', contraIC: '左初期接地', to: '右足部離地', ic2: '次の右初期接地' },
  left: { ic1: '左初期接地', contraTO: '右足部離地', contraIC: '右初期接地', to: '左足部離地', ic2: '次の左初期接地' },
};

/** E1<E2<E3<E4<E5 の検証。未設定は「未設定」として列挙する。 */
export function validateEventOrder(t: EventTimes, side: Side): { complete: boolean; errors: string[] } {
  const errors: string[] = [];
  const missing = EVENT_KEYS.filter((k) => t[k] === null || t[k] === undefined);
  if (missing.length) errors.push(`未設定のイベント：${missing.map((k) => EVENT_LABEL_JA[side][k]).join('、')}`);
  for (let i = 1; i < EVENT_KEYS.length; i++) {
    const a = t[EVENT_KEYS[i - 1]!];
    const b = t[EVENT_KEYS[i]!];
    if (a !== null && a !== undefined && b !== null && b !== undefined && !(a < b)) {
      errors.push(`順序エラー：${EVENT_LABEL_JA[side][EVENT_KEYS[i - 1]!]} は ${EVENT_LABEL_JA[side][EVENT_KEYS[i]!]} より前である必要があります。`);
    }
  }
  return { complete: missing.length === 0, errors };
}

export interface SpatiotemporalInput {
  side: Side;
  times: EventTimes;
  /** 踵の進行方向座標（物理 X、px）：A1=E1時の基準側踵、B3=E3時の対側踵、A5=E5時の基準側踵 */
  heelX: { A1: number | null; B3: number | null; A5: number | null };
  /** 距離係数（m/px）。未補正は null（距離系は算出不可） */
  mPerPx: number | null;
  heightM: number | null;
}

export interface Bilateral {
  right: number | null;
  left: number | null;
}

export interface Spatiotemporal {
  cycleTimeSec: number | null;
  cadenceStepsPerMin: number | null;
  stepLengthM: Bilateral;
  meanStepLengthM: number | null;
  strideLengthM: number | null;
  speedMps: number | null;
  walkRatio: number | null;
  stepLengthHeightPct: Bilateral & { mean: number | null };
  stepAsymmetryRatio: number | null;
  stepTimeSec: Bilateral;
  /** 基準側 */
  stanceSec: number | null;
  swingSec: number | null;
  /** 基準側単脚支持（t3−t2）・対側単脚支持（t5−t4） */
  singleSupportSec: { reference: number | null; contralateral: number | null };
  doubleSupportSec: { first: number | null; second: number | null; total: number | null };
  /** 周期に対する割合（%） */
  pct: {
    stance: number | null;
    swing: number | null;
    singleSupportReference: number | null;
    singleSupportContralateral: number | null;
    doubleSupportFirst: number | null;
    doubleSupportSecond: number | null;
    doubleSupportTotal: number | null;
  };
  warnings: string[];
}

function bilateral(side: Side, ref: number | null, contra: number | null): Bilateral {
  return side === 'right' ? { right: ref, left: contra } : { right: contra, left: ref };
}

export function computeSpatiotemporal(input: SpatiotemporalInput): Spatiotemporal {
  const { side, times, heelX, mPerPx, heightM } = input;
  const warnings: string[] = [];
  const t = (k: EventKey) => finite(times[k] ?? null);
  const [t1, t2, t3, t4, t5] = EVENT_KEYS.map(t) as (number | null)[];
  const order = validateEventOrder(times, side);
  const ordered = order.errors.length === 0;
  if (!ordered) warnings.push(...order.errors);

  // 順序が不正なら時間系も出さない（誤った数値を出さない：受入 A10）
  const T = ordered ? sub(t5!, t1!) : null;
  const pct = (x: number | null) => (x === null ? null : div(mul(100, x), T));

  // 距離（接地位置の差 × k）。B: 対側歩幅（A1→B3）、A: 基準側歩幅（B3→A5）
  const LB = mul(mPerPx, sub(heelX.B3, heelX.A1));
  const LA = mul(mPerPx, sub(heelX.A5, heelX.B3));
  if (mPerPx === null) warnings.push('距離補正が未設定のため、距離・速度は算出できません。');
  for (const [name, v] of [
    ['基準側', LA],
    ['対側', LB],
  ] as const) {
    if (v !== null && v <= 0) warnings.push(`${name}の歩幅が ${v.toFixed(3)} m（0以下）です。踵の位置・進行方向・イベントを確認してください。`);
  }
  const D = add(LA, LB);
  const L = div(D, 2);
  const C = ordered ? div(120, T) : null;
  const positive = LA !== null && LB !== null && LA > 0 && LB > 0;

  const stance = ordered ? sub(t4!, t1!) : null;
  const swing = ordered ? sub(t5!, t4!) : null;
  const ssRef = ordered ? sub(t3!, t2!) : null;
  const ssContra = ordered ? sub(t5!, t4!) : null;
  const ds1 = ordered ? sub(t2!, t1!) : null;
  const ds2 = ordered ? sub(t4!, t3!) : null;
  const dsTotal = add(ds1, ds2);

  return {
    cycleTimeSec: T,
    cadenceStepsPerMin: C,
    stepLengthM: bilateral(side, LA, LB),
    meanStepLengthM: L,
    strideLengthM: D,
    speedMps: div(D, T),
    walkRatio: div(L, C),
    stepLengthHeightPct: {
      ...bilateral(side, div(mul(100, LA), heightM), div(mul(100, LB), heightM)),
      mean: div(mul(100, L), heightM),
    },
    stepAsymmetryRatio: positive ? div(Math.max(LA, LB), Math.min(LA, LB)) : null,
    stepTimeSec: bilateral(side, ordered ? sub(t5!, t3!) : null, ordered ? sub(t3!, t1!) : null),
    stanceSec: stance,
    swingSec: swing,
    singleSupportSec: { reference: ssRef, contralateral: ssContra },
    doubleSupportSec: { first: ds1, second: ds2, total: dsTotal },
    pct: {
      stance: pct(stance),
      swing: pct(swing),
      singleSupportReference: pct(ssRef),
      singleSupportContralateral: pct(ssContra),
      doubleSupportFirst: pct(ds1),
      doubleSupportSecond: pct(ds2),
      doubleSupportTotal: pct(dsTotal),
    },
    warnings,
  };
}

/** 条件比較（技術提案 §6）：差 = slow − comfortable、相対変化率 = 100·(slow/comfortable − 1) */
export function compareValues(comfortable: number | null, slow: number | null): { delta: number | null; changePct: number | null } {
  const ratio = div(slow, comfortable);
  return { delta: sub(slow, comfortable), changePct: ratio === null ? null : finite(100 * (ratio - 1)) };
}

/** 割合（%）同士の差は百分点（%pt） */
export function percentagePointDiff(comfortablePct: number | null, slowPct: number | null): number | null {
  return sub(slowPct, comfortablePct);
}

/** 歩行戦略マップの等速度線：C = 60·v / L（L > 0） */
export function isoSpeedCadence(speedMps: number, stepLengthM: number): number | null {
  return stepLengthM > 0 ? finite((60 * speedMps) / stepLengthM) : null;
}

// 矢状面投影角度（要件 §8.2、技術提案 §7）。物理座標 (X, Y) で計算し、度で返す。
// 屈曲・背屈は正。相当角（骨盤座標系の解剖学的角度ではない）であることを UI・PDF に明記する。
import { toPhysical, vsub } from './coords';
import type { Direction, Vec2 } from './types';
import type { PoseRecord } from './types';

const DEG = 180 / Math.PI;

/** 角度を [-180, 180) に正規化 */
export function wrap(deg: number): number {
  return ((((deg + 180) % 360) + 360) % 360) - 180;
}

/** 下向きセグメントの前傾角：atan2(X, −Y)（度）。直立の下向きで 0。 */
export function beta(v: Vec2): number {
  return Math.atan2(v.X, -v.Y) * DEG;
}

export interface SagittalAngles {
  /** 股屈曲（体幹–大腿の相当角）。体幹前傾で値が変わる。 */
  hip: number;
  /** 膝屈曲（伸展 0、屈曲正、過伸展は負のまま保持） */
  knee: number;
  /** 足関節背屈（下腿鉛直・足部水平前向きで 0） */
  ankle: number;
  /** 下腿前傾角 SVA（膝が足関節より前で正） */
  shankAngle: number;
  /** TLA 相当角（股関節が足関節より前で正）。COP を用いた研究の TLA とは同一でない。 */
  tlaLike: number;
}

export interface Joints {
  S: Vec2; // 肩
  H: Vec2; // 股
  K: Vec2; // 膝
  A: Vec2; // 足関節
  heel: Vec2;
  toe: Vec2;
}

/** 股屈曲相当角 = wrap(beta(K−H) − beta(H−S)) */
export function hipAngle(S: Vec2, H: Vec2, K: Vec2): number {
  return wrap(beta(vsub(K, H)) - beta(vsub(H, S)));
}

/** 膝屈曲角 = wrap(beta(K−H) − beta(A−K)) */
export function kneeAngle(H: Vec2, K: Vec2, A: Vec2): number {
  return wrap(beta(vsub(K, H)) - beta(vsub(A, K)));
}

/** 足関節背屈相当角 = wrap(90 − wrap(shankUpAngle − footAngle)) */
export function ankleAngle(K: Vec2, A: Vec2, heel: Vec2, toe: Vec2): number {
  const f = vsub(toe, heel); // 足部（踵→足趾）
  const u = vsub(K, A); // 下腿（上向き）
  const footAngle = Math.atan2(f.Y, f.X) * DEG;
  const shankUpAngle = Math.atan2(u.Y, u.X) * DEG;
  return wrap(90 - wrap(shankUpAngle - footAngle));
}

export function sagittalAngles(j: Joints): SagittalAngles {
  const KA = vsub(j.K, j.A);
  const HA = vsub(j.H, j.A);
  return {
    hip: hipAngle(j.S, j.H, j.K),
    knee: kneeAngle(j.H, j.K, j.A),
    ankle: ankleAngle(j.K, j.A, j.heel, j.toe),
    shankAngle: Math.atan2(KA.X, KA.Y) * DEG,
    tlaLike: Math.atan2(HA.X, HA.Y) * DEG,
  };
}

export interface JointAngles {
  hip: number | null;
  knee: number | null;
  ankle: number | null;
}

/**
 * 関節ごとに必要な点だけで角度を計算する（足趾の欠測で股・膝まで欠測にしない）。
 * 必要点の欠測・零長ベクトルはその関節のみ null。
 */
export function jointAnglesFromPose(pose: PoseRecord, side: 'right' | 'left', d: Direction): JointAngles {
  const get = (k: string) => {
    const p = (pose as Record<string, { xPx: number; yPx: number } | null | undefined>)[`${side}${k}`];
    return p ? toPhysical(p, d) : null;
  };
  const S = get('Shoulder');
  const H = get('Hip');
  const K = get('Knee');
  const A = get('Ankle');
  const heel = get('Heel');
  const toe = get('Toe');
  const nz = (...vs: Vec2[]) => vs.every((v) => v.X !== 0 || v.Y !== 0);
  return {
    hip: S && H && K && nz(vsub(K, H), vsub(H, S)) ? hipAngle(S, H, K) : null,
    knee: H && K && A && nz(vsub(K, H), vsub(A, K)) ? kneeAngle(H, K, A) : null,
    ankle: K && A && heel && toe && nz(vsub(K, A), vsub(toe, heel)) ? ankleAngle(K, A, heel, toe) : null,
  };
}

export interface AngleQuality {
  ok: boolean;
  warnings: string[];
}

/** 基準側の関節を物理座標に変換する。必要点が欠けると null。 */
export function jointsFromPose(pose: PoseRecord, side: 'right' | 'left', d: Direction): Joints | null {
  const s = side === 'right' ? 'right' : 'left';
  const get = (k: string) => {
    const p = (pose as Record<string, { xPx: number; yPx: number } | null | undefined>)[k];
    return p ? toPhysical(p, d) : null;
  };
  const S = get(`${s}Shoulder`);
  const H = get(`${s}Hip`);
  const K = get(`${s}Knee`);
  const A = get(`${s}Ankle`);
  const heel = get(`${s}Heel`);
  const toe = get(`${s}Toe`);
  if (!S || !H || !K || !A || !heel || !toe) return null;
  return { S, H, K, A, heel, toe };
}

/** 角度の妥当性確認：零長ベクトル・極端な値は警告（欠測にはしない） */
export function checkAngles(j: Joints, a: SagittalAngles): AngleQuality {
  const warnings: string[] = [];
  const zero = (v: Vec2) => v.X === 0 && v.Y === 0;
  if (zero(vsub(j.K, j.H)) || zero(vsub(j.A, j.K)) || zero(vsub(j.H, j.S))) {
    return { ok: false, warnings: ['セグメント長が 0 です（点の重なり）。'] };
  }
  if (zero(vsub(j.toe, j.heel))) return { ok: false, warnings: ['足部ベクトルが 0 です（踵と足趾の重なり）。'] };
  if (Math.abs(a.knee) > 120 || Math.abs(a.hip) > 90) warnings.push('極端な関節角度です。ランドマークの誤認（左右取り違え等）を確認してください。');
  return { ok: true, warnings };
}

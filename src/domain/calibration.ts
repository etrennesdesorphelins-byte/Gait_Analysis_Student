// 身長による距離補正（要件 §5、技術提案 §5.2）。k = heightM / |yTop − yFloor|（m/px）。

export interface CalibrationCheck {
  heightPx: number | null;
  mPerPx: number | null;
  errors: string[];
  warnings: string[];
}

export function computeCalibration(heightM: number, top: [number, number], floor: [number, number]): CalibrationCheck {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!(heightM > 0) || !Number.isFinite(heightM)) errors.push('身長は正の数（m）で入力してください。');
  else if (heightM < 1.0 || heightM > 2.3) warnings.push(`身長 ${heightM} m は一般的な範囲外です。単位（m）を確認してください。`);

  const heightPx = Math.abs(top[1] - floor[1]);
  const dx = Math.abs(top[0] - floor[0]);
  if (heightPx === 0) errors.push('頭頂と床の鉛直距離が 0 px です。2点を指定し直してください。');
  else if (top[1] >= floor[1]) errors.push('頭頂が床より下にあります。2点の順序を確認してください。');
  else if (dx > heightPx * 0.15) {
    warnings.push(`頭頂と床の点が水平方向に ${dx.toFixed(0)} px 離れています。床の点は頭頂の真下を指定してください。`);
  }
  if (heightPx > 0 && heightPx < 200) warnings.push(`画像上の身長が ${heightPx.toFixed(0)} px と小さく、距離の誤差が大きくなります。`);

  return {
    heightPx: heightPx > 0 ? heightPx : null,
    mPerPx: errors.length ? null : heightM / heightPx,
    errors,
    warnings,
  };
}

/**
 * 共通画角で幅・高さが一様に r 倍の別動画に係数を換算する（k' = k / r）。
 * 縦横比が一致しない（トリミング・回転・倍率違いの疑い）場合は null（個別補正が必要）。
 */
export function scaleCalibration(
  mPerPx: number,
  from: { width: number; height: number },
  to: { width: number; height: number },
): number | null {
  const rw = to.width / from.width;
  const rh = to.height / from.height;
  if (!(rw > 0) || !(rh > 0) || Math.abs(rw - rh) > 1e-6 * Math.max(rw, rh)) return null;
  return mPerPx / rw;
}

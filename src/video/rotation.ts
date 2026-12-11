// tkhd 変換行列 → 表示回転。純粋関数＋描画ヘルパー。

export type Rotation = 0 | 90 | 180 | 270;

export interface MatrixInfo {
  /** 時計回りの表示回転。90°単位でない場合は null */
  rotation: Rotation | null;
  /** 行列式が負（左右反転を含む） */
  mirrored: boolean;
}

/**
 * ISO BMFF の 3x3 行列 [a b u; c d v; x y w]（a,b,c,d は 16.16 固定小数）から回転を求める。
 */
export function matrixInfo(matrix: ArrayLike<number> | undefined | null): MatrixInfo {
  if (!matrix || matrix.length < 5) return { rotation: 0, mirrored: false };
  const a = matrix[0]!;
  const b = matrix[1]!;
  const c = matrix[3]!;
  const d = matrix[4]!;
  const det = a * d - b * c;
  const deg = (Math.atan2(b, a) * 180) / Math.PI;
  const norm = ((Math.round(deg) % 360) + 360) % 360;
  const rotation: Rotation | null =
    norm === 0 || norm === 90 || norm === 180 || norm === 270 ? (norm as Rotation) : null;
  return { rotation, mirrored: det < 0 };
}

export function rotatedSize(w: number, h: number, rotation: Rotation): { width: number; height: number } {
  return rotation === 90 || rotation === 270 ? { width: h, height: w } : { width: w, height: h };
}

/** ソース（符号化画像の向き）を回転して ctx の (0,0) から描画する。ctx のキャンバスは rotatedSize の大きさ。 */
export function drawRotated(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  rotation: Rotation,
): void {
  ctx.save();
  switch (rotation) {
    case 90:
      ctx.translate(srcH, 0);
      ctx.rotate(Math.PI / 2);
      break;
    case 180:
      ctx.translate(srcW, srcH);
      ctx.rotate(Math.PI);
      break;
    case 270:
      ctx.translate(0, srcW);
      ctx.rotate(-Math.PI / 2);
      break;
    default:
      break;
  }
  ctx.drawImage(source, 0, 0, srcW, srcH);
  ctx.restore();
}

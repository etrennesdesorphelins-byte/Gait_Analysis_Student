// PDF 用の写真（技術提案 §9）：全身を保持して横方向のみ切り出す。縦は全高を残し、頭・足部を欠かさない。
// 縦横比は保持し、元の画素より大きく引き伸ばさない。
import { drawSkeleton, type PosePoints } from '../components/skeleton';
import type { LandmarkKey } from '../pose/landmarks';

export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * 横方向の切り出し範囲。点（ランドマーク・補正点）の左右範囲に、画像高さの 18% 以上の余白を付ける。
 * 幅は画像高さの 0.6 倍以上。点がなければ全体。
 */
export function cropAround(width: number, height: number, xs: number[], fixedWidth?: number): CropRect {
  const valid = xs.filter((x) => Number.isFinite(x));
  if (!valid.length) return { x: 0, y: 0, w: width, h: height };
  const lo = Math.min(...valid);
  const hi = Math.max(...valid);
  const w = Math.min(width, Math.max(neededWidth(height, valid), fixedWidth ?? 0));
  const cx = (lo + hi) / 2;
  const x = Math.max(0, Math.min(width - w, cx - w / 2));
  return { x: Math.round(x), y: 0, w: Math.round(Math.min(w, width - Math.round(x))), h: height };
}

/** 点を欠かさず囲むのに必要な幅（左右に画像高さの 18% の余白、最低でも高さの 0.6 倍） */
export function neededWidth(height: number, xs: number[]): number {
  const valid = xs.filter((x) => Number.isFinite(x));
  if (!valid.length) return Number.POSITIVE_INFINITY;
  return Math.max(Math.max(...valid) - Math.min(...valid) + 2 * 0.18 * height, 0.6 * height);
}

export interface PhotoOptions {
  crop: CropRect;
  /** 出力の最大高さ（px）。元より大きくはしない */
  maxHeight: number;
  pose?: PosePoints | null;
  manual?: ReadonlySet<LandmarkKey>;
  threshold?: number;
  /** 補正点（頭頂・床）を描く */
  calibration?: { top: [number, number]; floor: [number, number] } | null;
  quality?: number;
}

export async function renderPhoto(bmp: ImageBitmap, o: PhotoOptions): Promise<Uint8Array> {
  const s = Math.min(1, o.maxHeight / o.crop.h);
  const w = Math.max(1, Math.round(o.crop.w * s));
  const h = Math.max(1, Math.round(o.crop.h * s));
  const c = new OffscreenCanvas(w, h);
  const g = c.getContext('2d')!;
  g.drawImage(bmp, o.crop.x, o.crop.y, o.crop.w, o.crop.h, 0, 0, w, h);
  g.save();
  g.scale(s, s);
  g.translate(-o.crop.x, -o.crop.y);
  const r = Math.max(3, o.crop.h / 160);
  if (o.pose) drawSkeleton(g as unknown as CanvasRenderingContext2D, o.pose, { r, threshold: o.threshold ?? 0.5, manual: o.manual });
  if (o.calibration) {
    const { top, floor } = o.calibration;
    g.lineWidth = r / 1.5;
    g.strokeStyle = '#ffd400';
    g.setLineDash([r * 2, r * 1.5]);
    g.beginPath();
    g.moveTo(top[0], top[1]);
    g.lineTo(top[0], floor[1]);
    g.stroke();
    g.setLineDash([]);
    for (const [p, color] of [
      [top, '#ff3b30'],
      [floor, '#00c853'],
    ] as const) {
      g.strokeStyle = color;
      g.lineWidth = r / 1.5;
      g.beginPath();
      g.moveTo(p[0] - r * 4, p[1]);
      g.lineTo(p[0] + r * 4, p[1]);
      g.moveTo(p[0], p[1] - r * 4);
      g.lineTo(p[0], p[1] + r * 4);
      g.stroke();
    }
  }
  g.restore();
  const blob = await c.convertToBlob({ type: 'image/jpeg', quality: o.quality ?? 0.85 });
  c.width = c.height = 0;
  return new Uint8Array(await blob.arrayBuffer());
}

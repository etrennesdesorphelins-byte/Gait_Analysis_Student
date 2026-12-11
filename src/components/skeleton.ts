// 骨格の重畳描画。左右は色と形の両方で区別する（右＝橙の丸・実線、左＝水色の四角・破線）。
// 低信頼度の点は中抜き、欠損は描かない（要件 §7・§12）。
import { SKELETON_EDGES, sideOf, type LandmarkKey } from '../pose/landmarks';
import type { RawLandmark } from '../pose/poseEstimator';
import { pointStatus } from '../pose/quality';

export const SIDE_COLOR = { right: '#ff7a1a', left: '#18b4ff' } as const;

export type PosePoints = Partial<Record<LandmarkKey, RawLandmark | null>>;

export interface SkeletonStyle {
  r: number;
  threshold: number;
  /** 強調する点（選択中） */
  highlight?: LandmarkKey | null;
  /** 手動修正済みの点（R06 で使用） */
  manual?: ReadonlySet<LandmarkKey>;
}

export function drawSkeleton(ctx: CanvasRenderingContext2D, pose: PosePoints, st: SkeletonStyle): void {
  const { r } = st;
  ctx.save();
  ctx.lineCap = 'round';
  for (const [a, b] of SKELETON_EDGES) {
    const p = pose[a];
    const q = pose[b];
    if (!p || !q) continue;
    const side = sideOf(a) === sideOf(b) ? sideOf(a) : null;
    ctx.strokeStyle = side ? SIDE_COLOR[side] : 'rgba(255,255,255,0.8)';
    ctx.lineWidth = r * 0.7;
    ctx.setLineDash(side === 'left' ? [r * 1.6, r * 1.1] : []);
    ctx.beginPath();
    ctx.moveTo(p.xPx, p.yPx);
    ctx.lineTo(q.xPx, q.yPx);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  for (const key of Object.keys(pose) as LandmarkKey[]) {
    const p = pose[key];
    if (!p) continue;
    const side = sideOf(key);
    const low = pointStatus(p, st.threshold) === 'low';
    const manual = st.manual?.has(key) ?? false;
    const rr = key === st.highlight ? r * 1.8 : r * 1.2;
    ctx.beginPath();
    if (side === 'right') ctx.arc(p.xPx, p.yPx, rr, 0, Math.PI * 2);
    else ctx.rect(p.xPx - rr, p.yPx - rr, rr * 2, rr * 2);
    ctx.lineWidth = r * 0.6;
    if (low && !manual) {
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.setLineDash([r * 0.6, r * 0.5]);
      ctx.stroke();
      ctx.setLineDash([]);
    } else {
      ctx.fillStyle = manual ? '#ffe600' : SIDE_COLOR[side];
      ctx.fill();
      ctx.strokeStyle = '#000000';
      ctx.stroke();
    }
    if (key === st.highlight) {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = r * 0.5;
      ctx.beginPath();
      ctx.arc(p.xPx, p.yPx, rr + r, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.restore();
}

// 座標系（技術提案 §5.1）：元画像 px → 物理座標（px 単位）。床が水平に写る撮影を前提とする。
import type { Direction, Landmark, Vec2 } from './types';

export function toPhysical(p: Pick<Landmark, 'xPx' | 'yPx'>, d: Direction): Vec2 {
  return { X: d * p.xPx, Y: -p.yPx };
}

export function vsub(a: Vec2, b: Vec2): Vec2 {
  return { X: a.X - b.X, Y: a.Y - b.Y };
}

export function midpoint(a: Vec2, b: Vec2): Vec2 {
  return { X: (a.X + b.X) / 2, Y: (a.Y + b.Y) / 2 };
}

export function isZero(v: Vec2): boolean {
  return v.X === 0 && v.Y === 0;
}

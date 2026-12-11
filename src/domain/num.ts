// 数値ユーティリティ：有限数以外は null にそろえる。

export function finite(v: number | null | undefined): number | null {
  return v !== null && v !== undefined && Number.isFinite(v) ? v : null;
}

/** a / b。分母がゼロ・欠測なら null（要件 §8.1：ゼロ分母は算出不可） */
export function div(a: number | null, b: number | null): number | null {
  if (a === null || b === null || b === 0) return null;
  return finite(a / b);
}

export function sub(a: number | null, b: number | null): number | null {
  return a === null || b === null ? null : finite(a - b);
}

export function add(a: number | null, b: number | null): number | null {
  return a === null || b === null ? null : finite(a + b);
}

export function mul(a: number | null, b: number | null): number | null {
  return a === null || b === null ? null : finite(a * b);
}

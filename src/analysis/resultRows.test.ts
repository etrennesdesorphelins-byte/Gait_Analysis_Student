import { describe, expect, it } from 'vitest';
import { cropAround, neededWidth } from '../export/photo';
import { angleAxis, fmt, fmtSigned, segments, spatiotemporalRows } from './resultRows';
import { computeSpatiotemporal } from '../domain/spatiotemporal';

describe('表示の書式', () => {
  it('丸めて 0 になる値に符号を付けない', () => {
    expect(fmt(-0.0001, 3)).toBe('0.000');
    expect(fmtSigned(-0.0001, 1)).toBe('0.0');
    expect(fmtSigned(0.04, 1)).toBe('0.0');
    expect(fmtSigned(0.06, 1)).toBe('+0.1');
    expect(fmtSigned(-2.35, 1)).toBe('-2.4');
    expect(fmt(null, 2)).toBe('—');
    expect(fmt(Number.NaN, 2)).toBe('—');
  });

  it('null で線を切る', () => {
    expect(segments([1, 2, null, 3, null, null, 4, 5]).map((s) => s.map((q) => q.p))).toEqual([[0, 1], [3], [6, 7]]);
  });

  it('縦軸は 10° 単位で最低 40° 幅', () => {
    const a = angleAxis([[0, 5, 12]]);
    expect(a.max - a.min).toBeGreaterThanOrEqual(40);
    expect(a.min).toBeLessThanOrEqual(0);
    expect(a.max).toBeGreaterThanOrEqual(12);
    expect(a.ticks.every((t) => t % 10 === 0)).toBe(true);
  });
});

describe('条件比較の行', () => {
  it('割合は %pt、時間は変化率', () => {
    const base = { side: 'right' as const, heelX: { A1: 0, B3: 300, A5: 600 }, mPerPx: 0.002, heightM: 1.7 };
    const a = computeSpatiotemporal({ ...base, times: { ic1: 0, contraTO: 0.1, contraIC: 0.5, to: 0.6, ic2: 1.0 } });
    const b = computeSpatiotemporal({ ...base, times: { ic1: 0, contraTO: 0.15, contraIC: 0.6, to: 0.75, ic2: 1.2 } });
    const rows = spatiotemporalRows(a, b, 'right');
    const cad = rows.find((r) => r.label.startsWith('歩行率'))!;
    expect(cad.comfortable).toBeCloseTo(120, 9);
    expect(cad.slow).toBeCloseTo(100, 9);
    expect(cad.changePct).toBeCloseTo(-16.6667, 3);
    const stance = rows.find((r) => r.label === '右立脚期')!;
    expect(stance.isPercent).toBe(true);
    expect(stance.delta).toBeCloseTo(62.5 - 60, 9);
    expect(stance.changePct).toBeNull();
  });
});

describe('写真の切り出し', () => {
  it('全点を含み、縦は全高を残す。共通幅を指定すると同じ幅になる', () => {
    const r = cropAround(1920, 1080, [900, 1100]);
    expect(r.y).toBe(0);
    expect(r.h).toBe(1080);
    expect(r.x).toBeLessThanOrEqual(900);
    expect(r.x + r.w).toBeGreaterThanOrEqual(1100);
    const fixed = cropAround(1920, 1080, [900, 1100], 1000);
    expect(fixed.w).toBe(1000);
    expect(fixed.x).toBeLessThanOrEqual(900);
    expect(fixed.x + fixed.w).toBeGreaterThanOrEqual(1100);
  });

  it('端に寄った点でも画像内に収め、点を欠かさない', () => {
    const r = cropAround(1920, 1080, [20, 300], 800);
    expect(r.x).toBe(0);
    expect(r.w).toBe(800);
    const l = cropAround(1920, 1080, [1700, 1910], 800);
    expect(l.x + l.w).toBe(1920);
  });

  it('共通幅より広い範囲が必要な場合は広げる（点を切らない）', () => {
    const r = cropAround(1920, 1080, [200, 1600], 800);
    expect(r.x).toBeLessThanOrEqual(200);
    expect(r.x + r.w).toBeGreaterThanOrEqual(1600);
    expect(neededWidth(1080, [])).toBe(Number.POSITIVE_INFINITY);
    expect(cropAround(1920, 1080, [])).toEqual({ x: 0, y: 0, w: 1920, h: 1080 });
  });
});

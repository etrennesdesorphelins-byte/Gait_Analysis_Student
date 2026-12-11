// 関節角度の比較グラフ（SVG）。横軸は共通の 0〜100%。快適速度＝青・実線、低速度＝橙・破線（色以外でも区別）。
// タップ・ドラッグで 1% 単位のカーソルを選び、全グラフで同期する（要件 §9）。
import { useRef } from 'react';
import { angleAxis, segments } from '../analysis/resultRows';
import type { EventKey } from '../domain/types';

export const COND_STYLE = {
  comfortable: { color: '#1f5fbf', dash: undefined as string | undefined, label: '快適速度（青・実線）' },
  slow: { color: '#c25e00', dash: '7 5' as string | undefined, label: '低速度（橙・破線）' },
};

export interface ChartSeries {
  key: 'comfortable' | 'slow';
  values: (number | null)[];
  eventPct: Record<EventKey, number>;
}

const W = 640;
const H = 240;
const PAD = { l: 46, r: 12, t: 30, b: 30 };

export function AngleChart({ title, axisLabel, series, cursor, onCursor }: { title: string; axisLabel: string; series: ChartSeries[]; cursor: number; onCursor: (p: number) => void }) {
  const ref = useRef<SVGSVGElement>(null);
  const axis = angleAxis(series.map((s) => s.values));
  const pw = W - PAD.l - PAD.r;
  const ph = H - PAD.t - PAD.b;
  const x = (p: number) => PAD.l + (pw * p) / 100;
  const y = (v: number) => PAD.t + (ph * (axis.max - v)) / (axis.max - axis.min);

  const pick = (clientX: number) => {
    const svg = ref.current;
    if (!svg) return;
    const r = svg.getBoundingClientRect();
    const sx = ((clientX - r.left) / r.width) * W;
    onCursor(Math.max(0, Math.min(100, Math.round(((sx - PAD.l) / pw) * 100))));
  };
  const dragging = useRef(false);

  return (
    <figure className="chart">
      <figcaption>
        <strong>{title}</strong> <span className="muted">（°、{axisLabel}）</span>
      </figcaption>
      <svg
        ref={ref}
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`${title}の比較グラフ`}
        onPointerDown={(e) => {
          dragging.current = true;
          (e.currentTarget as Element).setPointerCapture(e.pointerId);
          pick(e.clientX);
        }}
        onPointerMove={(e) => dragging.current && pick(e.clientX)}
        onPointerUp={() => (dragging.current = false)}
        onPointerCancel={() => (dragging.current = false)}
      >
        <rect x={PAD.l} y={PAD.t} width={pw} height={ph} fill="#fff" stroke="#c9d1dc" />
        {axis.ticks.map((v) => (
          <g key={v}>
            <line x1={PAD.l} x2={PAD.l + pw} y1={y(v)} y2={y(v)} stroke={v === 0 ? '#7a8594' : '#e6eaf0'} strokeWidth={v === 0 ? 1.2 : 1} />
            <text x={PAD.l - 6} y={y(v) + 4} textAnchor="end" fontSize="11" fill="#4a5562">
              {v}
            </text>
          </g>
        ))}
        {[0, 20, 40, 60, 80, 100].map((p) => (
          <text key={p} x={x(p)} y={H - 10} textAnchor="middle" fontSize="11" fill="#4a5562">
            {p}
          </text>
        ))}
        <text x={PAD.l + pw} y={H - 0} textAnchor="end" fontSize="10" fill="#4a5562">
          歩行周期 (%)
        </text>
        {series.map((s, si) =>
          (['contraTO', 'contraIC', 'to'] as const).map((k) => {
            const p = s.eventPct[k];
            const st = COND_STYLE[s.key];
            const name = k === 'contraTO' ? 'E2' : k === 'contraIC' ? 'E3' : 'E4';
            return (
              <g key={`${s.key}-${k}`}>
                <line x1={x(p)} x2={x(p)} y1={PAD.t} y2={PAD.t + ph} stroke={st.color} strokeWidth={1} strokeDasharray="2 3" opacity={0.8} />
                <text x={x(p)} y={PAD.t - 6 - si * 11} textAnchor="middle" fontSize="10" fill={st.color}>
                  {name}
                </text>
              </g>
            );
          }),
        )}
        {series.map((s) =>
          segments(s.values).map((seg, i) =>
            seg.length === 1 ? (
              <circle key={`${s.key}-${i}`} cx={x(seg[0]!.p)} cy={y(seg[0]!.v)} r={2} fill={COND_STYLE[s.key].color} />
            ) : (
              <polyline
                key={`${s.key}-${i}`}
                points={seg.map((q) => `${x(q.p)},${y(q.v)}`).join(' ')}
                fill="none"
                stroke={COND_STYLE[s.key].color}
                strokeWidth={2.2}
                strokeDasharray={COND_STYLE[s.key].dash}
              />
            ),
          ),
        )}
        <line x1={x(cursor)} x2={x(cursor)} y1={PAD.t} y2={PAD.t + ph} stroke="#111" strokeWidth={1.5} />
        {series.map((s) => {
          const v = s.values[cursor];
          return v === null || v === undefined ? null : <circle key={s.key} cx={x(cursor)} cy={y(v)} r={4.5} fill={COND_STYLE[s.key].color} stroke="#fff" strokeWidth={1.5} />;
        })}
      </svg>
    </figure>
  );
}

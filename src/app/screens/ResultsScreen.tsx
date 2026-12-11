// R07・R08：2条件の数値比較、3関節角度グラフ（共通カーソル）と最寄り実フレーム画像の同期表示。
// 自動診断・考察はしない。参考値（正常値）は出典確認前のため掲載しない（要件 §13）。
import { useMemo, useState } from 'react';
import { fmt, fmtPeak, fmtSigned, frameAtPercent, kinematicRows, phaseBands, spatiotemporalRows } from '../../analysis/resultRows';
import { effectivePose, JOINT_AXIS, JOINT_LABEL, JOINTS, type TrialAnalysis } from '../../analysis/trialAnalysis';
import { AngleChart, COND_STYLE, type ChartSeries } from '../../components/AngleChart';
import { FrameThumb } from '../../components/FrameThumb';
import { EVENT_LABEL_JA } from '../../domain/spatiotemporal';
import { EVENT_KEYS, type Condition, type Side } from '../../domain/types';
import type { LandmarkKey } from '../../pose/landmarks';
import { trialAnalysisFor } from '../analysis';
import { CONDITION_LABEL, CONDITIONS, resolveCalibration, type AppState } from '../state';

type Analyses = Record<Condition, TrialAnalysis | null>;

function SpatiotemporalTable({ an, side }: { an: Analyses; side: Side }) {
  const rows = spatiotemporalRows(an.comfortable?.spatiotemporal ?? null, an.slow?.spatiotemporal ?? null, side);
  let group = '';
  return (
    <table className="result-table">
      <thead>
        <tr>
          <th>項目</th>
          <th className="c-comfortable">快適速度</th>
          <th className="c-slow">低速度</th>
          <th>差（低−快）</th>
          <th>変化率</th>
        </tr>
      </thead>
      <tbody>
        {rows.flatMap((r) => {
          const out = [];
          if (r.group !== group) {
            group = r.group;
            out.push(
              <tr key={`g-${group}`} className="group">
                <th colSpan={5}>{group}</th>
              </tr>,
            );
          }
          const unit = r.unit ? ` ${r.unit}` : '';
          out.push(
            <tr key={r.label}>
              <td>
                {r.label}
                {r.unit && <span className="muted">（{r.unit}）</span>}
              </td>
              <td>{fmt(r.comfortable, r.digits)}</td>
              <td>{fmt(r.slow, r.digits)}</td>
              <td>{r.isPercent ? `${fmtSigned(r.delta, r.digits)} %pt` : `${fmtSigned(r.delta, r.digits)}${r.delta === null ? '' : unit}`}</td>
              <td>{r.isPercent ? '—' : r.changePct === null ? '算出不可' : `${fmtSigned(r.changePct, 1)} %`}</td>
            </tr>,
          );
          return out;
        })}
      </tbody>
    </table>
  );
}

function KinematicTable({ an }: { an: Analyses }) {
  const rows = kinematicRows(an.comfortable, an.slow);
  let joint = '';
  return (
    <table className="result-table">
      <thead>
        <tr>
          <th>代表値（解析側）</th>
          <th className="c-comfortable">快適速度（出現時期）</th>
          <th className="c-slow">低速度（出現時期）</th>
          <th>差（°）</th>
        </tr>
      </thead>
      <tbody>
        {rows.flatMap((r) => {
          const out = [];
          if (r.joint !== joint) {
            joint = r.joint;
            out.push(
              <tr key={`g-${joint}`} className="group">
                <th colSpan={4}>
                  {JOINT_LABEL[r.joint]}（{JOINT_AXIS[r.joint]}）
                </th>
              </tr>,
            );
          }
          out.push(
            <tr key={`${r.joint}-${r.label}`}>
              <td title={r.comfortable?.window ?? r.slow?.window}>{r.label}</td>
              <td>{fmtPeak(r.comfortable)}</td>
              <td>{fmtPeak(r.slow)}</td>
              <td>{fmtSigned(r.delta, 1)}</td>
            </tr>,
          );
          return out;
        })}
      </tbody>
    </table>
  );
}

function PhaseBar({ a, cond }: { a: TrialAnalysis; cond: Condition }) {
  return (
    <div className="phase-row">
      <span className={`cond-badge ${cond}`}>{CONDITION_LABEL[cond]}</span>
      <div className="phase-bar" role="img" aria-label={`${CONDITION_LABEL[cond]}の歩行相`}>
        {phaseBands(a).map((b, i) => (
          <div key={i} className={`band ${b.kind}`} style={{ left: `${b.from}%`, width: `${b.to - b.from}%` }}>
            <span>
              {b.label} {(b.to - b.from).toFixed(1)}%
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function ChangeBars({ an }: { an: Analyses }) {
  const a = an.comfortable?.spatiotemporal;
  const b = an.slow?.spatiotemporal;
  if (!a || !b) return null;
  const items = spatiotemporalRows(a, b, 'right').filter((r) => ['歩行速度', '平均歩幅', '歩行率（ケイデンス）', '歩行周期'].includes(r.label));
  const max = Math.max(20, ...items.map((r) => Math.abs(r.changePct ?? 0)));
  return (
    <div className="change-bars">
      {items.map((r) => (
        <div key={r.label} className="change-row">
          <span className="name">{r.label}</span>
          <div className="track">
            <div className="zero" />
            {r.changePct !== null && (
              <div
                className={`bar ${r.changePct < 0 ? 'neg' : 'pos'}`}
                style={r.changePct < 0 ? { right: '50%', width: `${(50 * -r.changePct) / max}%` } : { left: '50%', width: `${(50 * r.changePct) / max}%` }}
              />
            )}
          </div>
          <span className="val">{r.changePct === null ? '算出不可' : `${fmtSigned(r.changePct, 1)} %`}</span>
        </div>
      ))}
      <p className="muted">快適速度を基準とした低速度の相対変化率（100 ×（低速度 ÷ 快適速度 − 1））。横軸の範囲 ±{max.toFixed(0)}%。</p>
    </div>
  );
}

function CursorFrames({ state, an, cursor, skeleton }: { state: AppState; an: Analyses; cursor: number; skeleton: boolean }) {
  return (
    <div className="cursor-frames">
      {CONDITIONS.map((c) => {
        const a = an[c];
        const t = state.trials[c];
        if (!a || !t.loaded || !t.pose) return <div key={c} className="cursor-frame empty" />;
        const f = frameAtPercent(a, cursor);
        return <CursorFrame key={c} cond={c} state={state} f={f} skeleton={skeleton} />;
      })}
    </div>
  );
}

function CursorFrame({ cond, state, f, skeleton }: { cond: Condition; state: AppState; f: ReturnType<typeof frameAtPercent>; skeleton: boolean }) {
  const t = state.trials[cond];
  const eff = useMemo(() => (skeleton ? effectivePose(t.pose!, t.edits, f.frameIndex, state.lowConfidencePolicy) : null), [skeleton, t.pose, t.edits, f.frameIndex, state.lowConfidencePolicy]);
  const manual = useMemo(() => new Set(Object.keys(t.edits[f.frameIndex] ?? {}) as LandmarkKey[]), [t.edits, f.frameIndex]);
  const ev = EVENT_KEYS.filter((k) => t.events[k]?.index === f.frameIndex);
  return (
    <div className="cursor-frame">
      <div>
        <span className={`cond-badge ${cond}`}>{CONDITION_LABEL[cond]}</span> 最寄り実フレーム #{f.frameIndex}・t = {f.t.toFixed(3)} s・実際の周期 {fmt(f.actualPct, 1)}%
        {ev.length > 0 && `・${ev.map((k) => EVENT_LABEL_JA[state.side!][k]).join('・')}`}
      </div>
      <FrameThumb loaded={t.loaded!} index={f.frameIndex} pose={eff?.pose ?? null} manual={manual} width={520} />
    </div>
  );
}

export function ResultsScreen({ state, onNext, onGoEdit }: { state: AppState; onNext: () => void; onGoEdit: () => void }) {
  const results = useMemo(() => ({ comfortable: trialAnalysisFor(state, 'comfortable'), slow: trialAnalysisFor(state, 'slow') }), [state]);
  const an: Analyses = { comfortable: results.comfortable.analysis, slow: results.slow.analysis };
  const [cursor, setCursor] = useState(0);
  const [skeleton, setSkeleton] = useState(false);
  const side = state.side;
  const errors = CONDITIONS.map((c) => results[c].error).filter((e): e is string => !!e);

  if (!side || (!an.comfortable && !an.slow)) {
    return (
      <section className="screen">
        <h2>7. 結果の比較</h2>
        {errors.map((e) => (
          <p key={e} className="msg error">
            {e}
          </p>
        ))}
        <button type="button" className="btn secondary" onClick={onGoEdit}>
          手動修正へ戻る
        </button>
      </section>
    );
  }

  const series = (j: (typeof JOINTS)[number]): ChartSeries[] =>
    CONDITIONS.flatMap((c) => {
      const a = an[c];
      return a ? [{ key: c, values: a.normalized[j], eventPct: a.eventPct }] : [];
    });

  return (
    <section className="screen">
      <h2>7. 結果の比較</h2>
      {errors.map((e) => (
        <p key={e} className="msg error">
          {e}（この条件の値は「—」になります）
        </p>
      ))}
      <p className="muted">
        距離・速度は身長による補正の推定値です。自動で正常・異常を判定したり考察したりはしません。数値の意味は講義内容と結び付けて、自分で考察してください。
      </p>

      <div className="card">
        <h3>時間距離因子</h3>
        <div className="overflow-x">
          <SpatiotemporalTable an={an} side={side} />
        </div>
        <h4>歩行相（基準側の1周期）</h4>
        {CONDITIONS.map((c) => (an[c] ? <PhaseBar key={c} a={an[c]!} cond={c} /> : null))}
        <h4>変化率（快適速度 → 低速度）</h4>
        <ChangeBars an={an} />
      </div>

      <div className="card">
        <h3>関節角度（{side === 'right' ? '右' : '左'}側・矢状面投影）</h3>
        <div className="legend">
          <span style={{ color: COND_STYLE.comfortable.color }}>━━ {COND_STYLE.comfortable.label}</span>
          <span style={{ color: COND_STYLE.slow.color }}>╍╍ {COND_STYLE.slow.label}</span>
          <span className="muted">縦の点線＝各条件の E2・E3・E4</span>
        </div>
        <div className="cursor-control">
          <label htmlFor="cursor">
            選択時期 <strong>{cursor}%</strong>
          </label>
          <input id="cursor" type="range" min={0} max={100} value={cursor} onChange={(e) => setCursor(Number(e.target.value))} aria-label="周期の選択時期" />
          <button type="button" className="btn secondary small" onClick={() => setCursor((c) => Math.max(0, c - 1))} aria-label="1%戻る">
            −1%
          </button>
          <button type="button" className="btn secondary small" onClick={() => setCursor((c) => Math.min(100, c + 1))} aria-label="1%進む">
            +1%
          </button>
        </div>
        <table className="result-table cursor-values">
          <thead>
            <tr>
              <th>{cursor}% の角度</th>
              <th className="c-comfortable">快適速度</th>
              <th className="c-slow">低速度</th>
              <th>差（低−快）</th>
            </tr>
          </thead>
          <tbody>
            {JOINTS.map((j) => {
              const a = an.comfortable?.normalized[j][cursor] ?? null;
              const b = an.slow?.normalized[j][cursor] ?? null;
              return (
                <tr key={j}>
                  <td>{JOINT_LABEL[j]}</td>
                  <td>{a === null ? '—' : `${fmt(a, 1)}°`}</td>
                  <td>{b === null ? '—' : `${fmt(b, 1)}°`}</td>
                  <td>{a === null || b === null ? '—' : `${fmtSigned(b - a, 1)}°`}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="charts">
          {JOINTS.map((j) => (
            <AngleChart key={j} title={JOINT_LABEL[j]} axisLabel={JOINT_AXIS[j]} series={series(j)} cursor={cursor} onCursor={setCursor} />
          ))}
        </div>
        <p className="muted">
          グラフの角度は実フレーム間を直線補間した値です（欠測区間は線を切っています）。下の画像は選択時期に最も近い実フレームで、その実際の周期%を併記しています。同じ周期%でも、条件によって同じ歩行相とは限りません（E2〜E4 の位置を確認してください）。
        </p>
        <label className="check">
          <input type="checkbox" checked={skeleton} onChange={(e) => setSkeleton(e.target.checked)} />
          <span>画像に骨格を重ねる（修正後の座標）</span>
        </label>
        <CursorFrames state={state} an={an} cursor={cursor} skeleton={skeleton} />
        <h4>代表値</h4>
        <div className="overflow-x">
          <KinematicTable an={an} />
        </div>
        <p className="muted">
          股関節は体幹と大腿のなす相当角で、骨盤を基準とする解剖学的な股関節角度ではありません。「立脚後半の最小」は E2 と E4 の時間中点〜E4 の最小値で、立脚終期とは断定しません。
        </p>
      </div>

      <div className="card">
        <h3>品質・設定</h3>
        <table className="result-table">
          <thead>
            <tr>
              <th>項目</th>
              <th className="c-comfortable">快適速度</th>
              <th className="c-slow">低速度</th>
            </tr>
          </thead>
          <tbody>
            {(
              [
                ['解析フレーム数', (a: TrialAnalysis) => `${a.quality.frames}`],
                ['手動修正（点 / フレーム）', (a: TrialAnalysis) => `${a.quality.manualPoints} / ${a.quality.manualFrames}`],
                ['低信頼度で除外した点（解析側）', (a: TrialAnalysis) => `${a.quality.lowExcluded}`],
                ['欠測の点（解析側）', (a: TrialAnalysis) => `${a.quality.missing}`],
                ['角度の欠測フレーム（股/膝/足）', (a: TrialAnalysis) => `${a.quality.angleMissing.hip} / ${a.quality.angleMissing.knee} / ${a.quality.angleMissing.ankle}`],
              ] as const
            ).map(([label, f]) => (
              <tr key={label}>
                <td>{label}</td>
                {CONDITIONS.map((c) => (
                  <td key={c}>{an[c] ? f(an[c]!) : '—'}</td>
                ))}
              </tr>
            ))}
            <tr>
              <td>距離補正の係数</td>
              {CONDITIONS.map((c) => {
                const r = resolveCalibration(state, c);
                return <td key={c}>{r.mPerPx === null ? '未補正' : `${r.mPerPx.toFixed(6)} m/px（${r.source === 'shared' ? '快適速度と共通' : 'この動画で補正'}）`}</td>;
              })}
            </tr>
            <tr>
              <td>低信頼度の自動推定点</td>
              <td colSpan={2}>{state.lowConfidencePolicy === 'exclude' ? '信頼度 0.5 未満を欠測として除外' : 'そのまま使用'}</td>
            </tr>
          </tbody>
        </table>
        {CONDITIONS.flatMap((c) =>
          (an[c]?.quality.messages ?? []).concat(an[c]?.spatiotemporal.warnings ?? []).map((m) => (
            <p key={`${c}-${m}`} className="msg warn">
              {CONDITION_LABEL[c]}：{m}
            </p>
          )),
        )}
        <p className="muted">発展項目（歩幅の前方/後方成分、TLA 相当角、下腿前傾角、足部クリアランス、角速度）と歩行戦略マップは、この版では未対応です。</p>
      </div>

      <div className="actions">
        <button type="button" className="btn primary" onClick={onNext}>
          次へ：PDF・保存
        </button>
      </div>
    </section>
  );
}

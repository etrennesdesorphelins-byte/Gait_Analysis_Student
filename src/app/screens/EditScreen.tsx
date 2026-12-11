// R06：両側ランドマークの手動修正。原推定データは変えず、修正を別管理する（Undo/Redo・個別/フレーム/全体リセット）。
// 前後フレームへの自動伝播はしない。修正点は「手動」と表示し、自動推定の信頼度と区別する。
import { useCallback, useMemo, useRef, useState } from 'react';
import { effectivePose, JOINT_LABEL, JOINTS, type PointSource } from '../../analysis/trialAnalysis';
import { FrameViewer, markerRadius, type DragHandler, type OverlayDraw } from '../../components/FrameViewer';
import { Segmented } from '../../components/Segmented';
import { drawSkeleton, type PosePoints } from '../../components/skeleton';
import { jointAnglesFromPose } from '../../domain/angles';
import { EVENT_LABEL_JA } from '../../domain/spatiotemporal';
import { EVENT_KEYS, type Condition, type Side } from '../../domain/types';
import { LANDMARK_KEYS, LANDMARK_LABEL_JA, type LandmarkKey } from '../../pose/landmarks';
import { trialAnalysisFor } from '../analysis';
import { CONDITION_LABEL, CONDITIONS, editCount, poseIsCurrent, type Action, type AppState, type LowConfidencePolicy } from '../state';

const SOURCE_JA: Record<PointSource, string> = {
  auto: '自動',
  manual: '手動',
  manualMissing: '欠測（手動）',
  lowExcluded: '低信頼度（除外）',
  missing: '未検出',
};

const PARTS = ['Shoulder', 'Hip', 'Knee', 'Ankle', 'Heel', 'Toe'] as const;
const PART_JA: Record<(typeof PARTS)[number], string> = { Shoulder: '肩', Hip: '股', Knee: '膝', Ankle: '足関節', Heel: '踵', Toe: '足趾' };

function EditPanel({ cond, side, state, dispatch }: { cond: Condition; side: Side; state: AppState; dispatch: React.Dispatch<Action> }) {
  const t = state.trials[cond];
  const run = t.pose!;
  const loaded = t.loaded!;
  const policy = state.lowConfidencePolicy;
  const [index, setIndexRaw] = useState(run.first);
  const [selected, setSelected] = useState<LandmarkKey | null>(`${side}Knee` as LandmarkKey);
  const [dragPos, setDragPos] = useState<{ key: LandmarkKey; x: number; y: number } | null>(null);
  const dragKey = useRef<LandmarkKey | null>(null);
  const dragLast = useRef<{ x: number; y: number } | null>(null);

  const setIndex = (i: number) => setIndexRaw(Math.max(run.first, Math.min(run.last, i)));
  const eff = effectivePose(run, t.edits, index, policy);
  const manualHere = t.edits[index] ?? {};
  const shown: PosePoints = useMemo(() => {
    const p: PosePoints = { ...eff.pose };
    if (dragPos) p[dragPos.key] = { xPx: dragPos.x, yPx: dragPos.y };
    return p;
  }, [eff.pose, dragPos]);
  const angles = jointAnglesFromPose(shown, side, t.direction ?? 1);

  // 確認が必要なフレーム（解析側の点が除外・欠測）
  const refKeys = LANDMARK_KEYS.filter((k) => k.startsWith(side));
  const needsCheck = useMemo(() => {
    const out: number[] = [];
    for (let i = run.first; i <= run.last; i++) {
      const s = effectivePose(run, t.edits, i, policy).source;
      if (refKeys.some((k) => s[k] === 'lowExcluded' || s[k] === 'missing')) out.push(i);
    }
    return out;
  }, [run, t.edits, policy, side]);
  const prevCheck = [...needsCheck].reverse().find((i) => i < index);
  const nextCheck = needsCheck.find((i) => i > index);

  const overlay: OverlayDraw = useCallback(
    (ctx, { width, zoom }) => {
      const r = markerRadius(width, zoom);
      const manual = new Set(Object.keys(manualHere) as LandmarkKey[]);
      if (dragPos) manual.add(dragPos.key);
      // 選択点が手動修正済みなら、元の自動推定位置を灰色の×で示す
      const raw = run.frames[index - run.first]?.[selected ?? 'leftHip'];
      if (selected && manual.has(selected) && raw) {
        ctx.strokeStyle = 'rgba(200,200,200,0.9)';
        ctx.lineWidth = r * 0.5;
        ctx.beginPath();
        ctx.moveTo(raw.xPx - r, raw.yPx - r);
        ctx.lineTo(raw.xPx + r, raw.yPx + r);
        ctx.moveTo(raw.xPx + r, raw.yPx - r);
        ctx.lineTo(raw.xPx - r, raw.yPx + r);
        ctx.stroke();
      }
      drawSkeleton(ctx, shown, { r, threshold: run.settings.threshold, highlight: selected, manual });
      // 左右ラベル
      ctx.font = `bold ${r * 2.4}px sans-serif`;
      ctx.lineWidth = r * 0.5;
      for (const k of LANDMARK_KEYS) {
        const p = shown[k];
        if (!p) continue;
        const label = k === selected ? LANDMARK_LABEL_JA[k] : k.startsWith('right') ? 'R' : 'L';
        const x = p.xPx + r * 2;
        const y = p.yPx - r * 1.5;
        ctx.strokeStyle = '#000';
        ctx.strokeText(label, x, y);
        ctx.fillStyle = '#fff';
        ctx.fillText(label, x, y);
      }
    },
    [shown, selected, manualHere, dragPos, run, index],
  );

  const nearest = (x: number, y: number, slop: number): LandmarkKey | null => {
    let best: LandmarkKey | null = null;
    let bestD = slop;
    for (const k of LANDMARK_KEYS) {
      const p = shown[k];
      if (!p) continue;
      const d = Math.hypot(p.xPx - x, p.yPx - y);
      // 選択中の点を優先（重なり時）
      const dd = k === selected ? d * 0.7 : d;
      if (dd < bestD) {
        best = k;
        bestD = dd;
      }
    }
    return best;
  };

  const drag: DragHandler = {
    start: (x, y, slop) => {
      const k = nearest(x, y, slop);
      if (!k) return false;
      setSelected(k);
      dragKey.current = k;
      dragLast.current = null;
      return true;
    },
    move: (x, y) => {
      const k = dragKey.current;
      if (!k) return;
      dragLast.current = { x: clampX(x), y: clampY(y) };
      setDragPos({ key: k, ...dragLast.current });
    },
    end: (commit) => {
      const k = dragKey.current;
      const last = dragLast.current;
      dragKey.current = null;
      dragLast.current = null;
      setDragPos(null);
      // 動かさずに離した場合は選択のみ
      if (commit && k && last) dispatch({ type: 'editPoint', cond, frame: index, key: k, point: { xPx: last.x, yPx: last.y } });
    },
  };
  const clampX = (x: number) => Math.max(0, Math.min(loaded.video.width, x));
  const clampY = (y: number) => Math.max(0, Math.min(loaded.video.height, y));

  const place = (x: number, y: number) => {
    if (!selected) return;
    dispatch({ type: 'editPoint', cond, frame: index, key: selected, point: { xPx: clampX(x), yPx: clampY(y) } });
  };

  const nudge = (dx: number, dy: number) => {
    if (!selected) return;
    const p = eff.pose[selected] ?? run.frames[index - run.first]?.[selected];
    if (!p) return;
    dispatch({ type: 'editPoint', cond, frame: index, key: selected, point: { xPx: clampX(p.xPx + dx), yPx: clampY(p.yPx + dy) } });
  };

  const confirmLowHere = () => {
    const raw = run.frames[index - run.first];
    if (!raw) return;
    const points: Partial<Record<LandmarkKey, { xPx: number; yPx: number }>> = {};
    for (const k of LANDMARK_KEYS) {
      if (eff.source[k] === 'lowExcluded' && raw[k]) points[k] = { xPx: raw[k]!.xPx, yPx: raw[k]!.yPx };
    }
    if (Object.keys(points).length) dispatch({ type: 'editPoints', cond, frame: index, points });
  };

  const evHere = EVENT_KEYS.filter((k) => t.events[k]?.index === index);
  const selSource = selected ? eff.source[selected] : null;
  const rawSel = selected ? run.frames[index - run.first]?.[selected] : null;
  const editList = Object.entries(t.edits)
    .flatMap(([f, pts]) => Object.entries(pts).map(([k, p]) => ({ frame: Number(f), key: k as LandmarkKey, missing: p === null })))
    .sort((a, b) => a.frame - b.frame || LANDMARK_KEYS.indexOf(a.key) - LANDMARK_KEYS.indexOf(b.key));

  return (
    <div className="work">
      <FrameViewer
        loaded={loaded}
        index={index}
        onIndex={setIndex}
        overlay={overlay}
        drag={drag}
        onTap={selected ? place : undefined}
        tapHint={selected ? `${LANDMARK_LABEL_JA[selected]}：点をドラッグ、または移動先をタップ` : undefined}
        accent={cond === 'comfortable' ? '#1f5fbf' : '#c25e00'}
      />
      <div className="panel">
        <dl className="meta">
          <dt>表示中</dt>
          <dd>
            #{index}（区間 #{run.first}〜#{run.last}）{evHere.map((k) => `・E${EVENT_KEYS.indexOf(k) + 1} ${EVENT_LABEL_JA[side][k]}`).join('')}
          </dd>
          <dt>解析側の角度</dt>
          <dd>{JOINTS.map((j) => `${JOINT_LABEL[j]} ${angles[j] === null ? '—' : `${angles[j]!.toFixed(1)}°`}`).join('　')}</dd>
        </dl>

        <div className="seg-legend">修正する点（このフレーム）</div>
        <div className="lm-grid" role="radiogroup" aria-label="修正する点">
          {(['right', 'left'] as const).map((s) => (
            <div key={s} className="lm-row">
              <span className={`lm-side ${s}`}>{s === 'right' ? '右' : '左'}</span>
              {PARTS.map((part) => {
                const k = `${s}${part}` as LandmarkKey;
                const src = eff.source[k];
                return (
                  <button
                    key={k}
                    type="button"
                    role="radio"
                    aria-checked={selected === k}
                    aria-label={LANDMARK_LABEL_JA[k]}
                    className={`seg lm ${selected === k ? 'on' : ''} src-${src}`}
                    onClick={() => setSelected(k)}
                  >
                    {PART_JA[part]}
                    {src === 'manual' || src === 'manualMissing' ? '✎' : src === 'auto' ? '' : '!'}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
        {selected && (
          <div className="sel-box">
            <div>
              <strong>{LANDMARK_LABEL_JA[selected]}</strong>：{SOURCE_JA[selSource!]}
              {rawSel?.visibility !== undefined && `（自動推定の信頼度 ${rawSel.visibility.toFixed(2)}）`}
            </div>
            <div className="nudge">
              <button type="button" className="btn secondary small" onClick={() => nudge(-1, 0)} aria-label="左へ1px">
                ←
              </button>
              <button type="button" className="btn secondary small" onClick={() => nudge(0, -1)} aria-label="上へ1px">
                ↑
              </button>
              <button type="button" className="btn secondary small" onClick={() => nudge(0, 1)} aria-label="下へ1px">
                ↓
              </button>
              <button type="button" className="btn secondary small" onClick={() => nudge(1, 0)} aria-label="右へ1px">
                →
              </button>
              <span className="muted">1 px 移動</span>
            </div>
            <div className="sel-actions">
              {selSource === 'lowExcluded' && rawSel && (
                <button type="button" className="btn small" onClick={() => dispatch({ type: 'editPoint', cond, frame: index, key: selected, point: { xPx: rawSel.xPx, yPx: rawSel.yPx } })}>
                  この位置で正しい（手動で確認）
                </button>
              )}
              <button type="button" className="btn secondary small" onClick={() => dispatch({ type: 'editPoint', cond, frame: index, key: selected, point: null })} disabled={selSource === 'manualMissing'}>
                欠測にする
              </button>
              <button type="button" className="btn secondary small" onClick={() => dispatch({ type: 'editRevertPoint', cond, frame: index, key: selected })} disabled={!(selected in manualHere)}>
                この点を自動推定に戻す
              </button>
            </div>
          </div>
        )}

        <div className="row-actions">
          <button type="button" className="btn secondary small" onClick={() => dispatch({ type: 'editUndo', cond })} disabled={!t.undo.length}>
            ↶ 元に戻す（{t.undo.length}）
          </button>
          <button type="button" className="btn secondary small" onClick={() => dispatch({ type: 'editRedo', cond })} disabled={!t.redo.length}>
            ↷ やり直す（{t.redo.length}）
          </button>
          <button type="button" className="btn secondary small" onClick={() => dispatch({ type: 'editRevertFrame', cond, frame: index })} disabled={!Object.keys(manualHere).length}>
            このフレームの修正を戻す
          </button>
          <button type="button" className="btn secondary small" onClick={confirmLowHere} disabled={!LANDMARK_KEYS.some((k) => eff.source[k] === 'lowExcluded')}>
            このフレームの低信頼度点をすべて確認
          </button>
          <button
            type="button"
            className="btn danger small"
            onClick={() => confirm(`${CONDITION_LABEL[cond]}の手動修正をすべて消去します（元に戻すで復元できます）。よろしいですか？`) && dispatch({ type: 'editRevertAll', cond })}
            disabled={!editList.length}
          >
            全体リセット
          </button>
        </div>

        <div className="row-actions">
          <button type="button" className="btn secondary small" onClick={() => prevCheck !== undefined && setIndex(prevCheck)} disabled={prevCheck === undefined}>
            ◀ 前の要確認
          </button>
          <button type="button" className="btn secondary small" onClick={() => nextCheck !== undefined && setIndex(nextCheck)} disabled={nextCheck === undefined}>
            次の要確認 ▶
          </button>
          <span className="muted">解析側に除外・未検出の点があるフレーム：{needsCheck.length} 枚</span>
        </div>
        <div className="row-actions">
          {EVENT_KEYS.map((k, i) => (
            <button key={k} type="button" className="btn secondary small" onClick={() => setIndex(t.events[k]!.index)}>
              E{i + 1}
            </button>
          ))}
        </div>

        <h4>修正箇所一覧（{editCount(t.edits)} 点）</h4>
        {editList.length === 0 ? (
          <p className="muted">まだ修正はありません。</p>
        ) : (
          <ul className="edit-list">
            {editList.map((e) => (
              <li key={`${e.frame}-${e.key}`}>
                <button
                  type="button"
                  className="btn secondary small"
                  onClick={() => {
                    setIndex(e.frame);
                    setSelected(e.key);
                  }}
                >
                  #{e.frame} {LANDMARK_LABEL_JA[e.key]}
                </button>
                <span>{e.missing ? '欠測' : '位置修正'}</span>
                <button type="button" className="btn secondary small" onClick={() => dispatch({ type: 'editRevertPoint', cond, frame: e.frame, key: e.key })}>
                  戻す
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="muted">修正は表示中のフレームだけに反映され、前後のフレームへは自動で広がりません。前後のフレームも確認してください。</p>
      </div>
    </div>
  );
}

export function EditScreen({ state, dispatch, onNext, onGoPose }: { state: AppState; dispatch: React.Dispatch<Action>; onNext: () => void; onGoPose: () => void }) {
  const [cond, setCond] = useState<Condition>('comfortable');
  const t = state.trials[cond];
  const result = trialAnalysisFor(state, cond);
  return (
    <section className="screen">
      <h2>6. 骨格の確認・手動修正</h2>
      <div className="tabs" role="tablist">
        {CONDITIONS.map((c) => (
          <button key={c} type="button" role="tab" aria-selected={cond === c} className={`tab ${c} ${cond === c ? 'on' : ''}`} onClick={() => setCond(c)}>
            {CONDITION_LABEL[c]}
            {editCount(state.trials[c].edits) ? `（修正 ${editCount(state.trials[c].edits)}）` : ''}
          </button>
        ))}
      </div>
      <div className="card">
        <Segmented<LowConfidencePolicy>
          label="低信頼度（信頼度 0.5 未満）の自動推定点の扱い（両条件共通）"
          options={[
            { value: 'exclude', text: '欠測として除外（推奨）' },
            { value: 'use', text: 'そのまま使う' },
          ]}
          value={state.lowConfidencePolicy}
          onChange={(policy) => dispatch({ type: 'lowConfidencePolicy', policy })}
        />
        <p className="muted">除外した点は、画像で確認して「この位置で正しい」または位置を修正すると手動点として使われます。この設定は PDF に記録されます。</p>
      </div>
      {!state.side || !t.loaded || !t.pose || !poseIsCurrent(t) ? (
        <p className="msg error">
          {CONDITION_LABEL[cond]}の骨格推定が未実施、またはイベント変更により無効です。{' '}
          <button type="button" className="btn secondary small" onClick={onGoPose}>
            骨格推定へ戻る
          </button>
        </p>
      ) : (
        <>
          <EditPanel key={cond} cond={cond} side={state.side} state={state} dispatch={dispatch} />
          {result.analysis?.quality.messages.map((m) => (
            <p key={m} className="msg warn">
              {m}
            </p>
          ))}
        </>
      )}
      <div className="actions">
        <button type="button" className="btn primary" onClick={onNext}>
          次へ：結果比較
        </button>
      </div>
    </section>
  );
}

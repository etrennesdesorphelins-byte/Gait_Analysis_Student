// R05：E1〜E5 の区間を骨格推定。進捗・中止・再試行。推定結果は原データとして保持し、ここでは変更しない。
import { useCallback, useEffect, useRef, useState } from 'react';
import { FrameViewer, markerRadius, type OverlayDraw } from '../../components/FrameViewer';
import { Segmented } from '../../components/Segmented';
import { drawSkeleton } from '../../components/skeleton';
import { EVENT_LABEL_JA, validateEventOrder } from '../../domain/spatiotemporal';
import { EVENT_KEYS, type Condition, type Side } from '../../domain/types';
import { LANDMARK_LABEL_JA, sideOf } from '../../pose/landmarks';
import type { PoseDelegate, PoseModel } from '../../pose/poseEstimator';
import { poseQuality, type PointStatus } from '../../pose/quality';
import { runPose, type PoseProgress, type PoseSettings } from '../../pose/runPose';
import { CONDITION_LABEL, CONDITIONS, poseIsCurrent, poseRange, type Action, type AppState } from '../state';

const THRESHOLD = 0.5;
const STATUS_JA: Record<PointStatus | 'outside', string> = { ok: '良好', low: '低信頼度', missing: '欠損', outside: '区間外' };

function fmtSec(ms: number): string {
  return `${(ms / 1000).toFixed(1)} 秒`;
}

function PosePanel({
  cond,
  side,
  state,
  dispatch,
  onRunning,
}: {
  cond: Condition;
  side: Side;
  state: AppState;
  dispatch: React.Dispatch<Action>;
  onRunning: (running: boolean) => void;
}) {
  const t = state.trials[cond];
  const loaded = t.loaded!;
  const range = poseRange(t)!;
  const current = poseIsCurrent(t);
  const run = current ? t.pose : null;

  const [model, setModel] = useState<PoseModel>(t.pose?.settings.model ?? 'full');
  const [delegate, setDelegate] = useState<PoseDelegate>(t.pose?.settings.delegate ?? 'GPU');
  const [inputLongSide, setInputLongSide] = useState<number>(t.pose?.settings.inputLongSide ?? 960);
  const [progress, setProgress] = useState<PoseProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showSkeleton, setShowSkeleton] = useState(true);
  const [index, setIndex] = useState(range.first);
  const abortRef = useRef<AbortController | null>(null);

  // 画面を離れたら推定を中止する（途中結果は保存しない）
  useEffect(() => () => abortRef.current?.abort(), []);

  const start = async () => {
    if (t.pose && !confirm(current ? 'この条件の推定結果を破棄して推定し直します。よろしいですか？' : '以前の推定結果を破棄して推定します。よろしいですか？')) return;
    const settings: PoseSettings = { model, delegate, inputLongSide, threshold: THRESHOLD };
    const ac = new AbortController();
    abortRef.current = ac;
    setError(null);
    onRunning(true);
    try {
      dispatch({ type: 'poseClear', cond });
      const result = await runPose(loaded, range.first, range.last, settings, setProgress, ac.signal);
      dispatch({ type: 'poseDone', cond, run: result });
      setIndex(range.first);
    } catch (e) {
      const err = e as Error;
      setError(err.name === 'AbortError' ? '推定を中止しました。もう一度「推定を開始」を押すと最初からやり直します。' : `推定に失敗しました：${err.message}`);
    } finally {
      abortRef.current = null;
      setProgress(null);
      onRunning(false);
    }
  };

  const running = progress !== null;
  const q = run ? poseQuality(run.frames, run.first, run.settings.threshold, side, t.events) : null;

  const overlay: OverlayDraw = useCallback(
    (ctx, { width, height, zoom }) => {
      if (!run) return;
      const r = markerRadius(width, zoom);
      if (index < run.first || index > run.last) {
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.fillRect(0, height - r * 7, width, r * 7);
        ctx.fillStyle = '#ffffff';
        ctx.font = `bold ${r * 3.5}px sans-serif`;
        ctx.fillText('推定区間（E1〜E5）の外です', r * 2, height - r * 2);
        return;
      }
      const p = run.frames[index - run.first];
      if (!p) {
        ctx.fillStyle = 'rgba(180,0,0,0.6)';
        ctx.fillRect(0, height - r * 7, width, r * 7);
        ctx.fillStyle = '#ffffff';
        ctx.font = `bold ${r * 3.5}px sans-serif`;
        ctx.fillText('このフレームでは人物を検出できませんでした', r * 2, height - r * 2);
        return;
      }
      if (showSkeleton) drawSkeleton(ctx, p, { r, threshold: run.settings.threshold });
    },
    [run, index, showSkeleton],
  );

  const total = range.last - range.first + 1;
  return (
    <div className="work">
      <FrameViewer loaded={loaded} index={index} onIndex={setIndex} overlay={overlay} accent={cond === 'comfortable' ? '#1f5fbf' : '#c25e00'} />
      <div className="panel">
        <dl className="meta">
          <dt>推定区間</dt>
          <dd>
            E1 #{range.first} 〜 E5 #{range.last}（{total} 枚、間引きなし）
          </dd>
        </dl>
        {t.pose && !current && <p className="msg warn">イベント（E1・E5）が変更されたため、以前の推定結果は使えません。推定し直してください。</p>}

        <Segmented<PoseModel>
          label="モデル"
          options={[
            { value: 'full', text: 'Full（標準）' },
            { value: 'lite', text: 'Lite（軽量・高速）' },
          ]}
          value={model}
          onChange={setModel}
        />
        <Segmented<number>
          label="推定入力の大きさ"
          options={[
            { value: 960, text: '標準（長辺960px）' },
            { value: 640, text: '低メモリ（長辺640px）' },
          ]}
          value={inputLongSide}
          onChange={setInputLongSide}
        />
        <Segmented<PoseDelegate>
          label="処理方式"
          options={[
            { value: 'GPU', text: 'GPU（失敗時はCPU）' },
            { value: 'CPU', text: 'CPU' },
          ]}
          value={delegate}
          onChange={setDelegate}
        />
        <p className="muted">座標は元画像の画素に戻して保存します。動作が重い・途中で止まる場合は、Lite・低メモリ・CPU を試してください。</p>

        {running ? (
          <div className="pose-progress">
            <progress max={progress.total} value={progress.done} />
            <div>
              {progress.done} / {progress.total} 枚・経過 {fmtSec(progress.elapsedMs)}
              {progress.done > 0 && `・残り約 ${fmtSec((progress.elapsedMs / progress.done) * (progress.total - progress.done))}`}
            </div>
            <button type="button" className="btn danger" onClick={() => abortRef.current?.abort()}>
              中止
            </button>
          </div>
        ) : (
          <div className="actions start">
            <button type="button" className="btn primary" onClick={() => void start()}>
              {run ? '推定し直す' : error ? '再試行' : '推定を開始'}
            </button>
          </div>
        )}
        {error && <p className="msg error">{error}</p>}

        {run && q && (
          <>
            <label className="check">
              <input type="checkbox" checked={showSkeleton} onChange={(e) => setShowSkeleton(e.target.checked)} />
              <span>骨格を表示（右＝橙の丸・実線、左＝水色の四角・破線、中抜き＝低信頼度）</span>
            </label>
            <dl className="meta">
              <dt>結果</dt>
              <dd>
                {q.total} 枚・人物未検出 {q.noPerson} 枚
              </dd>
              <dt>処理</dt>
              <dd>
                {fmtSec(run.elapsedMs)}（{(run.elapsedMs / q.total).toFixed(0)} ms/枚）・{run.settings.model === 'full' ? 'Full' : 'Lite'}・{run.delegateUsed}
                {run.delegateUsed !== run.settings.delegate ? '（GPU 失敗のため CPU）' : ''}
              </dd>
            </dl>
            {q.noPerson > 0 && (
              <p className="msg warn">
                {q.noPerson === q.total
                  ? 'すべてのフレームで人物を検出できませんでした。全身（頭から足先まで）が写っているか、明るさ・背景を確認してください。'
                  : `人物を検出できないフレームが ${q.noPerson} 枚あります。該当フレームは手動修正するか欠測として扱います。`}
              </p>
            )}
            <h4>イベント時の足部</h4>
            <ul className="quality-list">
              {q.eventPoints.map((e) => (
                <li key={e.event} className={e.status === 'ok' ? '' : 'bad'}>
                  <button type="button" className="btn secondary small" onClick={() => setIndex(e.frameIndex)}>
                    E{EVENT_KEYS.indexOf(e.event) + 1} {EVENT_LABEL_JA[side][e.event]}
                  </button>
                  <span>
                    {LANDMARK_LABEL_JA[e.key]}：{STATUS_JA[e.status]}
                  </span>
                </li>
              ))}
            </ul>
            <h4>点ごとの低信頼度・欠損（{q.total} 枚中）</h4>
            <table className="quality">
              <thead>
                <tr>
                  <th>点</th>
                  <th>低信頼度</th>
                  <th>欠損</th>
                </tr>
              </thead>
              <tbody>
                {q.perLandmark.map((l) => (
                  <tr key={l.key} className={sideOf(l.key) === side ? 'ref' : ''}>
                    <td>
                      {LANDMARK_LABEL_JA[l.key]}
                      {sideOf(l.key) === side ? '（解析側）' : ''}
                    </td>
                    <td>{l.low}</td>
                    <td>{l.missing}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="muted">
              信頼度（visibility {run.settings.threshold} 未満を低信頼度）はモデルの目安で、実際の誤差を表しません。遮蔽・左右の入れ替わり・飛び値がないか、画像で確認してください。
            </p>
          </>
        )}
      </div>
    </div>
  );
}

export function PoseScreen({
  state,
  dispatch,
  onNext,
  onGoEvents,
  onRunning,
}: {
  state: AppState;
  dispatch: React.Dispatch<Action>;
  onNext: () => void;
  onGoEvents: () => void;
  onRunning: (running: boolean) => void;
}) {
  const [cond, setCond] = useState<Condition>('comfortable');
  const [running, setRunning] = useState(false);
  const t = state.trials[cond];
  const times = Object.fromEntries(EVENT_KEYS.map((k) => [k, t.events[k]?.captureSec ?? null]));
  const order = state.side ? validateEventOrder(times, state.side) : null;
  const eventsOk = !!order && order.complete && order.errors.length === 0 && !!poseRange(t);
  const setRun = (r: boolean) => {
    setRunning(r);
    onRunning(r);
  };
  return (
    <section className="screen">
      <h2>5. 骨格推定</h2>
      <div className="tabs" role="tablist">
        {CONDITIONS.map((c) => (
          <button
            key={c}
            type="button"
            role="tab"
            aria-selected={cond === c}
            className={`tab ${c} ${cond === c ? 'on' : ''}`}
            onClick={() => setCond(c)}
            disabled={running && cond !== c}
          >
            {CONDITION_LABEL[c]}
            {poseIsCurrent(state.trials[c]) ? ' ✓' : ''}
          </button>
        ))}
      </div>
      {!state.side || !t.loaded || t.loaded.blocking.length ? (
        <p className="msg error">先に「動画と解析側」で動画と解析側を設定してください。</p>
      ) : !eventsOk ? (
        <p className="msg error">
          {CONDITION_LABEL[cond]}の5イベントを正しい順序で設定してから推定します（推定区間は E1〜E5）。{' '}
          <button type="button" className="btn secondary small" onClick={onGoEvents}>
            イベント設定へ戻る
          </button>
        </p>
      ) : (
        <PosePanel key={cond} cond={cond} side={state.side} state={state} dispatch={dispatch} onRunning={setRun} />
      )}
      <div className="actions">
        <button type="button" className="btn primary" onClick={onNext} disabled={running}>
          次へ
        </button>
      </div>
    </section>
  );
}

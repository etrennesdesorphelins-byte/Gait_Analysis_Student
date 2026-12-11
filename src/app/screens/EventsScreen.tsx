// R04：学生による5イベントの手動設定・変更・取り消し。E1<E2<E3<E4<E5 を検証。自動判定はしない。
import { useState } from 'react';
import { FrameViewer, markerRadius, type OverlayDraw } from '../../components/FrameViewer';
import { frameRef } from '../../domain/frames';
import { computeSpatiotemporal, EVENT_LABEL_JA, validateEventOrder } from '../../domain/spatiotemporal';
import { EVENT_KEYS, type Condition, type EventKey, type Side } from '../../domain/types';
import { CONDITION_LABEL, CONDITIONS, type Action, type AppState } from '../state';

const ABBR: Record<EventKey, string> = { ic1: 'IC', contraTO: 'TO', contraIC: 'IC', to: 'TO', ic2: 'IC' };

function criteria(side: Side, key: EventKey): string {
  const ref = side === 'right' ? '右' : '左';
  const con = side === 'right' ? '左' : '右';
  return {
    ic1: `${ref}足が床に初めて接触したフレーム`,
    contraTO: `${con}足が完全に床から離れた最初のフレーム`,
    contraIC: `${con}足が床に初めて接触したフレーム`,
    to: `${ref}足が完全に床から離れた最初のフレーム`,
    ic2: `次に${ref}足が床に初めて接触したフレーム`,
  }[key];
}

const f3 = (v: number | null) => (v === null ? '—' : v.toFixed(3));
const f1 = (v: number | null) => (v === null ? '—' : v.toFixed(1));

function EventPanel({ cond, side, state, dispatch }: { cond: Condition; side: Side; state: AppState; dispatch: React.Dispatch<Action> }) {
  const t = state.trials[cond];
  const loaded = t.loaded!;
  const firstSet = EVENT_KEYS.map((k) => t.events[k]).find(Boolean);
  const [index, setIndex] = useState(firstSet?.index ?? 0);
  const times = Object.fromEntries(EVENT_KEYS.map((k) => [k, t.events[k]?.captureSec ?? null]));
  const order = validateEventOrder(times, side);
  const nextKey = EVENT_KEYS.find((k) => !t.events[k]);
  const st = order.complete && order.errors.length === 0 ? computeSpatiotemporal({ side, times, heelX: { A1: null, B3: null, A5: null }, mPerPx: null, heightM: null }) : null;

  const overlay: OverlayDraw = (ctx, { width, height, zoom }) => {
    const here = EVENT_KEYS.filter((k) => t.events[k]?.index === index);
    if (!here.length) return;
    const r = markerRadius(width, zoom);
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(0, height - r * 7, width, r * 7);
    ctx.fillStyle = '#ffd400';
    ctx.font = `bold ${r * 4}px sans-serif`;
    ctx.fillText(here.map((k) => `E${EVENT_KEYS.indexOf(k) + 1} ${EVENT_LABEL_JA[side][k]}`).join('　'), r * 2, height - r * 2);
  };

  return (
    <div className="work">
      <FrameViewer loaded={loaded} index={index} onIndex={setIndex} overlay={overlay} accent={cond === 'comfortable' ? '#1f5fbf' : '#c25e00'} />
      <div className="panel">
        <ul className="event-list">
          {EVENT_KEYS.map((k, i) => {
            const f = t.events[k];
            return (
              <li key={k} className={`${k === nextKey ? 'next' : ''} ${f && f.index === index ? 'here' : ''}`}>
                <div className="event-head">
                  <strong>
                    E{i + 1} {EVENT_LABEL_JA[side][k]}（{ABBR[k]}）
                  </strong>
                  <span className="muted">{criteria(side, k)}</span>
                </div>
                <div className="event-value">{f ? `#${f.index}・${f.captureSec.toFixed(3)} s` : '未設定'}</div>
                <div className="event-actions">
                  <button type="button" className="btn small" onClick={() => dispatch({ type: 'event', cond, key: k, frame: frameRef(loaded.video, index) })}>
                    {f ? 'この画像に変更' : 'この画像に設定'}
                  </button>
                  {f && (
                    <>
                      <button type="button" className="btn secondary small" onClick={() => setIndex(f.index)}>
                        表示
                      </button>
                      <button type="button" className="btn secondary small" onClick={() => dispatch({ type: 'event', cond, key: k, frame: null })}>
                        取消
                      </button>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
        {order.errors
          .filter((e) => !e.startsWith('未設定'))
          .map((e) => (
            <p key={e} className="msg error">
              {e}
            </p>
          ))}
        {st && (
          <dl className="meta">
            <dt>歩行周期</dt>
            <dd>{f3(st.cycleTimeSec)} s</dd>
            <dt>歩行率</dt>
            <dd>{f1(st.cadenceStepsPerMin)} 歩/分</dd>
            <dt>立脚 / 遊脚</dt>
            <dd>
              {f1(st.pct.stance)} / {f1(st.pct.swing)} %
            </dd>
            <dt>両脚支持（合計）</dt>
            <dd>{f1(st.pct.doubleSupportTotal)} %</dd>
          </dl>
        )}
        <p className="muted">通常の歩行でない・足部が判別できない動画は、撮り直してください。</p>
      </div>
    </div>
  );
}

export function EventsScreen({ state, dispatch, onNext, onGoVideo }: { state: AppState; dispatch: React.Dispatch<Action>; onNext: () => void; onGoVideo: () => void }) {
  const [cond, setCond] = useState<Condition>('comfortable');
  const t = state.trials[cond];
  return (
    <section className="screen">
      <h2>4. 歩行イベントの設定（1周期）</h2>
      <div className="tabs" role="tablist">
        {CONDITIONS.map((c) => (
          <button key={c} type="button" role="tab" aria-selected={cond === c} className={`tab ${c} ${cond === c ? 'on' : ''}`} onClick={() => setCond(c)}>
            {CONDITION_LABEL[c]}
          </button>
        ))}
      </div>
      {!state.side ? (
        <p className="msg error">
          先に「動画と解析側」で解析する側（右・左）を選んでください。{' '}
          <button type="button" className="btn secondary small" onClick={onGoVideo}>
            動画と解析側へ戻る
          </button>
        </p>
      ) : !t.loaded ? (
        <p className="msg error">{CONDITION_LABEL[cond]}の動画が未選択です。</p>
      ) : t.loaded.blocking.length ? (
        <p className="msg error">この動画は時刻情報に問題があるため解析できません。通常撮影の動画で撮り直してください。</p>
      ) : (
        <EventPanel key={cond} cond={cond} side={state.side} state={state} dispatch={dispatch} />
      )}
      <div className="actions">
        <button type="button" className="btn primary" onClick={onNext}>
          次へ
        </button>
      </div>
    </section>
  );
}

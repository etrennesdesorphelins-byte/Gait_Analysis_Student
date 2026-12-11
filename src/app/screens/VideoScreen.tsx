// R02：2条件の動画選択、解析側（両条件共通）・進行方向。
import { useEffect, useRef } from 'react';
import { loadVideoFile, VideoLoadError, type LoadedVideo } from '../../video/loadVideo';
import type { Condition, Direction, Side } from '../../domain/types';
import { CONDITION_LABEL, CONDITIONS, trialProgress, type Action, type AppState } from '../state';
import { Segmented } from '../../components/Segmented';

function Thumb({ loaded }: { loaded: LoadedVideo }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let alive = true;
    const mid = Math.floor(loaded.video.frames.length / 2);
    loaded.cache
      .get(mid)
      .then((bmp) => {
        const c = ref.current;
        if (!alive || !c) return;
        const w = 480;
        c.width = w;
        c.height = Math.round((w * bmp.height) / bmp.width);
        c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [loaded]);
  return <canvas ref={ref} className="thumb" aria-label="動画の中央フレーム" />;
}

function fmt(n: number | null | undefined, d: number): string {
  return n === null || n === undefined || !Number.isFinite(n) ? '—' : n.toFixed(d);
}

function TrialCard({ cond, state, dispatch }: { cond: Condition; state: AppState; dispatch: React.Dispatch<Action> }) {
  const t = state.trials[cond];
  const v = t.loaded;
  const hasWork = Object.keys(t.events).length > 0 || !!t.calibration;

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    if (hasWork && !confirm(`${CONDITION_LABEL[cond]}の動画を差し替えると、設定済みのイベントと距離補正が消去されます。続けますか？`)) return;
    dispatch({ type: 'videoLoading', cond });
    try {
      const loaded = await loadVideoFile(file);
      dispatch({ type: 'videoLoaded', cond, loaded });
    } catch (e) {
      dispatch({ type: 'videoError', cond, error: e instanceof VideoLoadError ? e.message : `読み込みに失敗しました：${(e as Error).message}` });
    }
  };

  return (
    <div className={`card trial trial-${cond}`}>
      <h3>
        <span className={`cond-badge ${cond}`}>{CONDITION_LABEL[cond]}</span>
      </h3>
      <label className="btn secondary file-btn">
        {v ? '動画を選び直す' : '動画を選択'}
        <input type="file" accept="video/mp4,video/quicktime,video/*" onChange={(e) => void onFile(e.target.files?.[0])} onClick={(e) => ((e.target as HTMLInputElement).value = '')} />
      </label>
      {t.loading && <p className="msg">読み込み中…</p>}
      {t.error && <p className="msg error">{t.error}</p>}
      {v && (
        <>
          <Thumb loaded={v} />
          <dl className="meta">
            <dt>画像</dt>
            <dd>
              {v.video.width}×{v.video.height}
              {v.video.rotation ? `（回転 ${v.video.rotation}°を補正）` : ''}
            </dd>
            <dt>フレーム</dt>
            <dd>
              {v.video.frames.length}枚・約{fmt(v.video.timing.estimatedFps, 1)} fps・{fmt(v.video.durationSec, 1)} 秒
            </dd>
            <dt>形式</dt>
            <dd>{v.video.codec}</dd>
          </dl>
          {v.blocking.map((m) => (
            <p key={m} className="msg error">
              解析できません：{m}
            </p>
          ))}
          {v.warnings.map((m) => (
            <p key={m} className="msg warn">
              {m}
            </p>
          ))}
          {v.video.durationSec > 30 && <p className="msg warn">動画が長めです（推奨5〜15秒）。メモリ不足を避けるため短く撮り直すことを推奨します。</p>}
          {v.video.mirrored && (
            <label className="check">
              <input type="checkbox" checked={t.mirrorConfirmed} onChange={(e) => dispatch({ type: 'mirrorConfirmed', cond, value: e.target.checked })} />
              <span>左右反転（ミラー）動画です。映っている左右と実際の左右を確認しました。</span>
            </label>
          )}
          <Segmented<Direction>
            label="歩行の向き（画面上）"
            options={[
              { value: 1, text: '左 → 右' },
              { value: -1, text: '右 → 左' },
            ]}
            value={t.direction}
            onChange={(d) => dispatch({ type: 'direction', cond, direction: d })}
          />
        </>
      )}
    </div>
  );
}

export function VideoScreen({ state, dispatch, onNext }: { state: AppState; dispatch: React.Dispatch<Action>; onNext: () => void }) {
  const a = state.trials.comfortable.loaded?.video;
  const b = state.trials.slow.loaded?.video;
  const sideChange = (side: Side) => {
    const any = CONDITIONS.some((c) => Object.keys(state.trials[c].events).length > 0);
    if (state.side && state.side !== side && any && !confirm('解析側を変えると、両条件の設定済みイベントが消去されます。続けますか？')) return;
    dispatch({ type: 'side', side });
  };
  const missing: string[] = [];
  if (!state.side) missing.push('解析する側（右・左）が未選択です。');
  for (const c of CONDITIONS) {
    const t = state.trials[c];
    if (!t.loaded) missing.push(`${CONDITION_LABEL[c]}の動画が未選択です。`);
    else if (!trialProgress(state, c).video) missing.push(`${CONDITION_LABEL[c]}の動画は解析できない状態です（上のメッセージを確認）。`);
    else if (!t.direction) missing.push(`${CONDITION_LABEL[c]}の歩行の向きが未選択です。`);
  }
  return (
    <section className="screen">
      <h2>2. 動画と解析側</h2>
      <div className="card">
        <Segmented<Side>
          label="解析する側（両条件で共通）"
          options={[
            { value: 'right', text: '右' },
            { value: 'left', text: '左' },
          ]}
          value={state.side}
          onChange={sideChange}
        />
        {!state.side && <p className="msg warn">解析する側（右・左）を選んでください。</p>}
        <p className="muted">カメラに近い側の脚が見やすく、遮蔽が少なくなります。</p>
      </div>
      <div className="trial-grid">
        {CONDITIONS.map((c) => (
          <TrialCard key={c} cond={c} state={state} dispatch={dispatch} />
        ))}
      </div>
      {a && b && (a.width !== b.width || a.height !== b.height) && (
        <p className="msg warn">
          2つの動画の解像度が異なります（{a.width}×{a.height} と {b.width}×{b.height}）。同じ設定で撮影したか確認してください。
        </p>
      )}
      {missing.length > 0 && (
        <ul className="msg warn todo">
          {missing.map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      )}
      <div className="actions">
        <button type="button" className="btn primary" onClick={onNext}>
          次へ：距離補正
        </button>
      </div>
    </section>
  );
}

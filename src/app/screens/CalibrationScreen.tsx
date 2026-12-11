// R03：快適速度の立脚中期で頭頂と床をタップし、k = 身長 / 画像上の鉛直距離（m/px）を求める。
import { useCallback, useState } from 'react';
import { FrameViewer, markerRadius, type OverlayDraw } from '../../components/FrameViewer';
import { frameRef } from '../../domain/frames';
import type { Condition } from '../../domain/types';
import { CONDITION_LABEL, parseHeight, resolveCalibration, type Action, type AppState } from '../state';

const COND_COLOR: Record<Condition, string> = { comfortable: '#1f5fbf', slow: '#c25e00' };

function CalibrationPanel({ cond, state, dispatch }: { cond: Condition; state: AppState; dispatch: React.Dispatch<Action> }) {
  const t = state.trials[cond];
  const loaded = t.loaded!;
  const cal = t.calibration;
  const [index, setIndex] = useState(cal?.frame.index ?? Math.floor(loaded.video.frames.length / 2));
  const [target, setTarget] = useState<'top' | 'floor'>('top');
  const atCalFrame = !!cal && cal.frame.index === index;
  const resolved = resolveCalibration(state, cond);

  const overlay: OverlayDraw = useCallback(
    (ctx, { width, zoom }) => {
      if (!cal || cal.frame.index !== index) return;
      const r = markerRadius(width, zoom);
      ctx.lineWidth = r / 2.5;
      if (cal.top && cal.floor) {
        ctx.strokeStyle = '#ffd400';
        ctx.setLineDash([r * 1.5, r]);
        ctx.beginPath();
        ctx.moveTo(cal.top[0], cal.top[1]);
        ctx.lineTo(cal.top[0], cal.floor[1]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      for (const [p, label, color] of [
        [cal.top, '頭頂', '#ff3b30'],
        [cal.floor, '床', '#00c853'],
      ] as const) {
        if (!p) continue;
        ctx.strokeStyle = color;
        ctx.beginPath();
        ctx.moveTo(p[0] - r * 3, p[1]);
        ctx.lineTo(p[0] + r * 3, p[1]);
        ctx.moveTo(p[0], p[1] - r * 3);
        ctx.lineTo(p[0], p[1] + r * 3);
        ctx.stroke();
        ctx.fillStyle = color;
        ctx.font = `bold ${r * 3}px sans-serif`;
        ctx.fillText(label, p[0] + r * 3.5, p[1] - r);
      }
    },
    [cal, index],
  );

  const onTap = atCalFrame
    ? (x: number, y: number) => {
        dispatch({ type: 'calibrationPoint', cond, which: target, point: [x, y] });
        if (target === 'top') setTarget('floor');
      }
    : undefined;

  return (
    <div className="work">
      <FrameViewer
        loaded={loaded}
        index={index}
        onIndex={setIndex}
        overlay={overlay}
        onTap={onTap}
        tapHint={target === 'top' ? '頭頂をタップ' : '頭頂の真下の床をタップ'}
        accent={COND_COLOR[cond]}
      />
      <div className="panel">
        <ol className="steps-inline">
          <li>立脚中期（片脚で支え、反対の足が支持脚の横を通過する頃）のフレームを表示します。</li>
          <li>
            <button type="button" className="btn" onClick={() => dispatch({ type: 'calibrationFrame', cond, frame: frameRef(loaded.video, index) })}>
              このフレームで補正する
            </button>
          </li>
          <li>拡大して、頭頂 → 頭頂の真下の床 の順にタップします。</li>
        </ol>
        {cal && !atCalFrame && (
          <p className="msg warn">
            補正フレームは #{cal.frame.index} です。{' '}
            <button type="button" className="btn secondary small" onClick={() => setIndex(cal.frame.index)}>
              補正フレームへ戻る
            </button>
          </p>
        )}
        {atCalFrame && (
          <div className="segmented" role="group" aria-label="次にタップする点">
            {(['top', 'floor'] as const).map((w) => (
              <label key={w} className={target === w ? 'on' : ''}>
                <input type="radio" checked={target === w} onChange={() => setTarget(w)} />
                {w === 'top' ? `頭頂${cal?.top ? '（指定済）' : ''}` : `床${cal?.floor ? '（指定済）' : ''}`}
              </label>
            ))}
          </div>
        )}
        <dl className="meta">
          <dt>補正フレーム</dt>
          <dd>{cal ? `#${cal.frame.index}（${cal.frame.captureSec.toFixed(3)} s）` : '未選択'}</dd>
          <dt>画像上の身長</dt>
          <dd>{resolved.check?.heightPx ? `${resolved.check.heightPx.toFixed(1)} px` : '—'}</dd>
          <dt>係数 k</dt>
          <dd>{resolved.mPerPx ? `${resolved.mPerPx.toFixed(6)} m/px` : '—'}</dd>
        </dl>
        {resolved.messages.map((m) => (
          <p key={m} className={`msg ${resolved.check?.errors.includes(m) ? 'error' : 'warn'}`}>
            {m}
          </p>
        ))}
      </div>
    </div>
  );
}

export function CalibrationScreen({ state, dispatch, onNext }: { state: AppState; dispatch: React.Dispatch<Action>; onNext: () => void }) {
  const height = parseHeight(state.student.heightText).value;
  const comfortable = state.trials.comfortable.loaded;
  const slow = state.trials.slow.loaded;
  const slowResolved = resolveCalibration(state, 'slow');
  return (
    <section className="screen">
      <h2>3. 身長による距離補正</h2>
      <p className="muted">
        立脚中期の身体の高さを身長（{height ? `${height} m` : '未入力'}）と仮定する簡易推定です。姿勢・靴・遠近法の影響を受けるため、距離と速度は「推定値」です。床が傾いて写っている場合は撮り直してください。
      </p>
      {!height && <p className="msg error">先に学生情報で身長を入力してください。</p>}
      {!comfortable ? (
        <p className="msg error">快適速度の動画が未選択です。</p>
      ) : (
        <div className="card">
          <h3>
            <span className="cond-badge comfortable">{CONDITION_LABEL.comfortable}</span> 立脚中期で補正
          </h3>
          <CalibrationPanel cond="comfortable" state={state} dispatch={dispatch} />
        </div>
      )}

      <div className="card">
        <h3>
          <span className="cond-badge slow">{CONDITION_LABEL.slow}</span> の補正
        </h3>
        <fieldset className="segmented">
          <legend>補正の方法</legend>
          <label className={state.slowCalibrationMode === 'shared' ? 'on' : ''}>
            <input type="radio" checked={state.slowCalibrationMode === 'shared'} onChange={() => dispatch({ type: 'slowCalibrationMode', mode: 'shared' })} />
            快適速度の係数を共通に使う（原則）
          </label>
          <label className={state.slowCalibrationMode === 'individual' ? 'on' : ''}>
            <input type="radio" checked={state.slowCalibrationMode === 'individual'} onChange={() => dispatch({ type: 'slowCalibrationMode', mode: 'individual' })} />
            低速度の動画で個別に補正する
          </label>
        </fieldset>
        {state.slowCalibrationMode === 'shared' ? (
          <>
            <label className="check">
              <input type="checkbox" checked={state.sameSetupConfirmed} onChange={(e) => dispatch({ type: 'sameSetupConfirmed', value: e.target.checked })} />
              <span>2本の動画は、同じカメラ位置・高さ・倍率・切り抜き・歩行線で撮影しました。</span>
            </label>
            <dl className="meta">
              <dt>低速度の係数 k</dt>
              <dd>{slowResolved.mPerPx ? `${slowResolved.mPerPx.toFixed(6)} m/px（共通）` : '—'}</dd>
            </dl>
            {slowResolved.messages.map((m) => (
              <p key={m} className="msg warn">
                {m}
              </p>
            ))}
          </>
        ) : slow ? (
          <>
            <p className="msg warn">個別補正では、2条件の距離の比較に補正の違いが含まれます。この選択はPDFに記録されます。</p>
            <CalibrationPanel cond="slow" state={state} dispatch={dispatch} />
          </>
        ) : (
          <p className="msg error">低速度の動画が未選択です。</p>
        )}
      </div>

      <div className="actions">
        <button type="button" className="btn primary" onClick={onNext}>
          次へ：歩行イベント
        </button>
      </div>
    </section>
  );
}

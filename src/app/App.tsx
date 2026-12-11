// 画面遷移（要件 §3）：学生情報 → 動画・解析側 → 距離補正 → イベント → 骨格推定 → 修正 → 結果 → 出力。
import { useEffect, useReducer, useRef, useState } from 'react';
import { CalibrationScreen } from './screens/CalibrationScreen';
import { EditScreen } from './screens/EditScreen';
import { EventsScreen } from './screens/EventsScreen';
import { ExportScreen } from './screens/ExportScreen';
import { PoseScreen } from './screens/PoseScreen';
import { ResultsScreen } from './screens/ResultsScreen';
import { StudentScreen } from './screens/StudentScreen';
import { VideoScreen } from './screens/VideoScreen';
import { CONDITION_LABEL, CONDITIONS, hasAnyData, initialState, reducer, trialProgress, validateStudent } from './state';

type ScreenId = 'student' | 'video' | 'calibration' | 'events' | 'pose' | 'edit' | 'results' | 'export';

const SCREENS: { id: ScreenId; label: string; ready: boolean }[] = [
  { id: 'student', label: '学生情報', ready: true },
  { id: 'video', label: '動画・解析側', ready: true },
  { id: 'calibration', label: '距離補正', ready: true },
  { id: 'events', label: 'イベント', ready: true },
  { id: 'pose', label: '骨格推定', ready: true },
  { id: 'edit', label: '手動修正', ready: true },
  { id: 'results', label: '結果比較', ready: true },
  { id: 'export', label: 'PDF・保存', ready: true },
];

const base = import.meta.env.BASE_URL;

export function App() {
  const [state, dispatch] = useReducer(reducer, undefined, initialState);
  // 自動試験専用（VITE_E2E=1 でビルドした場合のみ）。人物のいない合成動画に骨格データを注入するために使う
  const stateRef = useRef(state);
  stateRef.current = state;
  useEffect(() => {
    if (import.meta.env.VITE_E2E !== '1') return;
    (window as unknown as { __gaitE2E: unknown }).__gaitE2E = { dispatch, getState: () => stateRef.current };
  }, []);
  const [screen, setScreen] = useState<ScreenId>('student');
  const [busy, setBusy] = useState(false);

  // タブ終了・再読み込み時の注意（作業データは保存されない：要件 §11）
  useEffect(() => {
    if (!hasAnyData(state)) return;
    const h = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [state]);

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [screen]);

  const next = (id: ScreenId) => () => setScreen(id);
  const studentOk = validateStudent(state.student).ok;

  const clearAll = () => {
    if (!confirm('入力・動画・設定をすべて消去します。保存していない内容は戻せません。よろしいですか？\n（端末に保存済みのファイルはこの操作では消えません）')) return;
    dispatch({ type: 'reset' });
    setScreen('student');
  };

  return (
    <div className="app">
      <header className="app-header">
        <div className="title">
          <strong>歩行動作分析 学習支援</strong>
          <span className="badge">開発版</span>
        </div>
        <div className="progress" aria-label="進捗">
          <span className={`chip ${studentOk ? 'done' : ''}`}>学生情報{studentOk ? ' ✓' : ''}</span>
          {CONDITIONS.map((c) => {
            const p = trialProgress(state, c);
            const items = [
              ['動画', p.video && p.direction],
              ['補正', p.calibration],
              ['イベント', p.events],
              ['推定', p.pose],
            ] as const;
            return (
              <span key={c} className={`chip cond ${c}`}>
                {CONDITION_LABEL[c]}：{items.map(([l, ok]) => `${l}${ok ? '✓' : '・'}`).join(' ')}
              </span>
            );
          })}
        </div>
        <button type="button" className="btn danger small" onClick={clearAll} disabled={busy}>
          全消去
        </button>
      </header>

      <nav className="stepper" aria-label="手順">
        {SCREENS.map((s, i) => (
          <button key={s.id} type="button" className={`step ${screen === s.id ? 'on' : ''}`} disabled={!s.ready || busy} onClick={() => setScreen(s.id)} aria-current={screen === s.id ? 'step' : undefined}>
            <span className="num">{i + 1}</span>
            {s.label}
            {!s.ready && <span className="soon">準備中</span>}
          </button>
        ))}
      </nav>

      <main className="main">
        {screen === 'student' && <StudentScreen state={state} dispatch={dispatch} onNext={next('video')} />}
        {screen === 'video' && <VideoScreen state={state} dispatch={dispatch} onNext={next('calibration')} />}
        {screen === 'calibration' && <CalibrationScreen state={state} dispatch={dispatch} onNext={next('events')} />}
        {screen === 'events' && <EventsScreen state={state} dispatch={dispatch} onNext={next('pose')} onGoVideo={() => setScreen('video')} />}
        {screen === 'pose' && (
          <PoseScreen state={state} dispatch={dispatch} onNext={next('edit')} onGoEvents={() => setScreen('events')} onRunning={setBusy} />
        )}
        {screen === 'edit' && <EditScreen state={state} dispatch={dispatch} onNext={next('results')} onGoPose={() => setScreen('pose')} />}
        {screen === 'results' && <ResultsScreen state={state} onNext={next('export')} onGoEdit={() => setScreen('edit')} />}
        {screen === 'export' && <ExportScreen state={state} onRunning={setBusy} />}
      </main>

      <footer className="app-footer">
        <p>動画・氏名・解析結果はこの端末内でのみ処理され、外部へ送信されません。作業中のデータは保存されません。</p>
        <p className="muted">
          開発者向け技術検証：<a href={`${base}spikes/video.html`}>動画</a>・<a href={`${base}spikes/pose.html`}>骨格推定</a>・<a href={`${base}spikes/pdf.html`}>PDF</a>
        </p>
      </footer>
    </div>
  );
}

// アプリ状態（要件 §3：2条件の進捗を独立表示、上流変更時は依存結果を無効化）。
// 自動永続保存はしない（要件 §11）：状態はメモリのみ。
import { computeCalibration, scaleCalibration, type CalibrationCheck } from '../domain/calibration';
import type { Condition, Direction, EventKey, FrameRef, Side } from '../domain/types';
import { disposeVideo, type LoadedVideo } from '../video/loadVideo';
import type { PoseRun } from '../pose/runPose';
import type { LandmarkKey } from '../pose/landmarks';

export const CONDITIONS: readonly Condition[] = ['comfortable', 'slow'];
export const CONDITION_LABEL: Record<Condition, string> = { comfortable: '快適速度', slow: '低速度' };

export interface StudentInfo {
  id: string;
  name: string;
  heightText: string;
  consent: boolean;
}

export interface CalibrationInput {
  frame: FrameRef;
  top: [number, number] | null;
  floor: [number, number] | null;
}

export interface TrialState {
  loaded: LoadedVideo | null;
  loading: boolean;
  error: string | null;
  direction: Direction | null;
  /** ミラー動画の左右確認 */
  mirrorConfirmed: boolean;
  events: Partial<Record<EventKey, FrameRef>>;
  /** この動画上で指定した身長補正（快適速度は必須、低速度は個別補正時のみ） */
  calibration: CalibrationInput | null;
  /** 骨格推定の原データ（不変）。推定区間が現在の E1〜E5 と異なる場合は再推定が必要 */
  pose: PoseRun | null;
  /** 手動修正（原推定とは別管理：要件 §7）。推定をやり直すと破棄 */
  edits: EditMap;
  undo: EditMap[];
  redo: EditMap[];
}

/** 手動で指定した点。null は「学生が欠測と判断」 */
export type ManualPoint = { xPx: number; yPx: number } | null;
/** フレーム番号 → 点 → 手動点 */
export type EditMap = Readonly<Record<number, Readonly<Partial<Record<LandmarkKey, ManualPoint>>>>>;

/** 低信頼度の自動推定点の扱い（設定として記録し PDF に記載） */
export type LowConfidencePolicy = 'exclude' | 'use';

const HISTORY_LIMIT = 200;

export type SlowCalibrationMode = 'shared' | 'individual';

export interface AppState {
  /** 端末内の乱数 ID（認証用途には使わない） */
  analysisId: string;
  lowConfidencePolicy: LowConfidencePolicy;
  student: StudentInfo;
  side: Side | null;
  trials: Record<Condition, TrialState>;
  slowCalibrationMode: SlowCalibrationMode;
  /** 学生が「低速度も同じ撮影条件」と確認した */
  sameSetupConfirmed: boolean;
}

const emptyTrial = (): TrialState => ({
  loaded: null,
  loading: false,
  error: null,
  direction: null,
  mirrorConfirmed: false,
  events: {},
  calibration: null,
  pose: null,
  edits: {},
  undo: [],
  redo: [],
});

function newAnalysisId(): string {
  const b = new Uint8Array(6);
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase();
}

export const initialState = (): AppState => ({
  analysisId: newAnalysisId(),
  lowConfidencePolicy: 'exclude',
  student: { id: '', name: '', heightText: '', consent: false },
  side: null,
  trials: { comfortable: emptyTrial(), slow: emptyTrial() },
  slowCalibrationMode: 'shared',
  sameSetupConfirmed: false,
});

export type Action =
  | { type: 'student'; patch: Partial<StudentInfo> }
  | { type: 'side'; side: Side }
  | { type: 'videoLoading'; cond: Condition }
  | { type: 'videoLoaded'; cond: Condition; loaded: LoadedVideo }
  | { type: 'videoError'; cond: Condition; error: string }
  | { type: 'videoClear'; cond: Condition }
  | { type: 'direction'; cond: Condition; direction: Direction }
  | { type: 'mirrorConfirmed'; cond: Condition; value: boolean }
  | { type: 'event'; cond: Condition; key: EventKey; frame: FrameRef | null }
  | { type: 'calibrationFrame'; cond: Condition; frame: FrameRef }
  | { type: 'calibrationPoint'; cond: Condition; which: 'top' | 'floor'; point: [number, number] | null }
  | { type: 'slowCalibrationMode'; mode: SlowCalibrationMode }
  | { type: 'sameSetupConfirmed'; value: boolean }
  | { type: 'poseDone'; cond: Condition; run: PoseRun }
  | { type: 'poseClear'; cond: Condition }
  | { type: 'editPoint'; cond: Condition; frame: number; key: LandmarkKey; point: ManualPoint }
  | { type: 'editPoints'; cond: Condition; frame: number; points: Partial<Record<LandmarkKey, ManualPoint>> }
  | { type: 'editRevertPoint'; cond: Condition; frame: number; key: LandmarkKey }
  | { type: 'editRevertFrame'; cond: Condition; frame: number }
  | { type: 'editRevertAll'; cond: Condition }
  | { type: 'editUndo'; cond: Condition }
  | { type: 'editRedo'; cond: Condition }
  | { type: 'lowConfidencePolicy'; policy: LowConfidencePolicy }
  | { type: 'reset' };

function patchTrial(s: AppState, cond: Condition, patch: Partial<TrialState>): AppState {
  return { ...s, trials: { ...s.trials, [cond]: { ...s.trials[cond], ...patch } } };
}

function withFrame(e: EditMap, frame: number, points: Partial<Record<LandmarkKey, ManualPoint>>): EditMap {
  const out: Record<number, Partial<Record<LandmarkKey, ManualPoint>>> = { ...e };
  if (Object.keys(points).length === 0) delete out[frame];
  else out[frame] = points;
  return out;
}

function setPoints(e: EditMap, frame: number, points: Partial<Record<LandmarkKey, ManualPoint>>): EditMap {
  return withFrame(e, frame, { ...(e[frame] ?? {}), ...points });
}

/** 修正を確定し、履歴に積む（Redo は破棄） */
function commitEdits(s: AppState, cond: Condition, edits: EditMap): AppState {
  const t = s.trials[cond];
  return patchTrial(s, cond, { edits, undo: [...t.undo, t.edits].slice(-HISTORY_LIMIT), redo: [] });
}

/** 修正された点の数 */
export function editCount(e: EditMap): number {
  return Object.values(e).reduce((n, f) => n + Object.keys(f).length, 0);
}

export function reducer(s: AppState, a: Action): AppState {
  switch (a.type) {
    case 'student':
      return { ...s, student: { ...s.student, ...a.patch } };
    case 'side':
      // 基準側が変わるとイベントの意味（E1=基準側初期接地 等）が変わるため両条件のイベントを破棄
      if (s.side === a.side) return s;
      return {
        ...s,
        side: a.side,
        trials: {
          comfortable: { ...s.trials.comfortable, events: {}, pose: null, edits: {}, undo: [], redo: [] },
          slow: { ...s.trials.slow, events: {}, pose: null, edits: {}, undo: [], redo: [] },
        },
      };
    case 'videoLoading':
      return patchTrial(s, a.cond, { loading: true, error: null });
    case 'videoLoaded':
      disposeVideo(s.trials[a.cond].loaded);
      // 動画の差し替えはその条件の依存結果（イベント・補正）をすべて無効化
      return {
        ...patchTrial(s, a.cond, { ...emptyTrial(), loaded: a.loaded, direction: s.trials[a.cond].direction }),
        sameSetupConfirmed: false,
      };
    case 'videoError':
      return patchTrial(s, a.cond, { loading: false, error: a.error });
    case 'videoClear':
      disposeVideo(s.trials[a.cond].loaded);
      return { ...patchTrial(s, a.cond, emptyTrial()), sameSetupConfirmed: false };
    case 'direction':
      return patchTrial(s, a.cond, { direction: a.direction });
    case 'mirrorConfirmed':
      return patchTrial(s, a.cond, { mirrorConfirmed: a.value });
    case 'event': {
      const events = { ...s.trials[a.cond].events };
      if (a.frame) events[a.key] = a.frame;
      else delete events[a.key];
      return patchTrial(s, a.cond, { events });
    }
    case 'calibrationFrame':
      return patchTrial(s, a.cond, { calibration: { frame: a.frame, top: null, floor: null } });
    case 'calibrationPoint': {
      const c = s.trials[a.cond].calibration;
      if (!c) return s;
      return patchTrial(s, a.cond, { calibration: { ...c, [a.which]: a.point } });
    }
    case 'slowCalibrationMode':
      return { ...s, slowCalibrationMode: a.mode };
    case 'sameSetupConfirmed':
      return { ...s, sameSetupConfirmed: a.value };
    case 'poseDone':
      return patchTrial(s, a.cond, { pose: a.run, edits: {}, undo: [], redo: [] });
    case 'poseClear':
      return patchTrial(s, a.cond, { pose: null, edits: {}, undo: [], redo: [] });
    case 'editPoint':
      return commitEdits(s, a.cond, setPoints(s.trials[a.cond].edits, a.frame, { [a.key]: a.point }));
    case 'editPoints':
      return commitEdits(s, a.cond, setPoints(s.trials[a.cond].edits, a.frame, a.points));
    case 'editRevertPoint': {
      const e = s.trials[a.cond].edits;
      const f = e[a.frame];
      if (!f || !(a.key in f)) return s;
      const rest = { ...f };
      delete rest[a.key];
      return commitEdits(s, a.cond, withFrame(e, a.frame, rest));
    }
    case 'editRevertFrame': {
      const e = s.trials[a.cond].edits;
      if (!e[a.frame]) return s;
      return commitEdits(s, a.cond, withFrame(e, a.frame, {}));
    }
    case 'editRevertAll':
      if (Object.keys(s.trials[a.cond].edits).length === 0) return s;
      return commitEdits(s, a.cond, {});
    case 'editUndo': {
      const t = s.trials[a.cond];
      const prev = t.undo.at(-1);
      if (!prev) return s;
      return patchTrial(s, a.cond, { edits: prev, undo: t.undo.slice(0, -1), redo: [...t.redo, t.edits] });
    }
    case 'editRedo': {
      const t = s.trials[a.cond];
      const next = t.redo.at(-1);
      if (!next) return s;
      return patchTrial(s, a.cond, { edits: next, redo: t.redo.slice(0, -1), undo: [...t.undo, t.edits] });
    }
    case 'lowConfidencePolicy':
      return { ...s, lowConfidencePolicy: a.policy };
    case 'reset':
      for (const c of CONDITIONS) disposeVideo(s.trials[c].loaded);
      return initialState();
  }
}

// ---------- 派生値 ----------

export interface HeightParse {
  value: number | null;
  error: string | null;
  warning: string | null;
}

export function parseHeight(text: string): HeightParse {
  const t = text.trim().replace(/[０-９．]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  if (!t) return { value: null, error: '身長（m）を入力してください。', warning: null };
  if (!/^\d+(\.\d+)?$/.test(t)) return { value: null, error: '身長は数値（例：1.70）で入力してください。', warning: null };
  const v = Number(t);
  if (!(v > 0)) return { value: null, error: '身長は正の数で入力してください。', warning: null };
  if (v > 3) return { value: null, error: `${v} は m 単位として大きすぎます。cm ではなく m で入力してください（例：1.70）。`, warning: null };
  if (v < 1.2 || v > 2.1) return { value: v, error: null, warning: `身長 ${v} m は一般的な範囲外です。値を確認してください。` };
  return { value: v, error: null, warning: null };
}

export interface StudentValidity {
  ok: boolean;
  errors: string[];
}

export function validateStudent(st: StudentInfo): StudentValidity {
  const errors: string[] = [];
  if (!st.id.trim()) errors.push('学籍番号を入力してください。');
  if (!st.name.trim()) errors.push('氏名を入力してください。');
  const h = parseHeight(st.heightText);
  if (h.error) errors.push(h.error);
  if (!st.consent) errors.push('撮影・解析に関する確認事項に同意してください。');
  return { ok: errors.length === 0, errors };
}

export interface ResolvedCalibration {
  check: CalibrationCheck | null;
  mPerPx: number | null;
  /** 'own' = その動画で指定、'shared' = 快適速度の係数を共通適用 */
  source: 'own' | 'shared' | null;
  messages: string[];
}

export function resolveCalibration(s: AppState, cond: Condition): ResolvedCalibration {
  const height = parseHeight(s.student.heightText).value;
  const own = (c: CalibrationInput | null): ResolvedCalibration => {
    if (!c || !c.top || !c.floor) return { check: null, mPerPx: null, source: null, messages: ['頭頂と床の2点が未指定です。'] };
    if (height === null) return { check: null, mPerPx: null, source: null, messages: ['身長が未入力です。'] };
    const check = computeCalibration(height, c.top, c.floor);
    return { check, mPerPx: check.mPerPx, source: 'own', messages: [...check.errors, ...check.warnings] };
  };
  if (cond === 'comfortable' || s.slowCalibrationMode === 'individual') return own(s.trials[cond].calibration);

  const base = own(s.trials.comfortable.calibration);
  if (base.mPerPx === null) return { ...base, source: null, messages: ['快適速度の補正が未完了です。', ...base.messages] };
  const from = s.trials.comfortable.loaded?.video;
  const to = s.trials.slow.loaded?.video;
  if (!from || !to) return { check: null, mPerPx: null, source: null, messages: ['低速度の動画が未読込です。'] };
  if (!s.sameSetupConfirmed) {
    return { check: null, mPerPx: null, source: null, messages: ['同じ撮影条件であることの確認が必要です（確認できない場合は個別補正）。'] };
  }
  const k = scaleCalibration(base.mPerPx, from, to);
  if (k === null) {
    return { check: null, mPerPx: null, source: null, messages: ['2つの動画の縦横比が異なるため共通係数を使えません（トリミング・回転・倍率違いの可能性）。個別補正を選んでください。'] };
  }
  const messages = from.width !== to.width ? [`解像度が異なるため係数を換算しました（${from.width}×${from.height} → ${to.width}×${to.height}）。`] : [];
  return { check: base.check, mPerPx: k, source: 'shared', messages };
}

export interface TrialProgress {
  video: boolean;
  direction: boolean;
  calibration: boolean;
  events: boolean;
  pose: boolean;
}

/** 推定区間（E1〜E5）。イベントが揃い順序が正しいときのみ。 */
export function poseRange(t: TrialState): { first: number; last: number } | null {
  const a = t.events.ic1;
  const b = t.events.ic2;
  if (!a || !b || b.index <= a.index) return null;
  return { first: a.index, last: b.index };
}

/** 推定結果が現在の区間と一致するか */
export function poseIsCurrent(t: TrialState): boolean {
  const r = poseRange(t);
  return !!t.pose && !!r && t.pose.first === r.first && t.pose.last === r.last;
}

export function trialProgress(s: AppState, cond: Condition): TrialProgress {
  const t = s.trials[cond];
  const v = t.loaded;
  const videoOk = !!v && v.blocking.length === 0 && (!v.video.mirrored || t.mirrorConfirmed);
  return {
    video: videoOk,
    direction: t.direction !== null,
    calibration: resolveCalibration(s, cond).mPerPx !== null,
    events: ['ic1', 'contraTO', 'contraIC', 'to', 'ic2'].every((k) => t.events[k as EventKey]),
    pose: poseIsCurrent(t),
  };
}

export function hasAnyData(s: AppState): boolean {
  return (
    !!s.student.id ||
    !!s.student.name ||
    CONDITIONS.some((c) => !!s.trials[c].loaded || Object.keys(s.trials[c].events).length > 0)
  );
}

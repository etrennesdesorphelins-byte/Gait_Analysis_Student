// 画面から使う解析の入口。状態から入力を組み立て、前提が欠ける場合は理由を返す（誤った数値を出さない）。
import { analyzeTrial, AnalysisError, type TrialAnalysis } from '../analysis/trialAnalysis';
import { frameRef } from '../domain/frames';
import type { Condition } from '../domain/types';
import { CONDITION_LABEL, parseHeight, poseIsCurrent, resolveCalibration, type AppState } from './state';

export interface TrialAnalysisResult {
  analysis: TrialAnalysis | null;
  error: string | null;
}

export function trialAnalysisFor(s: AppState, cond: Condition): TrialAnalysisResult {
  const t = s.trials[cond];
  const label = CONDITION_LABEL[cond];
  if (!s.side) return { analysis: null, error: '解析側が未選択です。' };
  if (!t.loaded) return { analysis: null, error: `${label}の動画が未選択です。` };
  if (!t.direction) return { analysis: null, error: `${label}の歩行の向きが未選択です。` };
  if (!t.pose) return { analysis: null, error: `${label}の骨格推定が未実施です。` };
  if (!poseIsCurrent(t)) return { analysis: null, error: `${label}のイベントが推定後に変更されました。骨格推定をやり直してください。` };
  const video = t.loaded.video;
  try {
    const analysis = analyzeTrial({
      side: s.side,
      direction: t.direction,
      events: t.events,
      run: t.pose,
      edits: t.edits,
      policy: s.lowConfidencePolicy,
      frameTime: (i) => frameRef(video, i).captureSec,
      mPerPx: resolveCalibration(s, cond).mPerPx,
      heightM: parseHeight(s.student.heightText).value,
    });
    return { analysis, error: null };
  } catch (e) {
    if (e instanceof AnalysisError) return { analysis: null, error: `${label}：${e.message}` };
    throw e;
  }
}

// 動画フレーム時刻（PTS）の検査。純粋関数。
// 技術提案 §4.1：固定fpsで割らない。混在スロー・時刻不明は時間系計算を停止する。

export interface EditEntry {
  /** 秒（ムービータイムスケール換算） */
  segmentDurationSec: number;
  /** メディアタイムスケールの値。-1 は空編集 */
  mediaTime: number;
  /** 再生レート（1 が等速） */
  mediaRate: number;
}

export type TimingStatus = 'ok' | 'warn' | 'reject';

export interface TimingReport {
  frameCount: number;
  spanSec: number;
  medianIntervalSec: number | null;
  minIntervalSec: number | null;
  maxIntervalSec: number | null;
  estimatedFps: number | null;
  /** 中央値から ±25% を超えて外れる間隔の割合 */
  irregularRatio: number;
  status: TimingStatus;
  messages: string[];
}

const IRREGULAR_TOLERANCE = 0.25;

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/**
 * @param ptsSec 提示順に並んだ各フレームの提示時刻（秒）
 * @param edits 編集リスト
 */
export function analyzeTiming(ptsSec: number[], edits: EditEntry[]): TimingReport {
  const messages: string[] = [];
  let status: TimingStatus = 'ok';
  const escalate = (s: TimingStatus) => {
    if (s === 'reject' || (s === 'warn' && status === 'ok')) status = s;
  };

  const intervals: number[] = [];
  let nonIncreasing = 0;
  for (let i = 1; i < ptsSec.length; i++) {
    const d = ptsSec[i]! - ptsSec[i - 1]!;
    if (!(d > 0)) nonIncreasing++;
    intervals.push(d);
  }

  const med = median(intervals);
  const positive = intervals.filter((d) => d > 0);
  const minI = positive.length ? Math.min(...positive) : null;
  const maxI = positive.length ? Math.max(...positive) : null;
  const irregular =
    med && med > 0 ? intervals.filter((d) => Math.abs(d - med) > med * IRREGULAR_TOLERANCE).length : 0;
  const irregularRatio = intervals.length ? irregular / intervals.length : 0;

  if (ptsSec.length < 2) {
    escalate('reject');
    messages.push('フレーム数が不足しています。');
  }
  if (nonIncreasing > 0) {
    escalate('reject');
    messages.push(`提示時刻が増加していないフレームが${nonIncreasing}件あります（時刻情報が不正）。`);
  }

  const used = edits.filter((e) => e.mediaTime >= 0);
  if (edits.some((e) => e.mediaTime >= 0 && Math.abs(e.mediaRate - 1) > 1e-9)) {
    escalate('reject');
    messages.push('編集リストに等速以外の再生レートがあります（スロー編集の可能性）。通常動画で再撮影してください。');
  }
  if (used.length > 1) {
    escalate('reject');
    messages.push('編集リストが複数区間に分かれています（編集・スロー区間の可能性）。通常動画で再撮影してください。');
  }

  if (irregularRatio > 0.05) {
    escalate('warn');
    messages.push(
      `フレーム間隔が不均一です（${(irregularRatio * 100).toFixed(1)}%が中央値から25%以上ずれる）。可変フレームレートまたはスロー書き出しの可能性があります。時刻は各フレームの提示時刻を使用します。`,
    );
  }
  if (med && maxI && maxI > med * 2.5) {
    escalate('warn');
    messages.push(`フレーム間隔の最大値が中央値の${(maxI / med).toFixed(1)}倍です（コマ落ちの可能性）。`);
  }
  const fps = med && med > 0 ? 1 / med : null;
  if (fps && fps > 100) {
    escalate('warn');
    messages.push('100 fpsを超える動画です。時刻情報と実機互換性の確認が必要です（要件 §2）。');
  }
  if (fps && fps < 24) {
    escalate('warn');
    messages.push('フレームレートが低く（24 fps未満）、イベント判定の時間分解能が不足する可能性があります。');
  }

  return {
    frameCount: ptsSec.length,
    spanSec: ptsSec.length ? ptsSec[ptsSec.length - 1]! - ptsSec[0]! : 0,
    medianIntervalSec: med,
    minIntervalSec: minI,
    maxIntervalSec: maxI,
    estimatedFps: fps,
    irregularRatio,
    status,
    messages,
  };
}

// 互換経路（技術提案 §4.2 候補2）の精度検証：<video> のシーク＋requestVideoFrameCallback で
// 目的フレームが描画されたかを、合成動画のバーコードで照合する。
import { readBarcode } from './syntheticVideo';

export interface HtmlProbeResult {
  hasRVFC: boolean;
  tested: number;
  correct: number;
  mismatches: { want: number; got: number | null; mediaTime?: number }[];
  avgSeekMs: number;
}

function waitEvent(el: HTMLElement, name: string, timeoutMs = 5000): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${name} がタイムアウトしました`)), timeoutMs);
    el.addEventListener(
      name,
      () => {
        clearTimeout(t);
        resolve();
      },
      { once: true },
    );
  });
}

export async function probeHtmlVideo(blob: Blob, ptsSec: number[], indices: number[]): Promise<HtmlProbeResult> {
  const url = URL.createObjectURL(blob);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;
  const hasRVFC = 'requestVideoFrameCallback' in HTMLVideoElement.prototype;
  const mismatches: HtmlProbeResult['mismatches'] = [];
  let correct = 0;
  let totalMs = 0;
  try {
    await waitEvent(video, 'loadeddata', 10000);
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    for (const want of indices) {
      const pts = ptsSec[want]!;
      const next = ptsSec[want + 1] ?? pts + 1 / 30;
      const target = pts + (next - pts) / 2; // フレーム区間の中央を狙う
      const t0 = performance.now();
      let mediaTime: number | undefined;
      const presented = hasRVFC
        ? new Promise<void>((resolve) => {
            video.requestVideoFrameCallback((_now, meta) => {
              mediaTime = meta.mediaTime;
              resolve();
            });
          })
        : Promise.resolve();
      video.currentTime = target;
      await waitEvent(video, 'seeked');
      await Promise.race([presented, new Promise((r) => setTimeout(r, 500))]);
      totalMs += performance.now() - t0;
      ctx.drawImage(video, 0, 0);
      const got = readBarcode(ctx);
      if (got === want) correct++;
      else mismatches.push({ want, got, mediaTime });
    }
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
  return { hasRVFC, tested: indices.length, correct, mismatches, avgSeekMs: totalMs / Math.max(1, indices.length) };
}

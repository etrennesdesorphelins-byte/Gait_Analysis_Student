// 自己診断用の合成テスト動画。各フレームにフレーム番号のバーコードを描いて H.264 で符号化し、mp4box で MP4 にする。
// デコード結果のバーコードを読み、取得フレームが要求したフレームと一致するかを検証する（フレーム精度の自動判定）。
// 個人の映像は使わない。
import { writeMp4 } from './mp4writer';

export const BARCODE_BITS = 12;
const BLOCK = 28;
const MARGIN = 12;

export function drawBarcode(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, value: number): void {
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, MARGIN * 2 + BLOCK * BARCODE_BITS, MARGIN * 2 + BLOCK);
  for (let b = 0; b < BARCODE_BITS; b++) {
    ctx.fillStyle = (value >> b) & 1 ? '#ffffff' : '#000000';
    ctx.fillRect(MARGIN + b * BLOCK + 3, MARGIN + 3, BLOCK - 6, BLOCK - 6);
  }
}

/** 回転なし・元画像サイズのキャンバスからバーコード値を読む。読めない場合 null。 */
export function readBarcode(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D): number | null {
  const w = MARGIN * 2 + BLOCK * BARCODE_BITS;
  const img = ctx.getImageData(0, 0, w, MARGIN * 2 + BLOCK).data;
  let value = 0;
  for (let b = 0; b < BARCODE_BITS; b++) {
    const x = MARGIN + b * BLOCK + Math.floor(BLOCK / 2);
    const y = MARGIN + Math.floor(BLOCK / 2);
    const p = (y * w + x) * 4;
    const lum = 0.299 * img[p]! + 0.587 * img[p + 1]! + 0.114 * img[p + 2]!;
    if (lum > 170) value |= 1 << b;
    else if (lum > 85) return null; // 判別不能
  }
  return value;
}

export interface SyntheticOptions {
  frames: number;
  fps: number;
  width: number;
  height: number;
  keyInterval: number;
  /** true の場合、フレーム間隔を不均一にする（VFR 検出の試験用） */
  variable?: boolean;
  onProgress?: (done: number, total: number) => void;
}

export interface SyntheticResult {
  blob: Blob;
  ptsSec: number[];
  codec: string;
}

export async function makeSyntheticVideo(opt: SyntheticOptions): Promise<SyntheticResult> {
  if (typeof VideoEncoder === 'undefined') throw new Error('VideoEncoder 非対応のため合成動画を作れません。');
  const codec = 'avc1.42E01F'; // H.264 Constrained Baseline 3.1
  const timescale = opt.fps * 1000;
  const canvas = new OffscreenCanvas(opt.width, opt.height);
  const ctx = canvas.getContext('2d')!;

  const chunks: { data: Uint8Array<ArrayBuffer>; ts: number; dur: number; key: boolean }[] = [];
  let description: ArrayBuffer | undefined;
  let encodeError: Error | null = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      if (meta?.decoderConfig?.description && !description) {
        const d = meta.decoderConfig.description;
        description = d instanceof ArrayBuffer ? d.slice(0) : new Uint8Array((d as ArrayBufferView).buffer).slice().buffer;
      }
      chunks.push({ data, ts: chunk.timestamp, dur: chunk.duration ?? 0, key: chunk.type === 'key' });
    },
    error: (e) => {
      encodeError = e instanceof Error ? e : new Error(String(e));
    },
  });
  encoder.configure({
    codec,
    width: opt.width,
    height: opt.height,
    bitrate: 2_000_000,
    framerate: opt.fps,
    avc: { format: 'avc' },
    latencyMode: 'quality',
  });

  // フレーム時刻（メディアタイムスケール単位の整数）
  const ticks: number[] = [];
  let t = 0;
  for (let i = 0; i < opt.frames; i++) {
    ticks.push(t);
    const base = 1000;
    t += opt.variable ? (i % 7 === 3 ? base * 2 : i % 5 === 1 ? Math.round(base * 0.6) : base) : base;
  }
  const endTick = t;

  for (let i = 0; i < opt.frames; i++) {
    if (encodeError) throw encodeError;
    ctx.fillStyle = '#20303a';
    ctx.fillRect(0, 0, opt.width, opt.height);
    // 動く棒人間風の図形（推定テスト用ではなく視認用）
    const x = (opt.width * (i % opt.fps)) / opt.fps;
    ctx.fillStyle = '#f0c040';
    ctx.fillRect(x, opt.height * 0.3, 20, opt.height * 0.6);
    ctx.fillStyle = '#ffffff';
    ctx.font = `${Math.round(opt.height / 8)}px sans-serif`;
    ctx.fillText(`#${i}`, opt.width * 0.6, opt.height * 0.5);
    drawBarcode(ctx, i);
    const tsUs = Math.round((ticks[i]! * 1_000_000) / timescale);
    const nextUs = Math.round(((ticks[i + 1] ?? endTick) * 1_000_000) / timescale);
    const frame = new VideoFrame(canvas, { timestamp: tsUs, duration: nextUs - tsUs });
    encoder.encode(frame, { keyFrame: i % opt.keyInterval === 0 });
    frame.close();
    while (encoder.encodeQueueSize > 8) await new Promise((r) => setTimeout(r, 1));
    opt.onProgress?.(i + 1, opt.frames);
  }
  await encoder.flush();
  encoder.close();
  if (encodeError) throw encodeError;
  if (!description) throw new Error('エンコーダが avcC を出力しませんでした。');

  if (chunks.length !== opt.frames) throw new Error(`エンコード出力数が一致しません（${chunks.length}/${opt.frames}）`);
  // Baseline プロファイル（B フレームなし）のため出力順＝提示順
  const bytes = writeMp4({
    width: opt.width,
    height: opt.height,
    timescale,
    avcC: new Uint8Array(description),
    moovAtEnd: true,
    samples: chunks.map((c, i) => ({
      data: c.data,
      dts: ticks[i]!,
      cts: ticks[i]!,
      duration: (ticks[i + 1] ?? endTick) - ticks[i]!,
      isSync: c.key,
    })),
  });
  const blob = new Blob([bytes], { type: 'video/mp4' });
  return { blob, ptsSec: ticks.map((k) => k / timescale), codec };
}

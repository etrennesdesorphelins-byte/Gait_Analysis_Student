// WebCodecs によるフレーム単位の正確な読み出し（技術提案 §4.2 候補1）。
// - キーフレームからデコード順に投入し、提示時刻（timestamp）で目的フレームを特定する。
// - VideoFrame は使用後ただちに close（iPad のデコーダは出力フレームのプールが小さい）。
import { decodeRangeFor, type ByteSource, type DemuxedVideo } from './mp4demux';
import { drawRotated, rotatedSize } from './rotation';

export class FrameReadError extends Error {}

export interface FrameSupport {
  supported: boolean;
  reason?: string;
  config?: VideoDecoderConfig;
}

export function decoderConfig(video: DemuxedVideo, hardware: HardwareAcceleration = 'no-preference'): VideoDecoderConfig {
  return {
    codec: video.codec,
    codedWidth: video.codedWidth,
    codedHeight: video.codedHeight,
    description: video.description,
    hardwareAcceleration: hardware,
    optimizeForLatency: true,
  };
}

export async function checkDecoderSupport(video: DemuxedVideo): Promise<FrameSupport> {
  if (typeof VideoDecoder === 'undefined') {
    return { supported: false, reason: 'このブラウザは WebCodecs (VideoDecoder) に対応していません。' };
  }
  const config = decoderConfig(video);
  try {
    const r = await VideoDecoder.isConfigSupported(config);
    if (!r.supported) return { supported: false, reason: `コーデック ${video.codec} はこの端末でデコードできません。`, config };
    return { supported: true, config: r.config ?? config };
  } catch (e) {
    return { supported: false, reason: `コーデック設定エラー: ${(e as Error).message}`, config };
  }
}

/** 1 フレームを受け取るコールバック。戻り値の Promise が解決するまで次のフレームを渡さない。frame は呼び出し後に close される。 */
export type FrameHandler = (frame: VideoFrame, index: number) => void | Promise<void>;

/** タイムスタンプ（µs）の一意化：cts を µs に換算した整数。 */
function tsOf(cts: number, timescale: number): number {
  return Math.round((cts * 1_000_000) / timescale);
}

export class FrameReader {
  private readonly tsToIndex = new Map<number, number>();
  private lock: Promise<void> = Promise.resolve();

  constructor(
    readonly video: DemuxedVideo,
    private readonly src: ByteSource,
    private readonly config: VideoDecoderConfig,
  ) {
    for (const f of video.frames) {
      const ts = tsOf(video.samples[f.decodeIdx]!.cts, video.timescale);
      if (this.tsToIndex.has(ts)) throw new FrameReadError('同じ提示時刻のフレームが重複しています。');
      this.tsToIndex.set(ts, f.index);
    }
  }

  /**
   * 提示フレーム [first, last] を提示順に handler へ渡す。
   * 取りこぼし・重複があれば FrameReadError（確定解析に使わない）。
   */
  async readRange(first: number, last: number, handler: FrameHandler, signal?: AbortSignal): Promise<void> {
    // 読み出しは 1 本ずつ（デコーダ・メモリ節約）。先行の読み出しの完了を待つ。
    const prev = this.lock;
    let release!: () => void;
    this.lock = new Promise<void>((r) => (release = r));
    try {
      await prev;
      if (signal?.aborted) throw new DOMException('中止しました', 'AbortError');
      await this.readRangeExclusive(first, last, handler, signal);
    } finally {
      release();
    }
  }

  private async readRangeExclusive(first: number, last: number, handler: FrameHandler, signal?: AbortSignal): Promise<void> {
    const queue: VideoFrame[] = [];
    let decodeError: Error | null = null;
    let wake: (() => void) | null = null;
    const notify = () => {
      const w = wake;
      wake = null;
      w?.();
    };

    const decoder = new VideoDecoder({
      output: (frame) => {
        const idx = this.tsToIndex.get(frame.timestamp);
        if (idx === undefined || idx < first || idx > last) {
          frame.close();
          return;
        }
        queue.push(frame);
        notify();
      },
      error: (e) => {
        decodeError = e instanceof Error ? e : new Error(String(e));
        notify();
      },
    });

    const expected = last - first + 1;
    let delivered = 0;
    let nextExpected = first;
    const consume = async () => {
      while (queue.length) {
        const frame = queue.shift()!;
        const idx = this.tsToIndex.get(frame.timestamp)!;
        try {
          if (idx !== nextExpected) {
            throw new FrameReadError(
              `フレーム順序の不一致：期待 #${nextExpected}、取得 #${idx}（取りこぼし・重複の可能性）。`,
            );
          }
          await handler(frame, idx);
          nextExpected++;
          delivered++;
        } finally {
          frame.close();
        }
      }
    };

    try {
      decoder.configure(this.config);
      const { from, to } = decodeRangeFor(this.video, first, last);
      for (let d = from; d <= to; d++) {
        if (signal?.aborted) throw new DOMException('中止しました', 'AbortError');
        if (decodeError) throw decodeError;
        const s = this.video.samples[d]!;
        const data = await this.src.read(s.offset, s.size);
        decoder.decode(
          new EncodedVideoChunk({
            type: s.isSync ? 'key' : 'delta',
            timestamp: tsOf(s.cts, this.video.timescale),
            duration: Math.round((s.duration * 1_000_000) / this.video.timescale),
            data,
          }),
        );
        await consume();
        // デコーダのキューが溜まりすぎないよう待つ（iPad のメモリ対策）
        while (decoder.decodeQueueSize > 4 && !decodeError) {
          await new Promise<void>((r) => {
            wake = r;
            decoder.addEventListener('dequeue', () => notify(), { once: true });
          });
          await consume();
        }
      }
      await decoder.flush();
      if (decodeError) throw decodeError;
      await consume();
      if (delivered !== expected) {
        throw new FrameReadError(`取得フレーム数が一致しません（期待${expected}、取得${delivered}）。`);
      }
    } finally {
      for (const f of queue) f.close();
      queue.length = 0;
      if (decoder.state !== 'closed') decoder.close();
    }
  }

  /** 1 フレームを ImageBitmap（回転前・符号化向き）ではなく、回転正規化済みキャンバスに描く。 */
  async drawFrame(index: number, canvas: HTMLCanvasElement | OffscreenCanvas, signal?: AbortSignal): Promise<void> {
    await this.readRange(index, index, (frame) => drawFrameTo(frame, canvas, this.video), signal);
  }
}

/** VideoFrame を回転正規化してキャンバスに描く。キャンバスは元画像 px と同じ大きさにする（座標の基準）。 */
export function drawFrameTo(frame: VideoFrame, canvas: HTMLCanvasElement | OffscreenCanvas, video: DemuxedVideo): void {
  const size = rotatedSize(frame.displayWidth, frame.displayHeight, video.rotation);
  if (size.width !== video.width || size.height !== video.height) {
    throw new FrameReadError(
      `デコード画像サイズ ${size.width}×${size.height} がメタデータ ${video.width}×${video.height} と一致しません。`,
    );
  }
  if (canvas.width !== size.width) canvas.width = size.width;
  if (canvas.height !== size.height) canvas.height = size.height;
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!ctx) throw new FrameReadError('Canvas 2D を取得できません。');
  drawRotated(ctx, frame, frame.displayWidth, frame.displayHeight, video.rotation);
}

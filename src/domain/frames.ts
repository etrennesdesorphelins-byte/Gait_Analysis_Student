// フレーム参照の生成。撮影時刻 = (PTS − 先頭フレーム PTS) × captureTimeFactor（技術提案 §4.1）。
import type { DemuxedVideo } from '../video/mp4demux';
import type { FrameRef } from './types';

export function frameRef(video: Pick<DemuxedVideo, 'frames'>, index: number, captureTimeFactor = 1): FrameRef {
  const f = video.frames[index];
  if (!f) throw new RangeError(`フレーム ${index} は範囲外です。`);
  const origin = video.frames[0]!.ptsSec;
  return { index, ptsSec: f.ptsSec, captureSec: (f.ptsSec - origin) * captureTimeFactor };
}

// 動画ファイルの読み込み（要件 R02、§2 の形式条件）。解析できない動画は理由とともに拒否する。
import { demuxVideo, DemuxError, fileByteSource, type DemuxedVideo } from './mp4demux';
import { checkDecoderSupport, FrameReader } from './frameReader';
import { FrameCache } from './frameCache';

export interface LoadedVideo {
  file: File;
  video: DemuxedVideo;
  reader: FrameReader;
  cache: FrameCache;
  /** 解析を停止すべき理由（時刻不明・混在スロー等）。空なら解析可 */
  blocking: string[];
  warnings: string[];
}

export class VideoLoadError extends Error {}

const GUIDE = '通常撮影（スロー・タイムラプス以外）のMP4（H.264）で撮り直すか、端末のカメラ設定「互換性優先」で撮影してください。個人の動画を外部の変換サイトへ送ることは推奨しません。';

export async function loadVideoFile(file: File): Promise<LoadedVideo> {
  let video: DemuxedVideo;
  try {
    video = await demuxVideo(fileByteSource(file));
  } catch (e) {
    const msg = e instanceof DemuxError ? e.message : `動画を読み込めません（${(e as Error).message}）。`;
    throw new VideoLoadError(`${msg} ${GUIDE}`);
  }
  const support = await checkDecoderSupport(video);
  if (!support.supported || !support.config) throw new VideoLoadError(`${support.reason ?? 'デコードできません。'} ${GUIDE}`);
  const reader = new FrameReader(video, fileByteSource(file), support.config);
  const blocking = video.timing.status === 'reject' ? [...video.timing.messages] : [];
  const warnings = [...(video.timing.status === 'warn' ? video.timing.messages : []), ...video.warnings];
  return { file, video, reader, cache: new FrameCache(reader), blocking, warnings };
}

export function disposeVideo(v: LoadedVideo | null | undefined): void {
  v?.cache.dispose();
}

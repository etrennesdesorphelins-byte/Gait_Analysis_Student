// MP4/MOV のデマックス：moov だけを読み込み、サンプル表（オフセット・サイズ・PTS・キーフレーム）を作る。
// mdat（映像データ）は必要なサンプルだけ後から読み出す（技術提案 §10：必要区間のみデコード）。
import { createFile, DataStream, Endianness, MP4BoxBuffer } from 'mp4box';
import { analyzeTiming, type EditEntry, type TimingReport } from './timing';
import { matrixInfo, rotatedSize, type Rotation } from './rotation';

/** 任意位置を読み出せるバイト列（ブラウザでは File、テストでは Uint8Array）。 */
export interface ByteSource {
  readonly size: number;
  read(offset: number, length: number): Promise<Uint8Array<ArrayBuffer>>;
}

export function fileByteSource(file: Blob): ByteSource {
  return {
    size: file.size,
    async read(offset, length) {
      return new Uint8Array(await file.slice(offset, offset + length).arrayBuffer());
    },
  };
}

export function memoryByteSource(bytes: Uint8Array): ByteSource {
  return {
    size: bytes.byteLength,
    async read(offset, length) {
      return bytes.slice(offset, Math.min(bytes.byteLength, offset + length));
    },
  };
}

export interface TopLevelBox {
  type: string;
  offset: number;
  size: number;
}

/** 先頭から最上位ボックスのヘッダだけを読んで位置を列挙する。 */
export async function scanTopLevelBoxes(src: ByteSource): Promise<TopLevelBox[]> {
  const boxes: TopLevelBox[] = [];
  let offset = 0;
  while (offset + 8 <= src.size) {
    const h = await src.read(offset, 16);
    const dv = new DataView(h.buffer, h.byteOffset, h.byteLength);
    let size = dv.getUint32(0);
    const type = String.fromCharCode(h[4]!, h[5]!, h[6]!, h[7]!);
    if (size === 1) {
      if (h.byteLength < 16) throw new DemuxError('ファイルが途中で切れています。');
      const big = dv.getBigUint64(8);
      if (big > BigInt(Number.MAX_SAFE_INTEGER)) throw new DemuxError('ボックスサイズが大きすぎます。');
      size = Number(big);
    } else if (size === 0) {
      size = src.size - offset;
    }
    if (size < 8 || !/^[\x20-\x7e]{4}$/.test(type)) {
      throw new DemuxError('MP4/MOVとして解釈できないファイルです。');
    }
    boxes.push({ type, offset, size });
    offset += size;
  }
  return boxes;
}

export class DemuxError extends Error {}

/** デコード順のサンプル */
export interface DecodeSample {
  offset: number;
  size: number;
  isSync: boolean;
  /** メディアタイムスケール */
  cts: number;
  dts: number;
  duration: number;
}

/** 提示順のフレーム（フレーム番号＝この配列の添字） */
export interface PresentedFrame {
  index: number;
  /** 編集リスト適用後の提示時刻（秒） */
  ptsSec: number;
  /** samples 配列（デコード順）での位置 */
  decodeIdx: number;
}

export interface DemuxedVideo {
  brands: string[];
  codec: string;
  codedWidth: number;
  codedHeight: number;
  rotation: Rotation;
  mirrored: boolean;
  /** 回転正規化後の画像サイズ（計測座標の基準） */
  width: number;
  height: number;
  timescale: number;
  description?: Uint8Array;
  samples: DecodeSample[];
  frames: PresentedFrame[];
  edits: EditEntry[];
  durationSec: number;
  timing: TimingReport;
  warnings: string[];
}

function extractDescription(trak: unknown): Uint8Array | undefined {
  // stsd の最初の映像サンプルエントリから avcC / hvcC を取り出す（WebCodecs の description）。
  const entries = (trak as { mdia?: { minf?: { stbl?: { stsd?: { entries?: unknown[] } } } } })?.mdia?.minf?.stbl?.stsd
    ?.entries;
  for (const entry of entries ?? []) {
    const e = entry as Record<string, { write(s: DataStream): void } | undefined>;
    const box = e.avcC ?? e.hvcC ?? e.vpcC ?? e.av1C;
    if (box) {
      const stream = new DataStream(undefined, 0, Endianness.BIG_ENDIAN);
      box.write(stream);
      return new Uint8Array(stream.buffer, 8); // ボックスヘッダ 8 バイトを除く
    }
  }
  return undefined;
}

export async function demuxVideo(src: ByteSource): Promise<DemuxedVideo> {
  const boxes = await scanTopLevelBoxes(src);
  const moov = boxes.find((b) => b.type === 'moov');
  if (!moov) throw new DemuxError('moov ボックスが見つかりません（MP4/MOVではないか、破損しています）。');
  if (boxes.some((b) => b.type === 'moof')) {
    throw new DemuxError('断片化MP4には対応していません。カメラで撮影した通常のMP4/MOVを使用してください。');
  }
  if (moov.size > 64 * 1024 * 1024) throw new DemuxError('メタデータが大きすぎます。');

  // ftyp と moov だけを連続したバッファにして渡す（mdat を読まない。moov が末尾にある動画でも可）。
  // サンプル位置は stco/co64 の絶対オフセットなので、パース用バッファ上の位置には依存しない。
  const parts: Uint8Array[] = [];
  for (const b of boxes.filter((x) => x.type === 'ftyp' || x.type === 'moov')) {
    const bytes = await src.read(b.offset, b.size);
    if (bytes.byteLength !== b.size) throw new DemuxError('ファイルが途中で切れています。');
    parts.push(bytes);
  }
  const header = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
  let pos = 0;
  for (const p of parts) {
    header.set(p, pos);
    pos += p.byteLength;
  }
  const iso = createFile();
  iso.appendBuffer(MP4BoxBuffer.fromArrayBuffer(header.buffer, 0));
  iso.flush();
  const info = iso.getInfo();
  const track = info.videoTracks[0];
  if (!track) throw new DemuxError('映像トラックがありません。');
  const warnings: string[] = [];
  if (info.videoTracks.length > 1) warnings.push('映像トラックが複数あります。最初のトラックを使用します。');

  const raw = iso.getTrackSamplesInfo(track.id);
  if (!raw.length) throw new DemuxError('映像サンプルがありません。');
  const samples: DecodeSample[] = raw.map((s) => ({
    offset: s.offset,
    size: s.size,
    isSync: !!s.is_sync,
    cts: s.cts,
    dts: s.dts,
    duration: s.duration,
  }));
  if (!samples[0]!.isSync) warnings.push('先頭サンプルがキーフレームではありません。');

  const timescale = track.timescale;
  const movieTimescale = track.movie_timescale || info.timescale || timescale;
  const edits: EditEntry[] = (track.edits ?? []).map((e) => ({
    segmentDurationSec: e.segment_duration / movieTimescale,
    mediaTime: e.media_time,
    mediaRate: e.media_rate_integer + e.media_rate_fraction / 65536,
  }));

  // 提示区間：最初の非空編集（なければメディア全体）
  const firstEdit = edits.find((e) => e.mediaTime >= 0);
  const mediaStart = firstEdit ? firstEdit.mediaTime : 0;
  const mediaEnd =
    firstEdit && firstEdit.segmentDurationSec > 0
      ? mediaStart + firstEdit.segmentDurationSec * timescale
      : Number.POSITIVE_INFINITY;

  const order = samples
    .map((s, decodeIdx) => ({ s, decodeIdx }))
    .filter(({ s }) => s.cts >= mediaStart && s.cts < mediaEnd)
    .sort((a, b) => a.s.cts - b.s.cts);
  const frames: PresentedFrame[] = order.map(({ s, decodeIdx }, index) => ({
    index,
    ptsSec: (s.cts - mediaStart) / timescale,
    decodeIdx,
  }));
  const hidden = samples.length - frames.length;
  if (hidden > 0) warnings.push(`編集リストにより提示されないフレームが${hidden}件あります（解析対象外）。`);

  const mi = matrixInfo(track.matrix);
  if (mi.rotation === null) throw new DemuxError('90°単位でない回転情報を持つ動画には対応していません。');
  if (mi.mirrored) warnings.push('左右反転（ミラー）情報を含む動画です。解析側の左右を必ず確認してください。');

  const codedWidth = track.video?.width ?? track.track_width;
  const codedHeight = track.video?.height ?? track.track_height;
  const { width, height } = rotatedSize(codedWidth, codedHeight, mi.rotation);

  const last = frames[frames.length - 1];
  const lastSample = last ? samples[last.decodeIdx] : undefined;
  const durationSec = last && lastSample ? last.ptsSec + lastSample.duration / timescale : 0;

  return {
    brands: info.brands,
    codec: track.codec,
    codedWidth,
    codedHeight,
    rotation: mi.rotation,
    mirrored: mi.mirrored,
    width,
    height,
    timescale,
    description: extractDescription(iso.getTrackById(track.id)),
    samples,
    frames,
    edits,
    durationSec,
    timing: analyzeTiming(
      frames.map((f) => f.ptsSec),
      edits,
    ),
    warnings,
  };
}

/** 提示フレーム i をデコードするのに必要なデコード順区間 [from, to]（from はキーフレーム）。 */
export function decodeRangeFor(video: DemuxedVideo, firstIndex: number, lastIndex: number): { from: number; to: number } {
  let minDec = Number.POSITIVE_INFINITY;
  let maxDec = -1;
  for (let i = firstIndex; i <= lastIndex; i++) {
    const f = video.frames[i];
    if (!f) continue;
    minDec = Math.min(minDec, f.decodeIdx);
    maxDec = Math.max(maxDec, f.decodeIdx);
  }
  if (maxDec < 0) throw new RangeError('フレーム番号が範囲外です。');
  let from = minDec;
  while (from > 0 && !video.samples[from]!.isSync) from--;
  return { from, to: maxDec };
}

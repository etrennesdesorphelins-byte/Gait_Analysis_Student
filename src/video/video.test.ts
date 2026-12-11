import { describe, expect, it } from 'vitest';
import { decodeRangeFor, demuxVideo, memoryByteSource, scanTopLevelBoxes } from './mp4demux';
import { MATRIX_ROT90, writeMp4, type WriterOptions } from './mp4writer';
import { analyzeTiming } from './timing';
import { matrixInfo, rotatedSize } from './rotation';

// 最小の avcC（SPS/PPS なし）。デマックスの検証のみに使う。
const AVCC = new Uint8Array([1, 0x42, 0xe0, 0x1f, 0xff, 0xe0, 0x00]);

function buildMp4(
  opts: { timescale: number; ctsList: number[]; syncAt: number[]; duration: number } & Partial<Pick<WriterOptions, 'matrix' | 'edits' | 'moovAtEnd'>>,
): Uint8Array {
  return writeMp4({
    width: 640,
    height: 360,
    timescale: opts.timescale,
    avcC: AVCC,
    matrix: opts.matrix,
    edits: opts.edits,
    moovAtEnd: opts.moovAtEnd,
    samples: opts.ctsList.map((cts, i) => ({
      data: new Uint8Array(10 + i).fill(i),
      dts: i * opts.duration,
      cts,
      duration: opts.duration,
      isSync: opts.syncAt.includes(i),
    })),
  });
}

describe('mp4demux', () => {
  it('B フレーム並べ替えを提示順に正しく対応づける', async () => {
    const d = 1000; // 60fps @ 60000
    // デコード順：I0 P3 B1 B2 | I4 P7 B5 B6（提示番号）
    const pres = [0, 3, 1, 2, 4, 7, 5, 6];
    const bytes = buildMp4({ timescale: 60000, ctsList: pres.map((p) => p * d + d), syncAt: [0, 4], duration: d });
    const src = memoryByteSource(bytes);
    const boxes = await scanTopLevelBoxes(src);
    expect(boxes.map((b) => b.type)).toContain('moov');

    const v = await demuxVideo(src);
    expect(v.frames).toHaveLength(8);
    expect(v.codec.startsWith('avc1')).toBe(true);
    // 提示順の decodeIdx
    expect(v.frames.map((f) => f.decodeIdx)).toEqual([0, 2, 3, 1, 4, 6, 7, 5]);
    // PTS は 1/60 s 間隔（編集リストなしは cts そのもの）
    v.frames.forEach((f, i) => expect(f.ptsSec).toBeCloseTo((i + 1) / 60, 9));
    expect(v.timing.status).toBe('ok');
    expect(v.timing.estimatedFps).toBeCloseTo(60, 6);
    expect(v.description?.[0]).toBe(1);
    // サンプルのオフセット・サイズで元データを読み出せる
    const s2 = v.samples[2]!;
    const data = await src.read(s2.offset, s2.size);
    expect(data.length).toBe(12);
    expect([...data].every((x) => x === 2)).toBe(true);
  });

  it('デコード区間はキーフレームから始まり、対象の最大デコード位置まで', async () => {
    const d = 1000;
    const pres = [0, 3, 1, 2, 4, 7, 5, 6];
    const v = await demuxVideo(memoryByteSource(buildMp4({ timescale: 60000, ctsList: pres.map((p) => p * d), syncAt: [0, 4], duration: d })));
    expect(decodeRangeFor(v, 2, 2)).toEqual({ from: 0, to: 3 }); // 提示#2 = デコード#3、参照は 0..3
    expect(decodeRangeFor(v, 5, 6)).toEqual({ from: 4, to: 7 });
    expect(decodeRangeFor(v, 4, 4)).toEqual({ from: 4, to: 4 });
    expect(decodeRangeFor(v, 3, 4)).toEqual({ from: 0, to: 4 });
  });

  it('moov が末尾にある動画（iPhone の一般的な構造）も読める', async () => {
    const bytes = buildMp4({ timescale: 600, ctsList: [0, 10, 20, 30], syncAt: [0], duration: 10, moovAtEnd: true });
    const src = memoryByteSource(bytes);
    expect((await scanTopLevelBoxes(src)).map((b) => b.type)).toEqual(['ftyp', 'mdat', 'moov']);
    const v = await demuxVideo(src);
    expect(v.frames.map((f) => f.ptsSec)).toEqual([0, 10 / 600, 20 / 600, 30 / 600]);
    const data = await src.read(v.samples[3]!.offset, v.samples[3]!.size);
    expect([...data].every((x) => x === 3)).toBe(true);
  });

  it('編集リストの開始オフセットを PTS に反映し、提示されないフレームを除外する', async () => {
    // B フレームの ctts オフセット分を編集リストで差し引く典型例（media_time = 1 フレーム分）
    const d = 1000;
    const bytes = buildMp4({
      timescale: 60000,
      ctsList: [1, 2, 3, 4, 5].map((k) => k * d),
      syncAt: [0],
      duration: d,
      edits: [{ segmentDuration: Math.round((5 * 1000) / 60), mediaTime: d, rate: 1 }],
    });
    const v = await demuxVideo(memoryByteSource(bytes));
    expect(v.frames[0]!.ptsSec).toBe(0);
    expect(v.frames[1]!.ptsSec).toBeCloseTo(1 / 60, 9);
    expect(v.timing.status).toBe('ok');
  });

  it('スロー区間（rate≠1）の編集リストは reject', async () => {
    const bytes = buildMp4({ timescale: 600, ctsList: [0, 5, 10, 15], syncAt: [0], duration: 5, edits: [{ segmentDuration: 100, mediaTime: 0, rate: 0.25 }] });
    const v = await demuxVideo(memoryByteSource(bytes));
    expect(v.timing.status).toBe('reject');
  });

  it('縦撮り（90°回転）の解析画像サイズは縦長', async () => {
    const bytes = buildMp4({ timescale: 600, ctsList: [0, 10], syncAt: [0], duration: 10, matrix: MATRIX_ROT90 });
    const v = await demuxVideo(memoryByteSource(bytes));
    expect(v.rotation).toBe(90);
    expect([v.width, v.height]).toEqual([360, 640]);
  });

  it('MP4 でないファイルを拒否する', async () => {
    const junk = new TextEncoder().encode('this is not an mp4 file at all....');
    await expect(demuxVideo(memoryByteSource(junk))).rejects.toThrow();
  });
});

describe('timing', () => {
  const cfr = (n: number, fps: number) => Array.from({ length: n }, (_, i) => i / fps);

  it('等間隔 60fps は ok', () => {
    const r = analyzeTiming(cfr(120, 60), []);
    expect(r.status).toBe('ok');
    expect(r.estimatedFps).toBeCloseTo(60, 9);
  });
  it('不等間隔は warn（固定 fps で割らない）', () => {
    const pts = [0];
    for (let i = 1; i < 60; i++) pts.push(pts[i - 1]! + (i % 3 === 0 ? 2 / 60 : 1 / 60));
    expect(analyzeTiming(pts, []).status).toBe('warn');
  });
  it('120fps は warn（互換性確認が条件）', () => {
    expect(analyzeTiming(cfr(240, 120), []).status).toBe('warn');
  });
  it('等速以外の編集リスト・複数区間は reject（混在スロー）', () => {
    expect(analyzeTiming(cfr(60, 60), [{ mediaTime: 0, mediaRate: 0.25, segmentDurationSec: 1 }]).status).toBe('reject');
    expect(
      analyzeTiming(cfr(60, 60), [
        { mediaTime: 0, mediaRate: 1, segmentDurationSec: 0.5 },
        { mediaTime: 30000, mediaRate: 1, segmentDurationSec: 0.5 },
      ]).status,
    ).toBe('reject');
  });
  it('空編集＋等速 1 区間は ok', () => {
    expect(analyzeTiming(cfr(60, 60), [{ mediaTime: -1, mediaRate: 1, segmentDurationSec: 0.1 }, { mediaTime: 0, mediaRate: 1, segmentDurationSec: 1 }]).status).toBe('ok');
  });
  it('提示時刻の重複は reject', () => {
    expect(analyzeTiming([0, 0.1, 0.1, 0.2], []).status).toBe('reject');
  });
});

describe('rotation', () => {
  const F = 65536;
  it('iPhone 縦撮り（90°）', () => {
    expect(matrixInfo([0, F, 0, -F, 0, 0, 0, 0, 0x40000000])).toEqual({ rotation: 90, mirrored: false });
  });
  it('180° / 270° / 0°', () => {
    expect(matrixInfo([-F, 0, 0, 0, -F, 0, 0, 0, 1]).rotation).toBe(180);
    expect(matrixInfo([0, -F, 0, F, 0, 0, 0, 0, 1]).rotation).toBe(270);
    expect(matrixInfo([F, 0, 0, 0, F, 0, 0, 0, 1]).rotation).toBe(0);
  });
  it('ミラーを検出', () => {
    expect(matrixInfo([-F, 0, 0, 0, F, 0, 0, 0, 1]).mirrored).toBe(true);
  });
  it('回転後サイズ', () => {
    expect(rotatedSize(1920, 1080, 90)).toEqual({ width: 1080, height: 1920 });
    expect(rotatedSize(1920, 1080, 180)).toEqual({ width: 1920, height: 1080 });
  });
});

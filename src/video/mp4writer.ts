// 検証用の最小 MP4 ライター（非断片化・映像1トラック）。カメラ動画と同じ構造（stbl のサンプル表）を作る。
// 用途：単体テスト（編集リスト・回転・B フレーム・moov 末尾）と端末上の自己診断用合成動画。解析本体では使わない。

class Bytes {
  private parts: number[] = [];
  u8(v: number) { this.parts.push(v & 0xff); return this; }
  u16(v: number) { return this.u8(v >>> 8).u8(v); }
  u32(v: number) { return this.u16(v >>> 16).u16(v & 0xffff); }
  i32(v: number) { return this.u32(v >>> 0); }
  str(s: string) { for (const c of s) this.u8(c.charCodeAt(0)); return this; }
  zeros(n: number) { for (let i = 0; i < n; i++) this.u8(0); return this; }
  raw(a: Uint8Array) { for (const x of a) this.u8(x); return this; }
  done(): Uint8Array { return Uint8Array.from(this.parts); }
}

function concat(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.byteLength;
  }
  return out;
}

function box(type: string, ...payload: Uint8Array[]): Uint8Array {
  const body = concat(payload);
  return concat([new Bytes().u32(body.byteLength + 8).str(type).done(), body]);
}

function fullBox(type: string, version: number, flags: number, ...payload: Uint8Array[]): Uint8Array {
  return box(type, new Bytes().u8(version).u8(flags >>> 16).u16(flags & 0xffff).done(), ...payload);
}

export const MATRIX_IDENTITY = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000];
export const MATRIX_ROT90 = [0, 0x10000, 0, -0x10000, 0, 0, 0, 0, 0x40000000];

export interface WriterSample {
  data: Uint8Array;
  /** メディアタイムスケール単位 */
  dts: number;
  cts: number;
  duration: number;
  isSync: boolean;
}

export interface WriterOptions {
  width: number;
  height: number;
  timescale: number;
  /** avcC の中身（ボックスヘッダを除く） */
  avcC: Uint8Array;
  samples: WriterSample[];
  matrix?: number[];
  /** [segmentDuration(ムービータイムスケール), mediaTime, rate] */
  edits?: { segmentDuration: number; mediaTime: number; rate: number }[];
  moovAtEnd?: boolean;
}

function matrixBytes(m: number[]): Uint8Array {
  const b = new Bytes();
  for (const v of m) b.i32(v);
  return b.done();
}

function buildMoov(o: WriterOptions, chunkOffset: number): Uint8Array {
  const movieTs = 1000;
  const mediaDur = o.samples.reduce((n, s) => n + s.duration, 0);
  const movieDur = Math.round((mediaDur * movieTs) / o.timescale);
  const matrix = matrixBytes(o.matrix ?? MATRIX_IDENTITY);

  const mvhd = fullBox('mvhd', 0, 0, new Bytes().u32(0).u32(0).u32(movieTs).u32(movieDur).u32(0x10000).u16(0x100).zeros(10).done(), matrix, new Bytes().zeros(24).u32(2).done());
  const tkhd = fullBox(
    'tkhd',
    0,
    3,
    new Bytes().u32(0).u32(0).u32(1).u32(0).u32(movieDur).zeros(8).u16(0).u16(0).u16(0).u16(0).done(),
    matrix,
    new Bytes().u32(o.width * 0x10000).u32(o.height * 0x10000).done(),
  );
  const edts = o.edits
    ? box(
        'edts',
        fullBox(
          'elst',
          0,
          0,
          (() => {
            const b = new Bytes().u32(o.edits.length);
            for (const e of o.edits) b.u32(e.segmentDuration).i32(e.mediaTime).u16(Math.floor(e.rate)).u16(Math.round((e.rate % 1) * 65536));
            return b.done();
          })(),
        ),
      )
    : new Uint8Array();

  const mdhd = fullBox('mdhd', 0, 0, new Bytes().u32(0).u32(0).u32(o.timescale).u32(mediaDur).u16(0x55c4).u16(0).done());
  const hdlr = fullBox('hdlr', 0, 0, new Bytes().u32(0).str('vide').zeros(12).str('VideoHandler').u8(0).done());
  const vmhd = fullBox('vmhd', 0, 1, new Bytes().zeros(8).done());
  const dinf = box('dinf', fullBox('dref', 0, 0, new Bytes().u32(1).done(), fullBox('url ', 0, 1)));

  const avc1 = box(
    'avc1',
    new Bytes().zeros(6).u16(1).zeros(16).u16(o.width).u16(o.height).u32(0x480000).u32(0x480000).u32(0).u16(1).zeros(32).u16(0x18).u16(0xffff).done(),
    box('avcC', o.avcC),
  );
  const stsd = fullBox('stsd', 0, 0, new Bytes().u32(1).done(), avc1);

  // stts（dts 差の連長）
  const runs: [number, number][] = [];
  for (const s of o.samples) {
    const last = runs.at(-1);
    if (last && last[1] === s.duration) last[0]++;
    else runs.push([1, s.duration]);
  }
  const sttsB = new Bytes().u32(runs.length);
  for (const [c, d] of runs) sttsB.u32(c).u32(d);
  const stts = fullBox('stts', 0, 0, sttsB.done());

  const offsets = o.samples.map((s) => s.cts - s.dts);
  const needCtts = offsets.some((x) => x !== 0);
  const cttsB = new Bytes().u32(offsets.length);
  for (const x of offsets) cttsB.u32(1).i32(x);
  const ctts = needCtts ? fullBox('ctts', offsets.some((x) => x < 0) ? 1 : 0, 0, cttsB.done()) : new Uint8Array();

  const syncs = o.samples.flatMap((s, i) => (s.isSync ? [i + 1] : []));
  const stssB = new Bytes().u32(syncs.length);
  for (const n of syncs) stssB.u32(n);
  const stss = fullBox('stss', 0, 0, stssB.done());

  const stszB = new Bytes().u32(0).u32(o.samples.length);
  for (const s of o.samples) stszB.u32(s.data.byteLength);
  const stsz = fullBox('stsz', 0, 0, stszB.done());
  const stsc = fullBox('stsc', 0, 0, new Bytes().u32(1).u32(1).u32(o.samples.length).u32(1).done());
  const stco = fullBox('stco', 0, 0, new Bytes().u32(1).u32(chunkOffset).done());

  const stbl = box('stbl', stsd, stts, ctts, stss, stsz, stsc, stco);
  const minf = box('minf', vmhd, dinf, stbl);
  const mdia = box('mdia', mdhd, hdlr, minf);
  const trak = box('trak', tkhd, edts, mdia);
  return box('moov', mvhd, trak);
}

export function writeMp4(o: WriterOptions): Uint8Array<ArrayBuffer> {
  const ftyp = box('ftyp', new Bytes().str('isom').u32(0x200).str('isomiso2avc1mp41').done());
  const payload = concat(o.samples.map((s) => s.data));
  const mdat = box('mdat', payload);
  if (o.moovAtEnd) {
    const moov = buildMoov(o, ftyp.byteLength + 8);
    return concat([ftyp, mdat, moov]);
  }
  const probe = buildMoov(o, 0);
  const moov = buildMoov(o, ftyp.byteLength + probe.byteLength + 8);
  return concat([ftyp, moov, mdat]);
}

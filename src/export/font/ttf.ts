// TrueType（glyf 形式）の最小パーサーとサブセット化。
// 背景：pdf-lib + @pdf-lib/fontkit では Noto Sans JP の subset:true で文字が欠落し、
// また文字配置（GSUB locl）で数字が別字形に置換され幅表と食い違う不具合を確認した（2026-12-11、PC 実測）。
// 本実装は
//  - 文字→字形は cmap の直接参照のみ（字形置換・カーニングなし。日本語の横書きでは不要）
//  - サブセットは「字形 ID を変えずに未使用字形のデータを空にする」方式（ID 振り直しによるずれが起きない）
// とし、結果を単体テストで検証する。

export class FontError extends Error {}

interface TableRecord {
  offset: number;
  length: number;
}

export interface FontMetrics {
  unitsPerEm: number;
  ascender: number;
  descender: number;
  capHeight: number;
  italicAngle: number;
  bbox: [number, number, number, number];
  postscriptName: string;
}

type CmapLookup = (cp: number) => number;

export class TrueTypeFont {
  readonly numGlyphs: number;
  readonly metrics: FontMetrics;
  private readonly tables = new Map<string, TableRecord>();
  private readonly dv: DataView;
  private readonly advances: Uint16Array;
  private readonly locaLong: boolean;
  private readonly lookup: CmapLookup;

  constructor(readonly bytes: Uint8Array) {
    this.dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const version = this.dv.getUint32(0);
    if (version !== 0x00010000 && version !== 0x74727565) throw new FontError('TrueType（glyf）形式のフォントではありません。');
    const numTables = this.dv.getUint16(4);
    for (let i = 0; i < numTables; i++) {
      const r = 12 + i * 16;
      const tag = String.fromCharCode(bytes[r]!, bytes[r + 1]!, bytes[r + 2]!, bytes[r + 3]!);
      this.tables.set(tag, { offset: this.dv.getUint32(r + 8), length: this.dv.getUint32(r + 12) });
    }
    for (const t of ['head', 'hhea', 'hmtx', 'maxp', 'cmap', 'loca', 'glyf']) {
      if (!this.tables.has(t)) throw new FontError(`フォントに ${t} テーブルがありません。`);
    }
    const head = this.table('head').offset;
    const hhea = this.table('hhea').offset;
    this.numGlyphs = this.dv.getUint16(this.table('maxp').offset + 4);
    this.locaLong = this.dv.getInt16(head + 50) === 1;

    const numHMetrics = this.dv.getUint16(hhea + 34);
    const hmtx = this.table('hmtx').offset;
    this.advances = new Uint16Array(this.numGlyphs);
    let last = 0;
    for (let g = 0; g < this.numGlyphs; g++) {
      if (g < numHMetrics) last = this.dv.getUint16(hmtx + g * 4);
      this.advances[g] = last;
    }

    const os2 = this.tables.get('OS/2');
    const post = this.tables.get('post');
    const unitsPerEm = this.dv.getUint16(head + 18);
    const os2Version = os2 ? this.dv.getUint16(os2.offset) : 0;
    this.metrics = {
      unitsPerEm,
      ascender: os2 ? this.dv.getInt16(os2.offset + 68) : this.dv.getInt16(hhea + 4),
      descender: os2 ? this.dv.getInt16(os2.offset + 70) : this.dv.getInt16(hhea + 6),
      capHeight: os2 && os2Version >= 2 ? this.dv.getInt16(os2.offset + 88) : Math.round(unitsPerEm * 0.7),
      italicAngle: post ? this.dv.getInt32(post.offset + 4) / 65536 : 0,
      bbox: [this.dv.getInt16(head + 36), this.dv.getInt16(head + 38), this.dv.getInt16(head + 40), this.dv.getInt16(head + 42)],
      postscriptName: this.readPostscriptName() ?? 'JapaneseFont',
    };
    this.lookup = this.buildCmap();
  }

  private table(tag: string): TableRecord {
    const t = this.tables.get(tag);
    if (!t) throw new FontError(`フォントに ${tag} テーブルがありません。`);
    return t;
  }

  /** 字形 ID（ない場合 0 = .notdef） */
  glyphId(codePoint: number): number {
    return this.lookup(codePoint);
  }

  /** 字形の送り幅（フォント単位） */
  advance(gid: number): number {
    return this.advances[gid] ?? 0;
  }

  private readPostscriptName(): string | null {
    const name = this.tables.get('name');
    if (!name) return null;
    const base = name.offset;
    const count = this.dv.getUint16(base + 2);
    const strings = base + this.dv.getUint16(base + 4);
    for (let i = 0; i < count; i++) {
      const r = base + 6 + i * 12;
      const platform = this.dv.getUint16(r);
      const nameId = this.dv.getUint16(r + 6);
      if (nameId !== 6) continue;
      const len = this.dv.getUint16(r + 8);
      const off = strings + this.dv.getUint16(r + 10);
      let s = '';
      if (platform === 3 || platform === 0) {
        for (let k = 0; k < len; k += 2) s += String.fromCharCode(this.dv.getUint16(off + k));
      } else {
        for (let k = 0; k < len; k++) s += String.fromCharCode(this.bytes[off + k]!);
      }
      const clean = s.replace(/[^A-Za-z0-9-]/g, '');
      if (clean) return clean;
    }
    return null;
  }

  private buildCmap(): CmapLookup {
    const cmap = this.table('cmap').offset;
    const n = this.dv.getUint16(cmap + 2);
    let f12: number | null = null;
    let f4: number | null = null;
    for (let i = 0; i < n; i++) {
      const r = cmap + 4 + i * 8;
      const pid = this.dv.getUint16(r);
      const eid = this.dv.getUint16(r + 2);
      const sub = cmap + this.dv.getUint32(r + 4);
      const format = this.dv.getUint16(sub);
      if (format === 12 && ((pid === 3 && eid === 10) || pid === 0)) f12 ??= sub;
      if (format === 4 && ((pid === 3 && eid === 1) || pid === 0)) f4 ??= sub;
    }
    if (f12 !== null) {
      const sub = f12;
      const groups = this.dv.getUint32(sub + 12);
      const starts = new Uint32Array(groups);
      const ends = new Uint32Array(groups);
      const gids = new Uint32Array(groups);
      for (let i = 0; i < groups; i++) {
        const g = sub + 16 + i * 12;
        starts[i] = this.dv.getUint32(g);
        ends[i] = this.dv.getUint32(g + 4);
        gids[i] = this.dv.getUint32(g + 8);
      }
      return (cp) => {
        let lo = 0;
        let hi = groups - 1;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          if (cp < starts[mid]!) hi = mid - 1;
          else if (cp > ends[mid]!) lo = mid + 1;
          else {
            const gid = gids[mid]! + (cp - starts[mid]!);
            return gid < this.numGlyphs ? gid : 0;
          }
        }
        return 0;
      };
    }
    if (f4 !== null) {
      const sub = f4;
      const segX2 = this.dv.getUint16(sub + 6);
      const ends = sub + 14;
      const starts = ends + segX2 + 2;
      const deltas = starts + segX2;
      const ranges = deltas + segX2;
      return (cp) => {
        if (cp > 0xffff) return 0;
        for (let i = 0; i < segX2; i += 2) {
          const end = this.dv.getUint16(ends + i);
          if (cp > end) continue;
          const start = this.dv.getUint16(starts + i);
          if (cp < start) return 0;
          const delta = this.dv.getUint16(deltas + i);
          const ro = this.dv.getUint16(ranges + i);
          if (ro === 0) return (cp + delta) & 0xffff;
          const g = this.dv.getUint16(ranges + i + ro + (cp - start) * 2);
          return g === 0 ? 0 : (g + delta) & 0xffff;
        }
        return 0;
      };
    }
    throw new FontError('Unicode の cmap がありません。');
  }

  private glyphRange(gid: number): [number, number] {
    const loca = this.table('loca').offset;
    if (this.locaLong) return [this.dv.getUint32(loca + gid * 4), this.dv.getUint32(loca + gid * 4 + 4)];
    return [this.dv.getUint16(loca + gid * 2) * 2, this.dv.getUint16(loca + gid * 2 + 2) * 2];
  }

  /** 複合字形が参照する部品字形 */
  componentsOf(gid: number): number[] {
    const [a, b] = this.glyphRange(gid);
    if (b <= a) return [];
    const glyf = this.table('glyf').offset + a;
    if (this.dv.getInt16(glyf) >= 0) return [];
    const out: number[] = [];
    let p = glyf + 10;
    for (;;) {
      const flags = this.dv.getUint16(p);
      out.push(this.dv.getUint16(p + 2));
      p += 4 + (flags & 0x0001 ? 4 : 2);
      if (flags & 0x0008) p += 2;
      else if (flags & 0x0040) p += 4;
      else if (flags & 0x0080) p += 8;
      if (!(flags & 0x0020)) break;
    }
    return out;
  }

  /**
   * 指定字形（と複合字形の部品、.notdef）だけを残したフォントを作る。字形 ID は元のまま。
   * @param cmapEntries サブセットの cmap に入れる [コードポイント, 字形ID]
   */
  subset(gids: Iterable<number>, cmapEntries: [number, number][]): Uint8Array {
    const keep = new Set<number>([0]);
    const stack = [...gids];
    while (stack.length) {
      const g = stack.pop()!;
      if (g < 0 || g >= this.numGlyphs || keep.has(g)) continue;
      keep.add(g);
      stack.push(...this.componentsOf(g));
    }
    for (const g of [...keep]) for (const c of this.componentsOf(g)) keep.add(c);

    // glyf / loca（long 形式）
    const glyfSrc = this.table('glyf').offset;
    const parts: Uint8Array[] = [];
    const loca = new Uint8Array((this.numGlyphs + 1) * 4);
    const locaDv = new DataView(loca.buffer);
    let off = 0;
    for (let g = 0; g < this.numGlyphs; g++) {
      locaDv.setUint32(g * 4, off);
      if (!keep.has(g)) continue;
      const [a, b] = this.glyphRange(g);
      if (b <= a) continue;
      const data = this.bytes.subarray(glyfSrc + a, glyfSrc + b);
      parts.push(data);
      off += data.byteLength;
      const pad = (4 - (data.byteLength % 4)) % 4; // 字形境界を 4 バイト揃え
      if (pad) {
        parts.push(new Uint8Array(pad));
        off += pad;
      }
    }
    locaDv.setUint32(this.numGlyphs * 4, off);
    const glyf = concatBytes(parts);

    const head = this.copyTable('head');
    const headDv = new DataView(head.buffer);
    headDv.setUint32(8, 0); // checkSumAdjustment（後で再計算）
    headDv.setInt16(50, 1); // indexToLocFormat = long

    const post = this.tables.has('post') ? this.copyTable('post').slice(0, 32) : null;
    if (post) new DataView(post.buffer).setUint32(0, 0x00030000); // 字形名を持たない形式 3

    const out: Record<string, Uint8Array> = {
      cmap: buildCmapTable(cmapEntries),
      glyf,
      head,
      hhea: this.copyTable('hhea'),
      hmtx: this.copyTable('hmtx'),
      loca,
      maxp: this.copyTable('maxp'),
    };
    for (const t of ['name', 'OS/2', 'cvt ', 'fpgm', 'prep', 'gasp']) if (this.tables.has(t)) out[t] = this.copyTable(t);
    if (post) out.post = post;
    return writeSfnt(out);
  }

  private copyTable(tag: string): Uint8Array<ArrayBuffer> {
    const t = this.table(tag);
    return this.bytes.slice(t.offset, t.offset + t.length);
  }
}

function concatBytes(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.byteLength;
  }
  return out;
}

/** cmap：(3,1) 形式 4（BMP）と (3,10) 形式 12（全域）。 */
function buildCmapTable(entries: [number, number][]): Uint8Array {
  const sorted = [...new Map(entries).entries()].sort((a, b) => a[0] - b[0]);
  const bmp = sorted.filter(([cp]) => cp <= 0xfffe);

  // 形式 4：1文字1区間（idDelta 方式）＋終端 0xFFFF
  const segCount = bmp.length + 1;
  const f4Len = 16 + segCount * 8;
  const f4 = new DataView(new ArrayBuffer(f4Len));
  f4.setUint16(0, 4);
  f4.setUint16(2, f4Len);
  f4.setUint16(4, 0);
  f4.setUint16(6, segCount * 2);
  const pow = 2 ** Math.floor(Math.log2(segCount));
  f4.setUint16(8, pow * 2);
  f4.setUint16(10, Math.log2(pow));
  f4.setUint16(12, segCount * 2 - pow * 2);
  const endOff = 14;
  const startOff = endOff + segCount * 2 + 2;
  const deltaOff = startOff + segCount * 2;
  const rangeOff = deltaOff + segCount * 2;
  bmp.forEach(([cp, gid], i) => {
    f4.setUint16(endOff + i * 2, cp);
    f4.setUint16(startOff + i * 2, cp);
    f4.setUint16(deltaOff + i * 2, (gid - cp) & 0xffff);
    f4.setUint16(rangeOff + i * 2, 0);
  });
  const last = segCount - 1;
  f4.setUint16(endOff + last * 2, 0xffff);
  f4.setUint16(startOff + last * 2, 0xffff);
  f4.setUint16(deltaOff + last * 2, 1);
  f4.setUint16(rangeOff + last * 2, 0);

  // 形式 12
  const f12Len = 16 + sorted.length * 12;
  const f12 = new DataView(new ArrayBuffer(f12Len));
  f12.setUint16(0, 12);
  f12.setUint32(4, f12Len);
  f12.setUint32(12, sorted.length);
  sorted.forEach(([cp, gid], i) => {
    f12.setUint32(16 + i * 12, cp);
    f12.setUint32(20 + i * 12, cp);
    f12.setUint32(24 + i * 12, gid);
  });

  const header = new DataView(new ArrayBuffer(4 + 2 * 8));
  header.setUint16(0, 0);
  header.setUint16(2, 2);
  header.setUint16(4, 3);
  header.setUint16(6, 1);
  header.setUint32(8, 20);
  header.setUint16(12, 3);
  header.setUint16(14, 10);
  header.setUint32(16, 20 + f4Len);
  return concatBytes([new Uint8Array(header.buffer), new Uint8Array(f4.buffer), new Uint8Array(f12.buffer)]);
}

function checksum(data: Uint8Array): number {
  const padded = data.byteLength % 4 ? concatBytes([data, new Uint8Array(4 - (data.byteLength % 4))]) : data;
  const dv = new DataView(padded.buffer, padded.byteOffset, padded.byteLength);
  let sum = 0;
  for (let i = 0; i < padded.byteLength; i += 4) sum = (sum + dv.getUint32(i)) >>> 0;
  return sum;
}

function writeSfnt(tables: Record<string, Uint8Array>): Uint8Array {
  const tags = Object.keys(tables).sort();
  const n = tags.length;
  const headerLen = 12 + n * 16;
  let offset = headerLen;
  const records: { tag: string; offset: number; length: number; sum: number }[] = [];
  for (const tag of tags) {
    const data = tables[tag]!;
    records.push({ tag, offset, length: data.byteLength, sum: checksum(data) });
    offset += Math.ceil(data.byteLength / 4) * 4;
  }
  const out = new Uint8Array(offset);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x00010000);
  dv.setUint16(4, n);
  const pow = 2 ** Math.floor(Math.log2(n));
  dv.setUint16(6, pow * 16);
  dv.setUint16(8, Math.log2(pow));
  dv.setUint16(10, n * 16 - pow * 16);
  records.forEach((r, i) => {
    const p = 12 + i * 16;
    for (let k = 0; k < 4; k++) out[p + k] = r.tag.charCodeAt(k);
    dv.setUint32(p + 4, r.sum);
    dv.setUint32(p + 8, r.offset);
    dv.setUint32(p + 12, r.length);
    out.set(tables[r.tag]!, r.offset);
  });
  const headRec = records.find((r) => r.tag === 'head');
  if (headRec) dv.setUint32(headRec.offset + 8, (0xb1b0afba - checksum(out)) >>> 0);
  return out;
}

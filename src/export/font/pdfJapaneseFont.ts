// 日本語フォントを PDF に埋め込む（Type0 / CIDFontType2、Identity-H、字形 ID 保持サブセット）。
// pdf-lib は文書構造・描画オペレータのみ使用し、フォント処理は ttf.ts で行う（ttf.ts 冒頭の背景を参照）。
import {
  beginText,
  endText,
  moveText,
  PDFArray,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFString,
  popGraphicsState,
  pushGraphicsState,
  setFillingColor,
  setFontAndSize,
  showText,
  type Color,
  type PDFDocument,
  type PDFPage,
  type PDFRef,
} from 'pdf-lib';
import { TrueTypeFont } from './ttf';

function hex4(n: number): string {
  return n.toString(16).toUpperCase().padStart(4, '0');
}

function utf16Hex(cp: number): string {
  if (cp <= 0xffff) return hex4(cp);
  const v = cp - 0x10000;
  return hex4(0xd800 + (v >> 10)) + hex4(0xdc00 + (v & 0x3ff));
}

export class PdfJapaneseFont {
  private readonly ref: PDFRef;
  private readonly used = new Map<number, number>(); // gid → コードポイント（ToUnicode 用）
  private readonly pageNames = new WeakMap<PDFPage, PDFName>();
  private finalized = false;
  readonly ttf: TrueTypeFont;

  constructor(
    private readonly doc: PDFDocument,
    fontBytes: Uint8Array,
  ) {
    this.ttf = new TrueTypeFont(fontBytes);
    this.ref = doc.context.nextRef();
  }

  /** フォントにない文字（.notdef になる）。制御文字・異体字セレクタは除く。 */
  missing(text: string): string[] {
    const out = new Set<string>();
    for (const ch of text) {
      const cp = ch.codePointAt(0)!;
      if (cp < 0x20 || (cp >= 0xfe00 && cp <= 0xfe0f) || (cp >= 0xe0100 && cp <= 0xe01ef)) continue;
      if (this.ttf.glyphId(cp) === 0) out.add(ch);
    }
    return [...out];
  }

  private gids(text: string): number[] {
    const out: number[] = [];
    for (const ch of text) {
      const cp = ch.codePointAt(0)!;
      if (cp < 0x20 || (cp >= 0xfe00 && cp <= 0xfe0f) || (cp >= 0xe0100 && cp <= 0xe01ef)) continue;
      out.push(this.ttf.glyphId(cp));
    }
    return out;
  }

  widthOfTextAtSize(text: string, size: number): number {
    const upm = this.ttf.metrics.unitsPerEm;
    return this.gids(text).reduce((w, g) => w + this.ttf.advance(g), 0) * (size / upm);
  }

  heightAtSize(size: number): number {
    const m = this.ttf.metrics;
    return ((m.ascender - m.descender) / m.unitsPerEm) * size;
  }

  private encode(text: string): PDFHexString {
    if (this.finalized) throw new Error('フォント確定後は描画できません。');
    let hex = '';
    for (const ch of text) {
      const cp = ch.codePointAt(0)!;
      if (cp < 0x20 || (cp >= 0xfe00 && cp <= 0xfe0f) || (cp >= 0xe0100 && cp <= 0xe01ef)) continue;
      const gid = this.ttf.glyphId(cp);
      if (gid !== 0 && !this.used.has(gid)) this.used.set(gid, cp);
      hex += hex4(gid);
    }
    return PDFHexString.of(hex);
  }

  drawText(page: PDFPage, text: string, opt: { x: number; y: number; size: number; color?: Color }): void {
    let name = this.pageNames.get(page);
    if (!name) {
      name = page.node.newFontDictionary('JF', this.ref);
      this.pageNames.set(page, name);
    }
    const ops = [pushGraphicsState(), beginText()];
    if (opt.color) ops.push(setFillingColor(opt.color));
    ops.push(setFontAndSize(name, opt.size), moveText(opt.x, opt.y), showText(this.encode(text)), endText(), popGraphicsState());
    page.pushOperators(...ops);
  }

  /** 全描画の後、保存前に 1 回呼ぶ。使用字形だけのサブセットを埋め込む。 */
  finalize(): void {
    if (this.finalized) return;
    this.finalized = true;
    const ctx = this.doc.context;
    const m = this.ttf.metrics;
    const k = 1000 / m.unitsPerEm;
    const gids = [...this.used.keys()].sort((a, b) => a - b);
    const subset = this.ttf.subset(gids, gids.map((g) => [this.used.get(g)!, g]));

    // サブセットタグ（使用字形から決まる 6 文字）
    let h = 2166136261;
    for (const g of gids) h = Math.imul(h ^ g, 16777619) >>> 0;
    let tag = '';
    for (let i = 0; i < 6; i++) {
      tag += String.fromCharCode(65 + (h % 26));
      h = Math.floor(h / 26) + i * 7919;
    }
    const baseFont = `${tag}+${m.postscriptName}`;

    const fontFile = ctx.flateStream(subset, { Length1: subset.byteLength });
    const fontFileRef = ctx.register(fontFile);

    const descriptor = ctx.obj({
      Type: 'FontDescriptor',
      FontName: baseFont,
      Flags: 4,
      FontBBox: m.bbox.map((v) => Math.round(v * k)),
      ItalicAngle: m.italicAngle,
      Ascent: Math.round(m.ascender * k),
      Descent: Math.round(m.descender * k),
      CapHeight: Math.round(m.capHeight * k),
      StemV: 80,
      FontFile2: fontFileRef,
    });
    const descriptorRef = ctx.register(descriptor);

    // W 配列：[gid [w]] の列（.notdef も含める）
    const w = PDFArray.withContext(ctx);
    for (const g of [0, ...gids]) {
      w.push(PDFNumber.of(g));
      const inner = PDFArray.withContext(ctx);
      inner.push(PDFNumber.of(Math.round(this.ttf.advance(g) * k)));
      w.push(inner);
    }
    const cidFont = ctx.obj({
      Type: 'Font',
      Subtype: 'CIDFontType2',
      BaseFont: baseFont,
      CIDSystemInfo: ctx.obj({ Registry: PDFString.of('Adobe'), Ordering: PDFString.of('Identity'), Supplement: 0 }),
      FontDescriptor: descriptorRef,
      DW: 1000,
      W: w,
      CIDToGIDMap: 'Identity',
    });
    const cidRef = ctx.register(cidFont);

    // ToUnicode（コピー・検索用）
    const lines: string[] = [];
    for (let i = 0; i < gids.length; i += 100) {
      const chunk = gids.slice(i, i + 100);
      lines.push(`${chunk.length} beginbfchar`);
      for (const g of chunk) lines.push(`<${hex4(g)}> <${utf16Hex(this.used.get(g)!)}>`);
      lines.push('endbfchar');
    }
    const cmap = [
      '/CIDInit /ProcSet findresource begin',
      '12 dict begin',
      'begincmap',
      '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
      '/CMapName /Adobe-Identity-UCS def',
      '/CMapType 2 def',
      '1 begincodespacerange',
      '<0000> <FFFF>',
      'endcodespacerange',
      ...lines,
      'endcmap',
      'CMapName currentdict /CMap defineresource pop',
      'end',
      'end',
    ].join('\n');
    const toUnicodeRef = ctx.register(ctx.flateStream(new TextEncoder().encode(cmap)));

    const type0 = ctx.obj({
      Type: 'Font',
      Subtype: 'Type0',
      BaseFont: baseFont,
      Encoding: 'Identity-H',
      DescendantFonts: [cidRef],
      ToUnicode: toUnicodeRef,
    }) as PDFDict;
    ctx.assign(this.ref, type0);
  }
}

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, PDFRawStream, decodePDFRawStream, rgb } from 'pdf-lib';
import { TrueTypeFont } from './ttf';
import { PdfJapaneseFont } from './pdfJapaneseFont';

const FONT = new Uint8Array(readFileSync(resolve(import.meta.dirname, '../../../public/fonts/NotoSansJP-Regular.ttf')));
const reference = fontkit.create(FONT);
const SAMPLE = '学籍番号 0012345 氏名 検証 髙﨑 𠮷子 歩行速度 (m/s) 1.30 −50.0% 両脚支持（%周期）、。AB 0123456789';

describe('TrueTypeFont', () => {
  const ttf = new TrueTypeFont(FONT);

  it('メトリクス・字形数', () => {
    expect(ttf.metrics.unitsPerEm).toBe(reference.unitsPerEm);
    expect(ttf.numGlyphs).toBe(reference.numGlyphs);
    expect(ttf.metrics.postscriptName).toBe('NotoSansJP-Regular');
  });

  it('cmap が fontkit（基準）と一致（異体字・サロゲートペアを含む）', () => {
    for (const ch of SAMPLE) {
      const cp = ch.codePointAt(0)!;
      expect(ttf.glyphId(cp), ch).toBe(reference.glyphForCodePoint(cp).id);
    }
    expect(ttf.glyphId('髙'.codePointAt(0)!)).not.toBe(ttf.glyphId('高'.codePointAt(0)!));
  });

  it('送り幅が fontkit と一致', () => {
    for (const ch of SAMPLE) {
      const g = ttf.glyphId(ch.codePointAt(0)!);
      expect(ttf.advance(g)).toBe(reference.getGlyph(g).advanceWidth);
    }
  });

  it('未収録文字は 0（.notdef）', () => {
    expect(ttf.glyphId(0x10ffff)).toBe(0);
  });

  it('サブセット：字形 ID と輪郭を保持し、未使用字形は空、サイズは小さい', () => {
    const text = '歩行解析 髙﨑𠮷 0123';
    const entries: [number, number][] = [...text].map((c) => [c.codePointAt(0)!, ttf.glyphId(c.codePointAt(0)!)]);
    const sub = ttf.subset(
      entries.map((e) => e[1]),
      entries,
    );
    expect(sub.byteLength).toBeLessThan(200_000);
    const f = fontkit.create(sub);
    expect(f.numGlyphs).toBe(reference.numGlyphs);
    for (const [cp, gid] of entries) {
      expect(f.glyphForCodePoint(cp).id).toBe(gid);
      expect(f.getGlyph(gid).path.toSVG()).toBe(reference.getGlyph(gid).path.toSVG());
    }
    const unused = ttf.glyphId('猫'.codePointAt(0)!);
    expect(f.getGlyph(unused).path.toSVG()).toBe('');
    expect(reference.getGlyph(unused).path.toSVG()).not.toBe('');
    // サブセット自体も自前パーサーで読め、cmap が一致
    const again = new TrueTypeFont(sub);
    for (const [cp, gid] of entries) expect(again.glyphId(cp)).toBe(gid);
  });
});

describe('PdfJapaneseFont', () => {
  it('PDF に字形 ID（Identity-H）と ToUnicode を書き込む', async () => {
    const doc = await PDFDocument.create();
    const jf = new PdfJapaneseFont(doc, FONT);
    const page = doc.addPage([595, 200]);
    jf.drawText(page, '髙﨑 𠮷子 0123', { x: 20, y: 100, size: 20, color: rgb(0, 0, 0) });
    expect(jf.missing('髙﨑𠮷\u{10FFFF}')).toEqual(['\u{10FFFF}']);
    jf.finalize();
    const bytes = await doc.save();
    const loaded = await PDFDocument.load(bytes);

    const texts: string[] = [];
    for (const [, obj] of loaded.context.enumerateIndirectObjects()) {
      if (obj instanceof PDFRawStream) {
        try {
          texts.push(new TextDecoder('latin1').decode(decodePDFRawStream(obj).decode()));
        } catch {
          /* フォント本体など */
        }
      }
    }
    const content = texts.find((t) => t.includes('Tj'))!;
    const gid = (c: string) => reference.glyphForCodePoint(c.codePointAt(0)!).id.toString(16).toUpperCase().padStart(4, '0');
    expect(content).toContain(`<${gid('髙')}${gid('﨑')}`);
    const toUnicode = texts.find((t) => t.includes('beginbfchar'))!;
    expect(toUnicode).toContain(`<${gid('髙')}> <9AD9>`);
    expect(toUnicode).toContain(`<${gid('𠮷')}> <D842DFB7>`);
  });

  // 目視確認用：PDF_VISUAL_OUT=出力先.pdf を指定すると見本 PDF を書き出す（ビューアで字形・幅を確認する）
  it.runIf(!!process.env.PDF_VISUAL_OUT)('目視確認用の見本 PDF', async () => {
    const doc = await PDFDocument.create();
    const reg = new PdfJapaneseFont(doc, FONT);
    const bold = new PdfJapaneseFont(doc, new Uint8Array(readFileSync(resolve(import.meta.dirname, '../../../public/fonts/NotoSansJP-Bold.ttf'))));
    const page = doc.addPage([595, 260]);
    bold.drawText(page, '高髙 崎﨑 吉𠮷 学籍（太字）', { x: 20, y: 200, size: 36 });
    reg.drawText(page, 'AB 0123456789 x0123 −50.0% (m/s)', { x: 20, y: 140, size: 28, color: rgb(0.12, 0.37, 0.75) });
    reg.drawText(page, '学籍番号 0012345 氏名 検証 髙﨑 𠮷子 歩行速度 1.30 m/s 両脚支持（%周期）、。', { x: 20, y: 90, size: 14 });
    const w = reg.widthOfTextAtSize('幅確認ここまで', 14);
    reg.drawText(page, '幅確認ここまで', { x: 20, y: 50, size: 14 });
    page.drawLine({ start: { x: 20 + w, y: 45 }, end: { x: 20 + w, y: 65 }, thickness: 1, color: rgb(1, 0, 0) });
    reg.finalize();
    bold.finalize();
    const { writeFileSync } = await import('node:fs');
    writeFileSync(process.env.PDF_VISUAL_OUT!, await doc.save());
  });

  it('幅の計算は字形置換をしない（数字は常に同じ幅）', async () => {
    const doc = await PDFDocument.create();
    const jf = new PdfJapaneseFont(doc, FONT);
    expect(jf.widthOfTextAtSize('AB 0123', 10)).toBeCloseTo(jf.widthOfTextAtSize('AB ', 10) + jf.widthOfTextAtSize('0123', 10), 9);
    expect(jf.widthOfTextAtSize('0', 10)).toBeCloseTo((reference.glyphForCodePoint(0x30).advanceWidth / 1000) * 10, 9);
  });
});

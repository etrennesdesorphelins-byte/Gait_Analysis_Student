// 日本語フォント（Noto Sans JP, SIL OFL 1.1）を自己配信から読み込む。
// PDF への埋め込みは font/pdfJapaneseFont.ts（pdf-lib の fontkit 経路は使わない。理由は font/ttf.ts 冒頭）。
import type { PDFDocument } from 'pdf-lib';
import { PdfJapaneseFont } from './font/pdfJapaneseFont';
import { TrueTypeFont } from './font/ttf';

const base = import.meta.env.BASE_URL;
const cache = new Map<string, Promise<Uint8Array>>();

function load(file: string): Promise<Uint8Array> {
  let p = cache.get(file);
  if (!p) {
    p = fetch(`${base}fonts/${file}`).then(async (r) => {
      if (!r.ok) throw new Error(`フォントを読み込めません（${r.status}）`);
      return new Uint8Array(await r.arrayBuffer());
    });
    p.catch(() => cache.delete(file));
    cache.set(file, p);
  }
  return p;
}

export interface JapaneseFonts {
  regular: PdfJapaneseFont;
  bold: PdfJapaneseFont;
  /** 全描画後・保存前に呼ぶ */
  finalize(): void;
}

export async function loadJapaneseFonts(doc: PDFDocument): Promise<JapaneseFonts> {
  const [r, b] = await Promise.all([load('NotoSansJP-Regular.ttf'), load('NotoSansJP-Bold.ttf')]);
  const regular = new PdfJapaneseFont(doc, r);
  const bold = new PdfJapaneseFont(doc, b);
  return {
    regular,
    bold,
    finalize() {
      regular.finalize();
      bold.finalize();
    },
  };
}

let checker: Promise<TrueTypeFont> | null = null;

/** フォントに字形がない文字を返す（氏名の外字などの事前警告用）。 */
export async function missingGlyphs(text: string): Promise<string[]> {
  checker ??= load('NotoSansJP-Regular.ttf').then((b) => new TrueTypeFont(b));
  const font = await checker;
  const missing = new Set<string>();
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (cp < 0x20 || (cp >= 0xfe00 && cp <= 0xfe0f) || (cp >= 0xe0100 && cp <= 0xe01ef)) continue;
    if (font.glyphId(cp) === 0) missing.add(ch);
  }
  return [...missing];
}

import { PDFDocument, rgb, type PDFPage, type PDFImage } from 'pdf-lib';
import { $, busy, log, setupCommon } from './common';
import { loadJapaneseFonts, missingGlyphs } from '../src/export/pdfFonts';
import type { PdfJapaneseFont } from '../src/export/font/pdfJapaneseFont';
import { reportFileName } from '../src/export/filename';
import { wrapText } from '../src/export/textWrap';
import { canShareFile, downloadBlob, shareFile } from '../src/export/saveBlob';

setupCommon('技術検証3：日本語PDF');

const A4 = { w: 595.28, h: 841.89 };
const MM = 72 / 25.4;
const MARGIN = 14 * MM;
const BLUE = rgb(0.12, 0.37, 0.75);
const ORANGE = rgb(0.9, 0.45, 0.05);

let lastFile: File | null = null;

function header(page: PDFPage, font: PdfJapaneseFont, sid: string, name: string, n: number, total: number): void {
  font.drawText(page, `学籍番号 ${sid}　氏名 ${name}`, { x: MARGIN, y: A4.h - MARGIN, size: 9 });
  font.drawText(page, '歩行動作分析 解析資料（技術検証）', { x: A4.w - MARGIN - font.widthOfTextAtSize('歩行動作分析 解析資料（技術検証）', 9), y: A4.h - MARGIN, size: 9 });
  page.drawLine({ start: { x: MARGIN, y: A4.h - MARGIN - 4 }, end: { x: A4.w - MARGIN, y: A4.h - MARGIN - 4 }, thickness: 0.5 });
  const footer = `${n} / ${total}`;
  font.drawText(page, footer, { x: (A4.w - font.widthOfTextAtSize(footer, 9)) / 2, y: MARGIN - 12, size: 9 });
}

/** 合成の「歩行写真」（全身が入った横長フレームから人物部分を切り出す想定） */
async function syntheticPhoto(i: number): Promise<Uint8Array> {
  const c = new OffscreenCanvas(540, 960);
  const g = c.getContext('2d')!;
  g.fillStyle = '#dfe6ee';
  g.fillRect(0, 0, 540, 960);
  g.fillStyle = '#9aa7b4';
  g.fillRect(0, 900, 540, 60);
  const phase = (i / 10) * Math.PI * 2;
  g.strokeStyle = '#223';
  g.lineWidth = 18;
  g.lineCap = 'round';
  const hip = { x: 270, y: 520 };
  g.beginPath();
  g.arc(270, 160, 60, 0, Math.PI * 2);
  g.stroke();
  g.beginPath();
  g.moveTo(270, 230);
  g.lineTo(hip.x, hip.y);
  for (const s of [1, -1]) {
    const a = Math.sin(phase) * 0.45 * s;
    const knee = { x: hip.x + Math.sin(a) * 190, y: hip.y + Math.cos(a) * 190 };
    g.moveTo(hip.x, hip.y);
    g.lineTo(knee.x, knee.y);
    g.lineTo(knee.x + Math.sin(a - 0.2 * s) * 190, Math.min(890, knee.y + 190));
  }
  g.stroke();
  g.fillStyle = '#000';
  g.font = '40px sans-serif';
  g.fillText(`${i * 10}%`, 20, 60);
  const blob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
  return new Uint8Array(await blob.arrayBuffer());
}

function drawFit(page: PDFPage, img: PDFImage, x: number, y: number, w: number, h: number): void {
  // 縦横比を保持し、原画素より大きく引き伸ばさない（1px ≦ 1pt）
  const s = Math.min(w / img.width, h / img.height, 1);
  const dw = img.width * s;
  const dh = img.height * s;
  page.drawImage(img, { x: x + (w - dw) / 2, y: y + (h - dh) / 2, width: dw, height: dh });
}

async function generate(): Promise<void> {
  const sid = ($('sid') as HTMLInputElement).value.trim();
  const name = ($('sname') as HTMLInputElement).value.trim();
  const withImages = ($('withImages') as HTMLInputElement).checked;
  const miss = await missingGlyphs(sid + name);
  if (miss.length) log(`フォントにない文字：${miss.join(' ')}（PDFでは表示できません）`, 'warn');
  else log('氏名・学籍番号の全文字がフォントに収録されています', 'ok');

  const t0 = performance.now();
  const doc = await PDFDocument.create();
  doc.setTitle(`歩行解析レポート ${sid}`);
  doc.setCreator('歩行動作分析学習支援Webアプリ');
  doc.setProducer('pdf-lib');
  const fonts = await loadJapaneseFonts(doc);
  const { regular, bold } = fonts;
  log(`フォント読込・埋込準備 ${(performance.now() - t0).toFixed(0)} ms`);

  const total = 4;
  // p1：表
  const p1 = doc.addPage([A4.w, A4.h]);
  header(p1, regular, sid, name, 1, total);
  let y = A4.h - MARGIN - 36;
  bold.drawText(p1, '1. 時間距離因子（検証用の架空値）', { x: MARGIN, y, size: 14 });
  y -= 26;
  const rows = [
    ['指標', '快適速度', '低速度', '差', '変化率'],
    ['歩行速度 (m/s)', '1.30', '0.65', '−0.65', '−50.0%'],
    ['平均歩幅 (m)', '0.650', '0.500', '−0.150', '−23.1%'],
    ['歩行率 (歩/分)', '120.0', '78.0', '−42.0', '−35.0%'],
    ['歩行比 (m/(歩/分))', '0.00542', '0.00641', '+0.00099', '+18.3%'],
    ['両脚支持 (%周期)', '20.0', '28.0', '+8.0 %pt', '—'],
  ];
  const colX = [MARGIN, MARGIN + 170, MARGIN + 250, MARGIN + 330, MARGIN + 420];
  for (const [ri, r] of rows.entries()) {
    r.forEach((cell, ci) => (ri === 0 ? bold : regular).drawText(p1, cell, { x: colX[ci]!, y, size: 11 }));
    p1.drawLine({ start: { x: MARGIN, y: y - 5 }, end: { x: A4.w - MARGIN, y: y - 5 }, thickness: 0.3, color: rgb(0.6, 0.6, 0.6) });
    y -= 20;
  }
  y -= 16;
  const note =
    '本資料は1歩行周期の2次元動画解析による推定値であり、身長補正（立脚中期の身体高を身長と仮定）・遠近法・骨格推定誤差の影響を受けます。研究・診断用の精度は保証しません。「（括弧）」や句読点、。の禁則処理と、長い文章の折り返しを確認するための文です。';
  for (const line of wrapText(note, A4.w - 2 * MARGIN, (s) => regular.widthOfTextAtSize(s, 10))) {
    regular.drawText(p1, line, { x: MARGIN, y, size: 10 });
    y -= 15;
  }

  // p2：ベクターグラフ
  const p2 = doc.addPage([A4.w, A4.h]);
  header(p2, regular, sid, name, 2, total);
  bold.drawText(p2, '2. 膝関節屈曲角度（架空波形）', { x: MARGIN, y: A4.h - MARGIN - 36, size: 14 });
  const gx = MARGIN + 30;
  const gy = A4.h - MARGIN - 300;
  const gw = A4.w - 2 * MARGIN - 40;
  const gh = 220;
  p2.drawRectangle({ x: gx, y: gy, width: gw, height: gh, borderWidth: 0.6, borderColor: rgb(0, 0, 0) });
  for (let k = 0; k <= 10; k++) {
    const x = gx + (gw * k) / 10;
    p2.drawLine({ start: { x, y: gy }, end: { x, y: gy + gh }, thickness: 0.2, color: rgb(0.8, 0.8, 0.8) });
    regular.drawText(p2, `${k * 10}`, { x: x - 6, y: gy - 14, size: 8 });
  }
  regular.drawText(p2, '歩行周期 (%)', { x: gx + gw / 2 - 25, y: gy - 28, size: 9 });
  regular.drawText(p2, '角度 (°)', { x: MARGIN - 4, y: gy + gh + 6, size: 9 });
  const knee = (p: number, slow: boolean) => (slow ? 0.8 : 1) * (5 + 15 * Math.exp(-(((p - 12) / 7) ** 2)) + 55 * Math.exp(-(((p - 72) / 12) ** 2)));
  for (const [slow, color, dash] of [
    [false, BLUE, undefined],
    [true, ORANGE, [4, 3]],
  ] as const) {
    for (let p = 0; p < 100; p++) {
      p2.drawLine({
        start: { x: gx + (gw * p) / 100, y: gy + (gh * knee(p, slow)) / 70 },
        end: { x: gx + (gw * (p + 1)) / 100, y: gy + (gh * knee(p + 1, slow)) / 70 },
        thickness: 1.4,
        color,
        dashArray: dash ? [...dash] : undefined,
      });
    }
  }
  regular.drawText(p2, '— 快適速度（青・実線）　- - 低速度（橙・破線）', { x: gx, y: gy + gh + 6, size: 9 });

  // p3, p4：写真
  let imageMs = 0;
  if (withImages) {
    const t1 = performance.now();
    for (const [pi, label] of [
      [3, '快適速度'],
      [4, '低速度'],
    ] as const) {
      const pg = doc.addPage([A4.w, A4.h]);
      header(pg, regular, sid, name, pi, total);
      bold.drawText(pg, `${pi}. ${label}：0〜100%（10%毎）の連続写真`, { x: MARGIN, y: A4.h - MARGIN - 36, size: 14 });
      const cols = 4;
      const cellW = (A4.w - 2 * MARGIN) / cols;
      const cellH = 190;
      for (let i = 0; i <= 10; i++) {
        const img = await doc.embedJpg(await syntheticPhoto(i));
        const cx = MARGIN + (i % cols) * cellW;
        const cy = A4.h - MARGIN - 56 - Math.floor(i / cols + 1) * (cellH + 14);
        drawFit(pg, img, cx + 3, cy + 12, cellW - 6, cellH - 12);
        regular.drawText(pg, `${i * 10}%（実 ${(i * 10 + 0.4).toFixed(1)}%、t=${(i * 0.1).toFixed(3)} s）`, { x: cx + 4, y: cy, size: 7.5 });
      }
    }
    imageMs = performance.now() - t1;
  } else {
    for (const pi of [3, 4]) header(doc.addPage([A4.w, A4.h]), regular, sid, name, pi, total);
  }

  const t2 = performance.now();
  fonts.finalize(); // 使用字形だけのサブセットを埋め込む
  const bytes = await doc.save();
  const saveMs = performance.now() - t2;
  const totalMs = performance.now() - t0;
  const fileName = reportFileName(sid, name);
  lastFile = new File([bytes as Uint8Array<ArrayBuffer>], fileName, { type: 'application/pdf' });
  log(`PDF生成 ${totalMs.toFixed(0)} ms（画像 ${imageMs.toFixed(0)} ms、保存 ${saveMs.toFixed(0)} ms）、${(bytes.byteLength / 1e6).toFixed(2)} MB`, 'ok');
  log(`ファイル名：${fileName}`);
  log(`共有シートでのファイル共有：${canShareFile(lastFile) ? '可能' : '不可'}`);
  $('info').textContent = `${(bytes.byteLength / 1e6).toFixed(2)} MB`;
  ($('share') as HTMLButtonElement).disabled = !canShareFile(lastFile);
  ($('download') as HTMLButtonElement).disabled = false;
  ($('open') as HTMLButtonElement).disabled = false;
}

$('gen').addEventListener('click', (e) => void busy(e.currentTarget as HTMLButtonElement, generate));
$('share').addEventListener('click', (e) =>
  void busy(e.currentTarget as HTMLButtonElement, async () => {
    if (!lastFile) return;
    const ok = await shareFile(lastFile);
    log(ok ? '共有シート：完了' : '共有シート：キャンセル', ok ? 'ok' : 'warn');
  }),
);
$('download').addEventListener('click', () => {
  if (!lastFile) return;
  downloadBlob(lastFile, lastFile.name);
  log('ダウンロードを実行（保存先・ファイル名を確認してください）');
});
$('open').addEventListener('click', () => {
  if (!lastFile) return;
  const url = URL.createObjectURL(lastFile);
  const w = window.open(url, '_blank');
  log(w ? '新しいタブで表示' : 'ポップアップがブロックされました', w ? 'info' : 'warn');
  setTimeout(() => URL.revokeObjectURL(url), 120_000);
});
$('resOk').addEventListener('click', () => log('利用者確認：保存・表示できた（日本語も正常）', 'ok'));
$('resNg').addEventListener('click', () => log('利用者確認：保存・表示できない、または文字化け', 'ng'));

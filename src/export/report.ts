// R09：日本語 PDF 解析資料（要件 §10、技術提案 §9）。A4、全ページに学籍番号・氏名・ページ番号。
// 本人の連続写真（骨格なし必須）・イベント画像・補正画像を各条件に掲載。値は結果画面と同じ関数で計算する。
import { PDFDocument, rgb, type Color, type PDFImage, type PDFPage } from 'pdf-lib';
import { version as APP_VERSION } from '../../package.json';
import { angleAxis, fmt, fmtPeak, fmtSigned, frameAtPercent, kinematicRows, phaseBands, segments, spatiotemporalRows } from '../analysis/resultRows';
import { effectivePose, JOINT_AXIS, JOINT_LABEL, JOINTS, type TrialAnalysis } from '../analysis/trialAnalysis';
import { CONDITION_LABEL, CONDITIONS, parseHeight, resolveCalibration, type AppState } from '../app/state';
import { EVENT_LABEL_JA } from '../domain/spatiotemporal';
import { EVENT_KEYS, type Condition } from '../domain/types';
import { LANDMARK_KEYS, type LandmarkKey } from '../pose/landmarks';
import { reportFileName } from './filename';
import type { PdfJapaneseFont } from './font/pdfJapaneseFont';
import { cropAround, neededWidth, renderPhoto } from './photo';
import { loadJapaneseFonts } from './pdfFonts';
import { wrapText } from './textWrap';

const A4 = { w: 595.28, h: 841.89 };
const MM = 72 / 25.4;
const M = 13 * MM;
const TOP = A4.h - M - 22; // ヘッダの下
const BOTTOM = M + 10; // フッタの上
const BLACK = rgb(0, 0, 0);
const GRAY = rgb(0.4, 0.43, 0.47);
const LIGHT = rgb(0.92, 0.94, 0.96);
const COLOR: Record<Condition, Color> = { comfortable: rgb(0.12, 0.37, 0.75), slow: rgb(0.76, 0.37, 0.0) };
const DASH: Record<Condition, number[] | undefined> = { comfortable: undefined, slow: [5, 3] };

export interface ReportInput {
  state: AppState;
  analyses: Record<Condition, TrialAnalysis>;
  skeletonPhotos: boolean;
  now: Date;
  onProgress?: (message: string) => void;
}

export interface ReportOutput {
  bytes: Uint8Array;
  pages: number;
  fileName: string;
}

class Writer {
  page!: PDFPage;
  y = TOP;
  constructor(
    readonly doc: PDFDocument,
    readonly regular: PdfJapaneseFont,
    readonly bold: PdfJapaneseFont,
  ) {}

  newPage(title: string): void {
    this.page = this.doc.addPage([A4.w, A4.h]);
    this.y = TOP;
    this.text(title, { size: 14, bold: true });
    this.y -= 6;
  }

  ensure(h: number, title: string): void {
    if (this.y - h < BOTTOM) this.newPage(`${title}（続き）`);
  }

  text(s: string, o: { size?: number; bold?: boolean; x?: number; color?: Color; advance?: boolean } = {}): void {
    const size = o.size ?? 9.5;
    const font = o.bold ? this.bold : this.regular;
    font.drawText(this.page, s, { x: o.x ?? M, y: this.y - size, size, color: o.color ?? BLACK });
    if (o.advance !== false) this.y -= size * 1.45;
  }

  paragraph(s: string, o: { size?: number; color?: Color; indent?: number } = {}): void {
    const size = o.size ?? 8.5;
    const x = M + (o.indent ?? 0);
    for (const line of wrapText(s, A4.w - M - x, (t) => this.regular.widthOfTextAtSize(t, size))) {
      this.text(line, { size, x, color: o.color ?? BLACK });
    }
  }

  /** 列：幅（pt）と揃え。rows の 1 要素が文字列配列なら通常行、{ group } なら区切り行 */
  table(cols: { w: number; align?: 'l' | 'r' }[], header: string[], rows: (string[] | { group: string })[], size = 8.5, title = ''): void {
    const lh = size * 1.55;
    const totalW = cols.reduce((a, c) => a + c.w, 0);
    const drawRow = (cells: string[], bold: boolean) => {
      let x = M;
      cells.forEach((cell, i) => {
        const c = cols[i]!;
        const font = bold ? this.bold : this.regular;
        const w = font.widthOfTextAtSize(cell, size);
        const tx = c.align === 'r' ? x + c.w - 4 - w : x + 3;
        font.drawText(this.page, cell, { x: tx, y: this.y - size - 1, size });
        x += c.w;
      });
      this.y -= lh;
      this.page.drawLine({ start: { x: M, y: this.y + 2 }, end: { x: M + totalW, y: this.y + 2 }, thickness: 0.3, color: rgb(0.8, 0.82, 0.85) });
    };
    this.page.drawRectangle({ x: M, y: this.y - lh + 2, width: totalW, height: lh, color: LIGHT });
    drawRow(header, true);
    for (const r of rows) {
      if (this.y - lh < BOTTOM) {
        this.newPage(`${title}（続き）`);
        this.page.drawRectangle({ x: M, y: this.y - lh + 2, width: totalW, height: lh, color: LIGHT });
        drawRow(header, true);
      }
      if (Array.isArray(r)) drawRow(r, false);
      else {
        this.bold.drawText(this.page, r.group, { x: M + 3, y: this.y - size - 1, size, color: GRAY });
        this.y -= lh;
      }
    }
    this.y -= 4;
  }
}

function fmtDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function drawFit(page: PDFPage, img: PDFImage, x: number, y: number, w: number, h: number): { w: number; h: number } {
  // 縦横比を保持し、1px ≦ 1pt（引き伸ばさない）
  const s = Math.min(w / img.width, h / img.height, 1);
  const dw = img.width * s;
  const dh = img.height * s;
  page.drawImage(img, { x: x + (w - dw) / 2, y: y + (h - dh), width: dw, height: dh });
  return { w: dw, h: dh };
}

function drawChart(w: Writer, joint: (typeof JOINTS)[number], an: Record<Condition, TrialAnalysis>, height: number): void {
  const page = w.page;
  const gx = M + 34;
  const gw = A4.w - M - gx - 4;
  const gh = height - 52;
  w.text(`${JOINT_LABEL[joint]}（°、${JOINT_AXIS[joint]}）`, { size: 10, bold: true });
  const top = w.y - 18; // E2〜E4 のラベル 2 段分
  const gy = top - gh;
  const axis = angleAxis(CONDITIONS.map((c) => an[c].normalized[joint]));
  const X = (p: number) => gx + (gw * p) / 100;
  const Y = (v: number) => gy + (gh * (v - axis.min)) / (axis.max - axis.min);
  page.drawRectangle({ x: gx, y: gy, width: gw, height: gh, borderWidth: 0.6, borderColor: GRAY });
  for (const v of axis.ticks) {
    page.drawLine({ start: { x: gx, y: Y(v) }, end: { x: gx + gw, y: Y(v) }, thickness: v === 0 ? 0.8 : 0.25, color: v === 0 ? GRAY : rgb(0.85, 0.87, 0.9) });
    const s = `${v}`;
    w.regular.drawText(page, s, { x: gx - 4 - w.regular.widthOfTextAtSize(s, 7.5), y: Y(v) - 2.5, size: 7.5, color: GRAY });
  }
  for (let p = 0; p <= 100; p += 10) {
    page.drawLine({ start: { x: X(p), y: gy }, end: { x: X(p), y: gy - 3 }, thickness: 0.5, color: GRAY });
    const s = `${p}`;
    w.regular.drawText(page, s, { x: X(p) - w.regular.widthOfTextAtSize(s, 7.5) / 2, y: gy - 11, size: 7.5, color: GRAY });
  }
  w.regular.drawText(page, '歩行周期 (%)', { x: gx + gw - 52, y: gy - 21, size: 7.5, color: GRAY });
  CONDITIONS.forEach((c, ci) => {
    const a = an[c];
    (['contraTO', 'contraIC', 'to'] as const).forEach((k) => {
      const x = X(a.eventPct[k]);
      page.drawLine({ start: { x, y: gy }, end: { x, y: gy + gh }, thickness: 0.6, color: COLOR[c], dashArray: [1.5, 2], opacity: 0.8 });
      const name = k === 'contraTO' ? 'E2' : k === 'contraIC' ? 'E3' : 'E4';
      w.regular.drawText(page, name, { x: x - 5, y: gy + gh + 2 + ci * 8, size: 6.5, color: COLOR[c] });
    });
    for (const seg of segments(a.normalized[joint])) {
      if (seg.length === 1) {
        page.drawCircle({ x: X(seg[0]!.p), y: Y(seg[0]!.v), size: 1.2, color: COLOR[c] });
        continue;
      }
      // drawSvgPath は y 軸を反転するため、(X, −Y) で指定して原点 (0, 0) に描く
      const d = seg.map((q, i) => `${i ? 'L' : 'M'}${X(q.p).toFixed(2)} ${(-Y(q.v)).toFixed(2)}`).join(' ');
      page.drawSvgPath(d, { x: 0, y: 0, borderColor: COLOR[c], borderWidth: 1.4, borderDashArray: DASH[c] });
    }
  });
  w.y = gy - 26;
}

/** 写真 1 枚分（フレーム → JPEG → PDF 画像） */
async function photo(
  doc: PDFDocument,
  state: AppState,
  cond: Condition,
  frameIndex: number,
  opts: { skeleton: boolean; calibration?: boolean; maxHeight: number; cropWidth?: number },
): Promise<PDFImage> {
  const t = state.trials[cond];
  const loaded = t.loaded!;
  const bmp = await loaded.cache.get(frameIndex);
  const eff = effectivePose(t.pose!, t.edits, frameIndex, state.lowConfidencePolicy);
  const cal = opts.calibration && t.calibration?.top && t.calibration.floor ? { top: t.calibration.top, floor: t.calibration.floor } : null;
  // 切り出しは自動推定点も含めた全点の左右範囲で決める（欠測でも人物を欠かさない）
  const raw = t.pose!.frames[frameIndex - t.pose!.first] ?? null;
  const xs = LANDMARK_KEYS.flatMap((k) => [eff.pose[k]?.xPx, raw?.[k]?.xPx]).filter((x): x is number => x !== undefined);
  if (cal) xs.push(cal.top[0], cal.floor[0]);
  const crop = cropAround(bmp.width, bmp.height, xs, opts.cropWidth);
  const bytes = await renderPhoto(bmp, {
    crop,
    maxHeight: opts.maxHeight,
    pose: opts.skeleton ? eff.pose : null,
    manual: new Set(Object.keys(t.edits[frameIndex] ?? {}) as LandmarkKey[]),
    threshold: t.pose!.settings.threshold,
    calibration: cal,
  });
  return doc.embedJpg(bytes);
}

/** 条件内の全写真で共通の切り出し幅（同じ縮尺で並べて比較できるように） */
function condCropWidth(state: AppState, cond: Condition): number {
  const t = state.trials[cond];
  const v = t.loaded!.video;
  const run = t.pose!;
  let w = 0.6 * v.height;
  for (let i = run.first; i <= run.last; i++) {
    const eff = effectivePose(run, t.edits, i, state.lowConfidencePolicy);
    const raw = run.frames[i - run.first];
    const xs = LANDMARK_KEYS.flatMap((k) => [eff.pose[k]?.xPx, raw?.[k]?.xPx]).filter((x): x is number => x !== undefined);
    const n = neededWidth(v.height, xs);
    if (Number.isFinite(n)) w = Math.max(w, n);
  }
  return Math.min(v.width, w);
}

export async function buildReport(input: ReportInput): Promise<ReportOutput> {
  const { state, analyses: an, now } = input;
  const progress = input.onProgress ?? (() => {});
  const side = state.side!;
  const st = state.student;
  const height = parseHeight(st.heightText).value;
  const doc = await PDFDocument.create();
  doc.setTitle(`歩行動作分析 解析資料 ${st.id}`);
  doc.setProducer(`歩行動作分析 学習支援 ${APP_VERSION}`);
  doc.setCreator('歩行動作分析 学習支援（端末内で生成）');
  const fonts = await loadJapaneseFonts(doc);
  const w = new Writer(doc, fonts.regular, fonts.bold);
  const sideJa = side === 'right' ? '右' : '左';

  // ---- 1. 基本情報・時間距離因子 ----
  progress('数値のページを作成中…');
  w.newPage('1. 解析情報と時間距離因子');
  const info: [string, string][] = [
    ['学籍番号', st.id],
    ['氏名', st.name],
    ['身長', height === null ? '—' : `${height} m`],
    ['解析側', `${sideJa}（両条件共通）`],
    ['解析日時', fmtDate(now)],
    ['アプリ版・解析ID', `${APP_VERSION}・${state.analysisId}`],
  ];
  for (const [k, v] of info) {
    w.text(k, { size: 9.5, color: GRAY, advance: false });
    w.text(v, { size: 9.5, x: M + 90 });
  }
  w.y -= 4;
  const colW = (A4.w - 2 * M) / 2;
  const yStart = w.y;
  let yMin = w.y;
  CONDITIONS.forEach((c, i) => {
    const t = state.trials[c];
    const v = t.loaded!.video;
    const cal = resolveCalibration(state, c);
    const a = an[c];
    w.y = yStart;
    const x = M + i * colW;
    w.text(`■ ${CONDITION_LABEL[c]}（${c === 'comfortable' ? '青・実線' : '橙・破線'}）`, { size: 10, bold: true, x, color: COLOR[c] });
    const lines = [
      `動画：${t.loaded!.file.name}`,
      `画像 ${v.width}×${v.height}・約 ${fmt(v.timing.estimatedFps, 1)} fps・${fmt(v.durationSec, 1)} 秒`,
      `歩行の向き：${t.direction === 1 ? '左→右' : '右→左'}・解析 #${t.pose!.first}〜#${t.pose!.last}（${a.quality.frames} 枚）`,
      `骨格推定：${t.pose!.settings.model === 'full' ? 'Full' : 'Lite'}・${t.pose!.delegateUsed}・入力長辺 ${t.pose!.settings.inputLongSide}px`,
      `距離補正：${cal.mPerPx === null ? '未補正' : `${cal.mPerPx.toFixed(6)} m/px（${cal.source === 'shared' ? '快適速度と共通' : 'この動画で補正'}）`}`,
      `手動修正 ${a.quality.manualPoints} 点・除外 ${a.quality.lowExcluded} 点・欠測 ${a.quality.missing} 点`,
    ];
    for (const l of lines) {
      const s = [...l].length > 44 ? `${[...l].slice(0, 43).join('')}…` : l;
      w.text(s, { size: 8, x: x + 6 });
    }
    yMin = Math.min(yMin, w.y);
  });
  w.y = yMin - 6;
  const stRows = spatiotemporalRows(an.comfortable.spatiotemporal, an.slow.spatiotemporal, side);
  let group = '';
  const rows: (string[] | { group: string })[] = [];
  for (const r of stRows) {
    if (r.group !== group) {
      group = r.group;
      rows.push({ group });
    }
    const unit = r.unit ? ` ${r.unit}` : '';
    rows.push([
      `${r.label}${r.unit ? `（${r.unit}）` : ''}`,
      fmt(r.comfortable, r.digits),
      fmt(r.slow, r.digits),
      r.isPercent ? `${fmtSigned(r.delta, r.digits)} %pt` : `${fmtSigned(r.delta, r.digits)}${r.delta === null ? '' : unit}`,
      r.isPercent ? '—' : r.changePct === null ? '算出不可' : `${fmtSigned(r.changePct, 1)} %`,
    ]);
  }
  w.table(
    [{ w: 190 }, { w: 75, align: 'r' }, { w: 75, align: 'r' }, { w: 95, align: 'r' }, { w: A4.w - 2 * M - 435, align: 'r' }],
    ['項目', '快適速度', '低速度', '差（低−快）', '変化率'],
    rows,
    8.3,
    '1. 解析情報と時間距離因子',
  );
  w.paragraph('距離・速度は、立脚中期の身体高を身長と仮定した補正による推定値です。変化率＝100×（低速度÷快適速度−1）。割合の差は百分点（%pt）。—は算出不可（欠測・未補正など）。', { size: 7.5, color: GRAY });

  // ---- 2. 角度グラフ ----
  progress('グラフのページを作成中…');
  w.newPage(`2. 関節角度の比較（${sideJa}側・矢状面投影）`);
  w.text('━ 快適速度（青・実線）　╍ 低速度（橙・破線）　縦の点線：各条件の E2・E3・E4　横軸：E1＝0%、E5＝100%（選択カーソルなし）', { size: 7.5, color: GRAY });
  const chartH = (w.y - BOTTOM - 40) / 3;
  for (const j of JOINTS) drawChart(w, j, an, chartH);
  w.paragraph('角度は実フレーム間を直線補間した値で、欠測区間は線を切っています。同じ周期%でも、条件によって同じ歩行相とは限りません。', { size: 7.5, color: GRAY });

  // ---- 3. 代表値・歩行相・品質・限界 ----
  w.newPage('3. 代表値・歩行相・品質と限界');
  let joint = '';
  const krows: (string[] | { group: string })[] = [];
  for (const r of kinematicRows(an.comfortable, an.slow)) {
    if (r.joint !== joint) {
      joint = r.joint;
      krows.push({ group: `${JOINT_LABEL[r.joint]}（${JOINT_AXIS[r.joint]}）` });
    }
    krows.push([r.label, fmtPeak(r.comfortable), fmtPeak(r.slow), fmtSigned(r.delta, 1)]);
  }
  w.table([{ w: 160 }, { w: 120, align: 'r' }, { w: 120, align: 'r' }, { w: A4.w - 2 * M - 400, align: 'r' }], ['代表値（括弧内は出現時期の周期%）', '快適速度', '低速度', '差（°）'], krows, 8.3, '3. 代表値');
  w.paragraph('ピークは実フレームから抽出。立脚後半の最小＝E2とE4の時間中点〜E4の最小値（立脚終期とは断定しない）。荷重応答期＝E1〜E2、遊脚期＝E4〜E5。', { size: 7.5, color: GRAY });
  w.y -= 4;
  w.text('歩行相（基準側の1周期）', { size: 10, bold: true });
  for (const c of CONDITIONS) {
    const barX = M + 70;
    const barW = A4.w - M - barX;
    const bh = 16;
    w.regular.drawText(w.page, CONDITION_LABEL[c], { x: M, y: w.y - bh / 2 - 3, size: 8.5, color: COLOR[c] });
    for (const b of phaseBands(an[c])) {
      const x = barX + (barW * b.from) / 100;
      const bw = (barW * (b.to - b.from)) / 100;
      const fill = b.kind === 'swing' ? rgb(1, 1, 1) : b.kind === 'ss' ? rgb(0.75, 0.8, 0.88) : rgb(0.45, 0.52, 0.62);
      w.page.drawRectangle({ x, y: w.y - bh, width: bw, height: bh, color: fill, borderColor: BLACK, borderWidth: 0.5 });
      const label = `${b.label} ${(b.to - b.from).toFixed(1)}%`;
      const size = 7;
      if (w.regular.widthOfTextAtSize(label, size) < bw - 2) {
        w.regular.drawText(w.page, label, { x: x + 2, y: w.y - bh + 5, size, color: b.kind === 'ds' ? rgb(1, 1, 1) : BLACK });
      }
    }
    w.y -= bh + 5;
  }
  w.y -= 4;
  w.text('品質・設定', { size: 10, bold: true });
  const q = (c: Condition) => an[c].quality;
  w.table(
    [{ w: 220 }, { w: 130, align: 'r' }, { w: A4.w - 2 * M - 350, align: 'r' }],
    ['項目', '快適速度', '低速度'],
    [
      ['解析フレーム数', `${q('comfortable').frames}`, `${q('slow').frames}`],
      ['手動修正（点 / フレーム）', `${q('comfortable').manualPoints} / ${q('comfortable').manualFrames}`, `${q('slow').manualPoints} / ${q('slow').manualFrames}`],
      ['低信頼度で除外した点（解析側）', `${q('comfortable').lowExcluded}`, `${q('slow').lowExcluded}`],
      ['欠測の点（解析側）', `${q('comfortable').missing}`, `${q('slow').missing}`],
      ...JOINTS.map((j) => [`${JOINT_LABEL[j]}角度の欠測フレーム`, `${q('comfortable').angleMissing[j]}`, `${q('slow').angleMissing[j]}`]),
    ],
    8.3,
    '3. 品質',
  );
  w.paragraph(`低信頼度の自動推定点：${state.lowConfidencePolicy === 'exclude' ? '信頼度 0.5 未満を欠測として除外（学生が確認・修正した点は手動点として使用）' : 'そのまま使用'}。信頼度はモデルの目安で、実際の誤差を表しません。`, { size: 7.5 });
  for (const c of CONDITIONS) for (const m of [...an[c].quality.messages, ...an[c].spatiotemporal.warnings]) w.paragraph(`${CONDITION_LABEL[c]}：${m}`, { size: 7.5 });
  w.y -= 4;
  w.ensure(120, '3. 品質と限界');
  w.text('この資料の限界', { size: 10, bold: true });
  for (const s of [
    '各条件 1 歩行周期のみの解析であり、代表性・再現性は保証しない。',
    '1 台のカメラによる 2 次元（矢状面）投影の解析であり、回旋・側方の動き、カメラとの距離による誤差を含む。股関節は体幹と大腿のなす相当角で、骨盤基準の解剖学的角度ではない。',
    '距離・速度は身長を基準とした簡易補正の推定値で、姿勢・靴・遠近法の影響を受ける。速度は接地位置間の距離から求め、身体重心の移動速度ではない。',
    '骨格は MediaPipe による自動推定と学生の手動修正による。正常・異常の判定や考察は行っていない。この資料は学生が書く考察レポートとは別の自動生成資料である。',
  ]) {
    w.paragraph(`・${s}`, { size: 8 });
  }
  w.paragraph('未対応（この版）：歩幅の前方/後方成分、TLA相当角、下腿前傾角、足部クリアランス、角速度、歩行戦略マップ、詳細8イベント。', { size: 7.5, color: GRAY });

  // ---- 4〜：写真 ----
  const cols = 4;
  const cellW = (A4.w - 2 * M) / cols;
  const photoPages = async (c: Condition, skeleton: boolean, title: string) => {
    const a = an[c];
    w.newPage(title);
    w.paragraph('各時期の時刻に最も近い実フレーム（補間なし）。括弧内は実フレームの実際の周期%・番号・撮影時刻。', { size: 7.5, color: GRAY });
    const cellH = (w.y - BOTTOM - 3 * 14) / 3;
    const y0 = w.y;
    const cropWidth = condCropWidth(state, c);
    for (let i = 0; i <= 10; i++) {
      progress(`${CONDITION_LABEL[c]}の連続写真 ${i + 1}/11${skeleton ? '（骨格あり）' : ''}`);
      const f = frameAtPercent(a, i * 10);
      const img = await photo(doc, state, c, f.frameIndex, { skeleton, maxHeight: 640, cropWidth });
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = M + col * cellW;
      const yTop = y0 - row * (cellH + 14);
      const fit = drawFit(w.page, img, x + 2, yTop - cellH, cellW - 4, cellH);
      w.regular.drawText(w.page, `${i * 10}%（実 ${fmt(f.actualPct, 1)}%・#${f.frameIndex}・${f.t.toFixed(3)} s）`, { x: x + 3, y: yTop - fit.h - 9, size: 6.8 });
    }
  };
  const eventPage = async (c: Condition) => {
    const t = state.trials[c];
    w.newPage(`${CONDITION_LABEL[c]}：歩行イベントと身長補正の画像`);
    const ecols = 3;
    const ew = (A4.w - 2 * M) / ecols;
    const eh = (w.y - BOTTOM - 2 * 26) / 2;
    const y0 = w.y;
    const cropWidth = condCropWidth(state, c);
    const items: { frame: number; label: string; calibration?: boolean }[] = EVENT_KEYS.map((k, i) => ({
      frame: t.events[k]!.index,
      label: `E${i + 1} ${EVENT_LABEL_JA[side][k]}（#${t.events[k]!.index}・${t.events[k]!.captureSec.toFixed(3)} s・${fmt(an[c].eventPct[k], 1)}%）`,
    }));
    const cal = t.calibration;
    const shared = c === 'slow' && state.slowCalibrationMode === 'shared';
    if (cal?.top && cal.floor && !shared) items.push({ frame: cal.frame.index, label: `身長補正（#${cal.frame.index}・頭頂＝赤、床＝緑）`, calibration: true });
    for (let i = 0; i < items.length; i++) {
      const it = items[i]!;
      progress(`${CONDITION_LABEL[c]}のイベント画像 ${i + 1}/${items.length}`);
      const img =
        it.calibration
          ? await calibrationPhoto(doc, state, c, it.frame, cropWidth)
          : await photo(doc, state, c, it.frame, { skeleton: false, maxHeight: 720, cropWidth });
      const col = i % ecols;
      const row = Math.floor(i / ecols);
      const x = M + col * ew;
      const yTop = y0 - row * (eh + 26);
      const fit = drawFit(w.page, img, x + 2, yTop - eh, ew - 4, eh);
      const lines = wrapText(it.label, ew - 6, (s) => w.regular.widthOfTextAtSize(s, 7));
      lines.slice(0, 2).forEach((l, li) => w.regular.drawText(w.page, l, { x: x + 3, y: yTop - fit.h - 9 - li * 9, size: 7 }));
    }
    if (shared) {
      w.y = y0 - 2 * (eh + 26);
      w.paragraph('低速度の距離補正は、快適速度の補正画像の係数を共通に使用（同じ撮影条件であることを学生が確認）。', { size: 7.5, color: GRAY });
    }
  };
  for (const [pi, c] of CONDITIONS.map((c, i) => [i, c] as const)) {
    await photoPages(c, false, `${4 + pi * 2}. ${CONDITION_LABEL[c]}：連続写真（0〜100%、10%毎）`);
    await eventPage(c);
  }
  if (input.skeletonPhotos) {
    for (const c of CONDITIONS) await photoPages(c, true, `${CONDITION_LABEL[c]}：連続写真（骨格重畳・修正後の座標）`);
  }

  // ---- ヘッダ・フッタ（全ページ） ----
  const pages = doc.getPages();
  pages.forEach((page, i) => {
    const left = `学籍番号 ${st.id}　氏名 ${st.name}`;
    fonts.regular.drawText(page, left, { x: M, y: A4.h - M - 4, size: 9 });
    const right = '歩行動作分析 解析資料';
    fonts.regular.drawText(page, right, { x: A4.w - M - fonts.regular.widthOfTextAtSize(right, 9), y: A4.h - M - 4, size: 9, color: GRAY });
    page.drawLine({ start: { x: M, y: A4.h - M - 9 }, end: { x: A4.w - M, y: A4.h - M - 9 }, thickness: 0.5, color: GRAY });
    const foot = `${i + 1} / ${pages.length}`;
    fonts.regular.drawText(page, foot, { x: (A4.w - fonts.regular.widthOfTextAtSize(foot, 8.5)) / 2, y: M - 8, size: 8.5, color: GRAY });
  });

  progress('PDF を保存中…');
  fonts.finalize();
  const bytes = await doc.save();
  return { bytes, pages: pages.length, fileName: reportFileName(st.id, st.name) };
}

async function calibrationPhoto(doc: PDFDocument, state: AppState, cond: Condition, frameIndex: number, cropWidth: number): Promise<PDFImage> {
  const t = state.trials[cond];
  const bmp = await t.loaded!.cache.get(frameIndex);
  const cal = t.calibration!;
  const raw = t.pose && frameIndex >= t.pose.first && frameIndex <= t.pose.last ? t.pose.frames[frameIndex - t.pose.first] : null;
  const xs = [cal.top![0], cal.floor![0], ...LANDMARK_KEYS.map((k) => raw?.[k]?.xPx).filter((x): x is number => x !== undefined)];
  const bytes = await renderPhoto(bmp, { crop: cropAround(bmp.width, bmp.height, xs, cropWidth), maxHeight: 720, calibration: { top: cal.top!, floor: cal.floor! } });
  return doc.embedJpg(bytes);
}

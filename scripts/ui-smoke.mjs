// 本体画面の通し試験（PC 補助）。iPad 相当のタッチ・画面サイズで、合成動画を使って
// 学生情報 → 動画・解析側 → 距離補正（タップ）→ 5イベント を操作する。
// 使い方：VITE_E2E=1 npm run build && npm run preview（別ターミナル）→ node scripts/ui-smoke.mjs [baseURL]
// VITE_E2E=1 のビルドでは、人物のいない合成動画に骨格データを注入して手動修正・結果・PDF まで試験する。
// 公開版（フックなし）に対しては 1〜5 のみ試験する（UI_E2E_REQUIRED=1 で失敗扱い）。
// 環境変数 UI_SHOTS=フォルダ でスクリーンショットを保存。
import { chromium } from 'playwright-core';
import { join } from 'node:path';

const base = process.argv[2] ?? 'http://localhost:4173/Gait_Analysis_Student/';
const shots = process.env.UI_SHOTS;
const origin = new URL(base).origin;
const failures = [];
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? 'msedge', headless: true });
const context = await browser.newContext({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2, hasTouch: true, isMobile: false });
const foreign = [];
context.on('request', (r) => {
  const u = r.url();
  if (!/^(edge|chrome|about|blob|data):/.test(u) && !u.startsWith(origin)) foreign.push(u);
});

// 合成動画（人物なし）を検証ページで生成して取り出す
const gen = await context.newPage();
await gen.goto(base + 'spikes/pose.html');
const b64 = await gen.evaluate(async () => {
  const syn = await window.__makeSyntheticVideo({ frames: 120, fps: 60, width: 1280, height: 720, keyInterval: 30 });
  const buf = new Uint8Array(await syn.blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
});
await gen.close();
const video = { name: 'synthetic.mp4', mimeType: 'video/mp4', buffer: Buffer.from(b64, 'base64') };

const page = await context.newPage();
const problems = [];
page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
page.on('pageerror', (e) => problems.push(e.message));
page.on('dialog', (d) => d.accept());
const shot = async (name) => shots && (await page.screenshot({ path: join(shots, `ui-${name}.png`), fullPage: false }));
const expectText = async (text, label) => {
  try {
    await page.getByText(text).first().waitFor({ timeout: 15_000 });
  } catch {
    failures.push(`${label}: 「${text}」が表示されない`);
  }
};

await page.goto(base);
// 1. 学生情報
await page.getByLabel('学籍番号').fill('0012345');
await page.getByLabel('氏名').fill('検証 髙﨑');
await page.getByLabel('身長（m）').fill('1.70');
await page.locator('.check input').check();
await shot('1-student');
await page.getByRole('button', { name: '次へ：動画の選択' }).click();

// 2. 動画
await page.getByRole('radio', { name: '右', exact: true }).click();
const inputs = page.locator('input[type=file]');
await inputs.nth(0).setInputFiles(video);
await inputs.nth(1).setInputFiles(video);
await expectText('120枚', '動画読込');
await page.locator('.trial-comfortable').getByRole('radio', { name: '左 → 右' }).tap();
await page.locator('.trial-slow').getByRole('radio', { name: '左 → 右' }).tap();
await page.waitForTimeout(800);
await shot('2-video');
await page.getByRole('button', { name: '次へ：距離補正' }).click();

// 3. 距離補正：タッチで頭頂・床をタップ
await page.getByRole('button', { name: 'このフレームで補正する' }).first().click();
const stage = page.locator('.viewer-stage').first();
await page.waitForTimeout(500);
const box = await stage.boundingBox();
// 画像の (640, 100) と (640, 600) をタップ → 500 px → k = 1.70/500 = 0.0034
await page.touchscreen.tap(box.x + (box.width * 640) / 1280, box.y + (box.height * 100) / 720);
await page.waitForTimeout(200);
await page.touchscreen.tap(box.x + (box.width * 640) / 1280, box.y + (box.height * 600) / 720);
await page.waitForTimeout(300);
const kText = await page.locator('.meta').first().innerText();
const k = Number(/([\d.]+) m\/px/.exec(kText)?.[1]);
console.log(`補正係数（期待 0.0034 前後、タップ精度による誤差あり）: ${k}`);
if (!(Math.abs(k - 0.0034) < 0.0034 * 0.01)) failures.push(`補正係数が期待値から外れる: ${k}`);
// ピンチ相当：拡大ボタン後もタップ座標が元画像座標になること
await page.getByRole('button', { name: '拡大' }).first().click();
await page.getByRole('button', { name: '拡大' }).first().click();
await page.getByRole('radio', { name: /^床/ }).first().tap();
const box2 = await stage.boundingBox();
const layer = await page.locator('.viewer-overlay').first().boundingBox();
// 拡大は表示中央基準なので、拡大後も表示範囲内に残る画像点 (640, 400) をタップする
const tx = layer.x + (layer.width * 640) / 1280;
const ty = layer.y + (layer.height * 400) / 720;
const inside = tx > box2.x && tx < box2.x + box2.width && ty > box2.y && ty < box2.y + box2.height;
if (!inside) failures.push(`拡大後のタップ点が表示範囲外: (${tx}, ${ty})`);
const frameBefore = await page.locator('.meta').first().innerText();
await page.touchscreen.tap(tx, ty);
await page.waitForTimeout(300);
const metaAfter = await page.locator('.meta').first().innerText();
const k2 = Number(/([\d.]+) m\/px/.exec(metaAfter)?.[1]);
const k2Expected = 1.7 / 300; // 頭頂 y=100 → 床 y=400 の 300 px
console.log(`拡大後に床を y=400 へ再タップした係数: ${k2}（期待 ${k2Expected.toFixed(6)}、stage ${Math.round(box2.width)}px）`);
if (!(Math.abs(k2 - k2Expected) < k2Expected * 0.01)) failures.push(`拡大時のタップ座標変換が不正: ${k2}`);
if (frameBefore.split('\n')[0] !== metaAfter.split('\n')[0]) console.log('注意: タップ前後で表示情報の1行目が変化');
// 元の床位置 (y=600) に戻す：縮小してからタップ
await page.getByRole('button', { name: '縮小' }).first().click();
await page.getByRole('button', { name: '縮小' }).first().click();
await page.getByRole('radio', { name: /^床/ }).first().tap();
const layer2 = await page.locator('.viewer-overlay').first().boundingBox();
await page.touchscreen.tap(layer2.x + (layer2.width * 640) / 1280, layer2.y + (layer2.height * 600) / 720);
await page.waitForTimeout(300);
const k3 = Number(/([\d.]+) m\/px/.exec(await page.locator('.meta').first().innerText())?.[1]);
if (!(Math.abs(k3 - 0.0034) < 0.0034 * 0.01)) failures.push(`縮小後の床再設定が不正: ${k3}`);
await page.locator('.check input').first().check(); // 同一撮影条件の確認
await shot('3-calibration');
await expectText('（共通）', '低速度の共通係数');
await page.getByRole('button', { name: '次へ：歩行イベント' }).click();

// 4. イベント：+10 ずつ進めて 5 イベントを設定（快適速度）
for (let i = 0; i < 5; i++) {
  await page.getByRole('button', { name: '10フレーム進む' }).click();
  await page.waitForTimeout(250);
  await page.getByRole('button', { name: 'この画像に設定' }).first().click();
  await page.waitForTimeout(150);
}
await expectText('歩行周期', 'イベント→時間系');
const meta = await page.locator('.panel .meta').innerText();
console.log(`イベント後の時間系:\n${meta}`);
// 10,20,30,40,50 フレーム（60fps）→ 周期 40/60 s = 0.667、歩行率 180
if (!meta.includes('0.667') || !meta.includes('180.0')) failures.push('イベントからの時間系の値が期待と異なる');
await shot('4-events');
// 順序エラーの検出：E3 を E1 より前に変更
await page.getByRole('button', { name: '10フレーム戻る' }).click();
await page.getByRole('button', { name: '10フレーム戻る' }).click();
await page.getByRole('button', { name: '10フレーム戻る' }).click();
await page.getByRole('button', { name: '10フレーム戻る' }).click();
await page.waitForTimeout(300);
await page.locator('.event-list li').nth(2).getByRole('button', { name: 'この画像に変更' }).click();
await expectText('順序エラー', '順序エラー検出');
await shot('5-order-error');
// E3 を 30 に戻す
await page.getByRole('button', { name: '10フレーム進む' }).click();
await page.getByRole('button', { name: '10フレーム進む' }).click();
await page.waitForTimeout(300);
await page.locator('.event-list li').nth(2).getByRole('button', { name: 'この画像に変更' }).click();
if (await page.getByText('順序エラー').count()) failures.push('E3 を戻しても順序エラーが残る');

// 5. 骨格推定（合成動画には人物がいないため、全フレーム「人物未検出」が正しい結果）
await page.getByRole('button', { name: '次へ', exact: true }).click();
await expectText('E1 #10 〜 E5 #50（41 枚、間引きなし）', '推定区間');
await page.getByRole('radio', { name: /^Lite/ }).tap();
await page.getByRole('radio', { name: /^低メモリ/ }).tap();
await page.getByRole('radio', { name: 'CPU', exact: true }).tap();
// 中止 → 再試行
await page.getByRole('button', { name: '推定を開始' }).click();
await page.getByRole('button', { name: '中止' }).waitFor({ timeout: 30000 });
if (!(await page.getByRole('button', { name: '全消去' }).isDisabled())) failures.push('推定中に全消去が押せる');
await page.getByRole('button', { name: '中止' }).click();
await expectText('推定を中止しました', '推定の中止');
const tPose = Date.now();
await page.getByRole('button', { name: '再試行' }).click();
try {
  await page.getByText('人物未検出 41 枚').waitFor({ timeout: 120000 });
  console.log(`骨格推定（Lite・CPU・640px、41枚）: ${((Date.now() - tPose) / 1000).toFixed(1)} s`);
} catch {
  failures.push('骨格推定が完了しない');
}
if (!(await page.locator('.chip.cond.comfortable').innerText()).includes('推定✓')) failures.push('進捗に推定✓が出ない');
await shot('7-pose');
// E5 を変えると推定結果が無効になる
await page.locator('.stepper button', { hasText: 'イベント' }).click();
await page.locator('.event-list li').nth(4).getByRole('button', { name: '表示' }).click();
await page.getByRole('button', { name: '1フレーム進む' }).click();
await page.waitForTimeout(300);
await page.locator('.event-list li').nth(4).getByRole('button', { name: 'この画像に変更' }).click();
await page.locator('.stepper button', { hasText: '骨格推定' }).click();
await expectText('以前の推定結果は使えません', 'E5 変更での推定無効化');

// 6〜8. 手動修正・結果・PDF。合成動画には人物がいないため、自動試験フック（VITE_E2E=1 のビルドのみ）で
// 歩行する棒人間の骨格データを推定結果として注入する。
if (!(await page.evaluate(() => !!window.__gaitE2E))) {
  // 公開版（フックなし）に対して実行した場合。6〜8 の通し試験には VITE_E2E=1 のビルドが必要
  console.log('注意：自動試験フックがないため、手動修正・結果・PDF の試験（6〜8）は省略しました。');
  if (process.env.UI_E2E_REQUIRED === '1') failures.push('自動試験フックがない（VITE_E2E=1 でビルドしてください）');
} else {
  await page.evaluate(async () => {
    const { dispatch, getState } = window.__gaitE2E;
    const ref = (v, i) => ({ index: i, ptsSec: v.frames[i].ptsSec, captureSec: v.frames[i].ptsSec - v.frames[0].ptsSec });
    const s0 = getState();
    const sv = s0.trials.slow.loaded.video;
    [12, 22, 32, 42, 52].forEach((i, k) => dispatch({ type: 'event', cond: 'slow', key: ['ic1', 'contraTO', 'contraIC', 'to', 'ic2'][k], frame: ref(sv, i) }));
    const deg = Math.PI / 180;
    const leg = (hip, p, len) => {
      const th = (25 * Math.cos(2 * Math.PI * p) - 5) * deg;
      const kf = (5 + 15 * Math.exp(-(((p - 0.12) / 0.07) ** 2)) + 55 * Math.exp(-(((p - 0.72) / 0.12) ** 2))) * deg;
      const knee = { x: hip.x + len * Math.sin(th), y: hip.y + len * Math.cos(th) };
      const ankle = { x: knee.x + len * Math.sin(th - kf), y: knee.y + len * Math.cos(th - kf) };
      const a = 10 * Math.sin(2 * Math.PI * p) * deg;
      const rot = (dx, dy) => ({ x: ankle.x + dx * Math.cos(a) - dy * Math.sin(a), y: ankle.y + dx * Math.sin(a) + dy * Math.cos(a) });
      return { knee, ankle, heel: rot(-15, 18), toe: rot(48, 20) };
    };
    const poseAt = (p, stride) => {
      const hip = { x: 200 + stride * p, y: 300 + 5 * Math.cos(4 * Math.PI * p) };
      const R = leg(hip, p, 160);
      const L = leg(hip, (p + 0.5) % 1, 160);
      const pt = (q, v = 0.9) => ({ xPx: q.x, yPx: q.y, visibility: v });
      return {
        rightShoulder: pt({ x: hip.x + 12, y: hip.y - 200 }), leftShoulder: pt({ x: hip.x + 8, y: hip.y - 200 }, 0.6),
        rightHip: pt(hip), leftHip: pt({ x: hip.x - 4, y: hip.y }, 0.6),
        rightKnee: pt(R.knee), leftKnee: pt(L.knee, 0.6), rightAnkle: pt(R.ankle), leftAnkle: pt(L.ankle, 0.6),
        rightHeel: pt(R.heel), leftHeel: pt(L.heel, 0.6),
        // 足趾は一部のフレームで低信頼度（除外の扱いを試験）
        rightToe: pt(R.toe, p > 0.3 && p < 0.36 ? 0.3 : 0.9), leftToe: pt(L.toe, 0.6),
      };
    };
    // 状態の反映（再描画）を待ってから読む
    await new Promise((r) => setTimeout(r, 100));
    const s = getState();
    for (const [cond, stride] of [['comfortable', 700], ['slow', 560]]) {
      const ev = s.trials[cond].events;
      const first = ev.ic1.index;
      const last = ev.ic2.index;
      const frames = [];
      for (let i = first; i <= last; i++) frames.push(poseAt((i - first) / (last - first), stride));
      dispatch({ type: 'poseDone', cond, run: { first, last, frames, settings: { model: 'lite', delegate: 'CPU', inputLongSide: 640, threshold: 0.5 }, delegateUsed: 'CPU', modelVersion: 'e2e-synthetic', elapsedMs: 0 } });
    }
  });
  if (!(await page.locator('.chip.cond.slow').innerText()).includes('推定✓')) failures.push('注入後に低速度の推定✓が出ない');

  // 6. 手動修正：ドラッグ → Undo → Redo → 全体リセット → Undo
  await page.locator('.stepper button', { hasText: '手動修正' }).click();
  await expectText('修正箇所一覧（0 点）', '修正前の一覧');
  const anglesText = async () => (await page.locator('.panel .meta').first().innerText()).replace(/\s+/g, ' ');
  const before = await anglesText();
  const knee = await page.evaluate(() => window.__gaitE2E.getState().trials.comfortable.pose.frames[0].rightKnee);
  const ov = await page.locator('.viewer-overlay').first().boundingBox();
  const kx = ov.x + (ov.width * knee.xPx) / 1280;
  const ky = ov.y + (ov.height * knee.yPx) / 720;
  await page.mouse.move(kx, ky);
  await page.mouse.down();
  await page.mouse.move(kx + 25, ky + 5, { steps: 6 });
  await page.mouse.up();
  await expectText('修正箇所一覧（1 点）', 'ドラッグで膝を修正');
  const after = await anglesText();
  console.log(`修正前: ${before}\n修正後: ${after}`);
  if (before === after) failures.push('ドラッグ後も角度表示が変わらない');
  await page.getByRole('button', { name: /元に戻す/ }).click();
  await expectText('修正箇所一覧（0 点）', 'Undo');
  if ((await anglesText()) !== before) failures.push('Undo 後に角度が元に戻らない');
  await page.getByRole('button', { name: /やり直す/ }).click();
  await expectText('修正箇所一覧（1 点）', 'Redo');
  // 選択した点を 1px 動かす・欠測にする
  await page.getByRole('button', { name: '右へ1px' }).click();
  await page.getByRole('radio', { name: '右踵' }).click();
  await page.getByRole('button', { name: '欠測にする' }).click();
  await expectText('修正箇所一覧（2 点）', '欠測指定');
  await page.getByRole('button', { name: '全体リセット' }).click();
  await expectText('修正箇所一覧（0 点）', '全体リセット');
  await page.getByRole('button', { name: /元に戻す/ }).click();
  await expectText('修正箇所一覧（2 点）', '全体リセットの Undo');
  await shot('8-edit');
  // 欠測にした踵は E1 のものではない（フレーム 10 の右踵＝E1 の接地点）ため、距離は算出される想定
  const e1heel = await page.evaluate(() => window.__gaitE2E.getState().trials.comfortable.edits[10]?.rightHeel);
  if (e1heel !== null) failures.push('E1（フレーム10）の右踵が欠測指定になっていない');

  // 7. 結果：E1 の踵を欠測にしたので快適速度の距離は「—」、低速度は数値
  await page.locator('.stepper button', { hasText: '結果比較' }).click();
  await expectText('時間距離因子', '結果画面');
  const speedRow = await page.locator('.result-table tr', { hasText: '歩行速度' }).first().innerText();
  console.log(`歩行速度の行: ${speedRow.replace(/\s+/g, ' ')}`);
  if (!/—/.test(speedRow)) failures.push('E1 の踵欠測なのに快適速度の速度が表示される');
  const cadRow = await page.locator('.result-table tr', { hasText: '歩行率' }).first().innerText();
  console.log(`歩行率の行: ${cadRow.replace(/\s+/g, ' ')}`);
  // 快適 E1=10, E5=51 → 41/60 s → 175.6 歩/分、低速度 40/60 s → 180.0
  if (!cadRow.includes('175.6') || !cadRow.includes('180.0')) failures.push('歩行率が期待値（175.6 / 180.0）と異なる');
  await page.locator('#cursor').fill('72');
  await expectText('72% の角度', 'カーソルのスライダー');
  const cur = await page.locator('.cursor-values').innerText();
  if (!/膝関節\s+-?\d+\.\d°\s+-?\d+\.\d°/.test(cur)) failures.push(`カーソル位置の膝角度が数値でない: ${cur}`);
  // グラフをタップしてカーソルを同期
  const svg = await page.locator('.chart svg').first().boundingBox();
  await page.mouse.click(svg.x + svg.width * (46 + (640 - 58) * 0.3) / 640, svg.y + svg.height / 2);
  await expectText('30% の角度', 'グラフのタップでカーソル同期');
  if ((await page.locator('.cursor-frame canvas').count()) < 2) failures.push('両条件の実フレーム画像が表示されない');
  await shot('9-results');

  // 8. PDF：作成 → ダウンロード
  await page.locator('.stepper button', { hasText: 'PDF・保存' }).click();
  await page.locator('label', { hasText: '骨格を重ねた連続写真' }).locator('input').check();
  const tPdf = Date.now();
  await page.getByRole('button', { name: 'PDF を作成' }).click();
  try {
    await page.getByText(/ページ・[\d.]+ MB/).waitFor({ timeout: 180_000 });
    console.log(`PDF 作成: ${((Date.now() - tPdf) / 1000).toFixed(1)} s・${(await page.locator('.made p').first().innerText()).replace(/\s+/g, ' ')}`);
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'ダウンロード' }).click()]);
    const pdfPath = join(shots ?? process.env.TEMP ?? '.', 'ui-report.pdf');
    await dl.saveAs(pdfPath);
    const { PDFDocument } = await import('pdf-lib');
    const { readFileSync } = await import('node:fs');
    const bytes = readFileSync(pdfPath);
    const doc = await PDFDocument.load(bytes);
    console.log(`PDF: ${dl.suggestedFilename()}・${doc.getPageCount()} ページ・${(bytes.length / 1e6).toFixed(2)} MB`);
    if (dl.suggestedFilename() !== '歩行解析レポート_0012345_検証_髙﨑.pdf') failures.push(`PDF のファイル名が不正: ${dl.suggestedFilename()}`);
    if (doc.getPageCount() !== 9) failures.push(`PDF のページ数が想定（9）と異なる: ${doc.getPageCount()}`);
  } catch (e) {
    failures.push(`PDF を作成・保存できない: ${e.message}`);
  }
  await shot('10-export');
  await page.locator('.stepper button', { hasText: 'イベント' }).click();
}

// 縦向き
await page.setViewportSize({ width: 820, height: 1180 });
await page.waitForTimeout(500);
await shot('6-portrait');

// 再生（0.25倍）→ 停止
await page.getByRole('button', { name: '▶ 再生' }).click();
await page.waitForTimeout(700);
await page.getByRole('button', { name: '■ 停止' }).click();
const pos = await page.locator('.viewer-info').innerText();
console.log(`再生後の表示: ${pos.replace(/\n/g, ' ')}`);

// 全消去
await page.getByRole('button', { name: '全消去' }).click();
await expectText('1. 学生情報と撮影の確認', '全消去後の初期画面');
if ((await page.getByLabel('学籍番号').inputValue()) !== '') failures.push('全消去後に入力が残る');

await browser.close();
const real = problems.filter((p) => !/^(INFO|WARNING)/.test(p));
if (real.length) failures.push(...real.map((p) => `console: ${p}`));
if (foreign.length) failures.push(`外部通信: ${foreign.join(', ')}`);
console.log(failures.length ? `FAILED:\n- ${failures.join('\n- ')}` : 'ALL PASSED');
process.exit(failures.length ? 1 : 0);

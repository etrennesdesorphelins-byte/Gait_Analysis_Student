// 本体画面の通し試験（PC 補助）。iPad 相当のタッチ・画面サイズで、合成動画を使って
// 学生情報 → 動画・解析側 → 距離補正（タップ）→ 5イベント を操作する。
// 使い方：npm run build && npm run preview（別ターミナル）→ node scripts/ui-smoke.mjs [baseURL]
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

// PC 補助の自動試験（技術提案 §1 テスト：Playwright は PC 補助、iPad 実機は別途必須）。
// 使い方：npm run build && npm run preview（別ターミナル）→ node scripts/pc-smoke.mjs [baseURL]
// ローカルの Microsoft Edge を使用（ブラウザのダウンロードなし）。
// 確認：検証ページ3つの動作、CSP 違反なし、同一オリジン以外への通信なし（受入 A11 の予備確認）。
import { chromium } from 'playwright-core';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const base = process.argv[2] ?? 'http://localhost:4173/Gait_Analysis_Student/';
const origin = new URL(base).origin;
const failures = [];
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? 'msedge', headless: true });
const context = await browser.newContext({ acceptDownloads: true });

const foreign = [];
context.on('request', (req) => {
  const u = req.url();
  // edge:// 等はブラウザ自身の内部ページ（ダウンロード UI）でありアプリの通信ではない
  if (/^(edge|chrome|about):/.test(u)) return;
  if (!u.startsWith(origin) && !u.startsWith('blob:') && !u.startsWith('data:')) foreign.push(u);
});

async function openPage(path) {
  const page = await context.newPage();
  const problems = [];
  page.on('console', (m) => {
    // MediaPipe は情報ログを console.error で出す（INFO:/WARNING: で始まる）
    if (m.type() === 'error' && !/^(INFO|WARNING|I\d{4}|W\d{4}):?/.test(m.text())) problems.push(`console.error: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => console.error(`CSP違反: ${e.violatedDirective} ${e.blockedURI}`));
  });
  await page.goto(base + path);
  return { page, problems };
}

async function logText(page) {
  return page.locator('#log').innerText();
}

async function waitLog(page, pattern, timeout) {
  await page.waitForFunction(
    (p) => new RegExp(p).test(document.getElementById('log')?.innerText ?? ''),
    pattern.source,
    { timeout },
  );
}

function report(name, text, problems) {
  console.log(`\n===== ${name} =====\n${text}`);
  if (problems.length) console.log(`--- problems ---\n${problems.join('\n')}`);
  if (/❌/.test(text)) failures.push(`${name}: ログに失敗あり`);
  for (const p of problems) failures.push(`${name}: ${p}`);
}

// 1. 動画
{
  const { page, problems } = await openPage('spikes/video.html');
  await page.click('#selftest');
  await waitLog(page, /自己診断 完了|❌/, 180_000).catch(() => failures.push('video: タイムアウト'));
  report('video', await logText(page), problems);
  await page.close();
}

// 2. 骨格推定（人物なしの合成動画で、モデル・WASM の読込と実行経路のみ確認）
{
  const { page, problems } = await openPage('spikes/pose.html');
  await page.evaluate(async () => {
    const syn = await window.__makeSyntheticVideo({ frames: 30, fps: 60, width: 640, height: 360, keyInterval: 15 });
    const dt = new DataTransfer();
    dt.items.add(new File([syn.blob], 'synthetic.mp4', { type: 'video/mp4' }));
    const input = document.getElementById('file');
    input.files = dt.files;
    input.dispatchEvent(new Event('change'));
  });
  await page.waitForSelector('#run:not([disabled])', { timeout: 30_000 });
  for (const [model, delegate] of [
    ['lite', 'CPU'],
    ['full', 'GPU'],
  ]) {
    await page.selectOption('#model', model);
    await page.selectOption('#delegate', delegate);
    const before = (await logText(page)).split('完了：').length;
    await page.click('#run');
    await page
      .waitForFunction((n) => (document.getElementById('log')?.innerText ?? '').split('完了：').length > n || /❌/.test(document.getElementById('log')?.innerText ?? ''), before, { timeout: 180_000 })
      .catch(() => failures.push(`pose ${model}/${delegate}: タイムアウト`));
    await page.waitForSelector('#run:not([disabled])', { timeout: 30_000 });
  }
  report('pose', await logText(page), problems);
  await page.close();
}

// 3. PDF
{
  const { page, problems } = await openPage('spikes/pdf.html');
  await page.click('#gen');
  await waitLog(page, /PDF生成|❌/, 120_000).catch(() => failures.push('pdf: タイムアウト'));
  const dl = page.waitForEvent('download', { timeout: 30_000 });
  await page.click('#download');
  const download = await dl;
  const dir = process.env.SMOKE_OUT_DIR ?? mkdtempSync(join(tmpdir(), 'gait-smoke-'));
  const file = join(dir, 'out.pdf');
  await download.saveAs(file);
  const bytes = readFileSync(file);
  const { PDFDocument } = await import('pdf-lib');
  const doc = await PDFDocument.load(bytes);
  const head = bytes.subarray(0, 5).toString();
  const fontNames = [...bytes.toString('latin1').matchAll(/\/BaseFont\s*\/([A-Za-z0-9+_-]+)/g)].map((m) => m[1]);
  console.log(`PDF: suggested=${download.suggestedFilename()} header=${head} pages=${doc.getPageCount()} size=${(bytes.length / 1e6).toFixed(2)}MB fonts=${[...new Set(fontNames)].join(',')}`);
  if (head !== '%PDF-' || doc.getPageCount() !== 4) failures.push('pdf: 出力が不正');
  if (!download.suggestedFilename().startsWith('歩行解析レポート_0012345_')) failures.push('pdf: ファイル名が不正');
  report('pdf', await logText(page), problems);
  await page.close();
}

await browser.close();
console.log(`\n===== 通信監査 =====\n同一オリジン以外への要求: ${foreign.length ? foreign.join('\n') : 'なし'}`);
if (foreign.length) failures.push('外部への通信あり');
console.log(failures.length ? `\nFAILED:\n- ${failures.join('\n- ')}` : '\nALL PASSED');
process.exit(failures.length ? 1 : 0);

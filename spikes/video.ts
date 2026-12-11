import { $, busy, fmt, log, setupCommon } from './common';
import { demuxVideo, fileByteSource, type DemuxedVideo } from '../src/video/mp4demux';
import { checkDecoderSupport, drawFrameTo, FrameReader } from '../src/video/frameReader';
import { makeSyntheticVideo, readBarcode } from '../src/video/syntheticVideo';
import { probeHtmlVideo } from '../src/video/htmlVideoProbe';

setupCommon('技術検証1：動画フレーム時刻');

function sampleIndices(n: number, count: number): number[] {
  // 先頭・末尾・キーフレーム直前直後を含む決定的な抽出（再現性のため乱数を使わない）
  const set = new Set<number>([0, n - 1, Math.floor(n / 2)]);
  for (let k = 1; set.size < Math.min(count, n); k++) set.add(Math.floor((k * 7919) % n));
  return [...set].sort((a, b) => a - b);
}

function describe(video: DemuxedVideo): [string, string][] {
  const keyIdx = video.samples.flatMap((s, i) => (s.isSync ? [i] : []));
  const gaps = keyIdx.slice(1).map((k, i) => k - keyIdx[i]!);
  const reordered = video.frames.some((f) => f.decodeIdx !== f.index);
  return [
    ['ブランド', video.brands.join(', ')],
    ['コーデック', video.codec],
    ['符号化サイズ', `${video.codedWidth}×${video.codedHeight}`],
    ['回転', `${video.rotation}°${video.mirrored ? '（ミラー）' : ''}`],
    ['解析画像サイズ', `${video.width}×${video.height}`],
    ['フレーム数', String(video.frames.length)],
    ['長さ', `${fmt(video.durationSec)} s`],
    ['推定fps（間隔中央値）', fmt(video.timing.estimatedFps, 2)],
    ['間隔 最小/中央/最大', `${fmt(video.timing.minIntervalSec, 4)} / ${fmt(video.timing.medianIntervalSec, 4)} / ${fmt(video.timing.maxIntervalSec, 4)} s`],
    ['不均一間隔の割合', `${(video.timing.irregularRatio * 100).toFixed(1)}%`],
    ['キーフレーム', `${keyIdx.length}個（間隔 ${gaps.length ? `${Math.min(...gaps)}〜${Math.max(...gaps)}` : '—'}）`],
    ['Bフレーム（並べ替え）', reordered ? 'あり' : 'なし'],
    ['編集リスト', video.edits.length ? video.edits.map((e) => `[t=${e.mediaTime}, rate=${e.mediaRate}, ${fmt(e.segmentDurationSec)}s]`).join(' ') : 'なし'],
    ['時刻判定', video.timing.status],
  ];
}

// ---------- 2. 自己診断 ----------
async function selfTest(): Promise<void> {
  log('合成動画を生成中（180フレーム、60fps、1280×720、キーフレーム30毎）…');
  const t0 = performance.now();
  const syn = await makeSyntheticVideo({ frames: 180, fps: 60, width: 1280, height: 720, keyInterval: 30 });
  log(`生成 ${(performance.now() - t0).toFixed(0)} ms, ${(syn.blob.size / 1e6).toFixed(2)} MB`, 'ok');

  const src = fileByteSource(syn.blob);
  const video = await demuxVideo(src);
  const ptsOk = video.frames.length === syn.ptsSec.length && video.frames.every((f, i) => Math.abs(f.ptsSec - syn.ptsSec[i]!) < 1e-6);
  log(`デマックス：${video.frames.length}フレーム、PTS一致=${ptsOk}、判定=${video.timing.status}`, ptsOk ? 'ok' : 'ng');

  const support = await checkDecoderSupport(video);
  if (!support.supported) {
    log(`デコーダ非対応：${support.reason}`, 'ng');
    return;
  }
  const reader = new FrameReader(video, src, support.config!);
  const canvas = $('synthView') as HTMLCanvasElement;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;

  // 連続デコード
  let bad = 0;
  const t1 = performance.now();
  await reader.readRange(0, video.frames.length - 1, (frame, idx) => {
    drawFrameTo(frame, canvas, video);
    if (readBarcode(ctx) !== idx) bad++;
  });
  const seqMs = performance.now() - t1;
  log(`連続デコード：${video.frames.length}フレーム ${seqMs.toFixed(0)} ms（${(seqMs / video.frames.length).toFixed(1)} ms/フレーム）、バーコード不一致 ${bad}`, bad ? 'ng' : 'ok');

  // ランダムアクセス
  const idxs = sampleIndices(video.frames.length, 24);
  let wrong = 0;
  const t2 = performance.now();
  for (const i of idxs) {
    await reader.drawFrame(i, canvas);
    const got = readBarcode(ctx);
    if (got !== i) {
      wrong++;
      log(`  #${i} → 読み取り ${got}`, 'ng');
    }
  }
  const rndMs = performance.now() - t2;
  log(`ランダムアクセス：${idxs.length}回 平均 ${(rndMs / idxs.length).toFixed(0)} ms、不一致 ${wrong}`, wrong ? 'ng' : 'ok');

  // 前後1フレーム送り
  let stepWrong = 0;
  for (const i of [29, 30, 31, 59, 60]) {
    await reader.drawFrame(i, canvas);
    if (readBarcode(ctx) !== i) stepWrong++;
  }
  log(`キーフレーム境界のコマ送り（#29,30,31,59,60）：不一致 ${stepWrong}`, stepWrong ? 'ng' : 'ok');

  // VFR 検出
  const vfr = await makeSyntheticVideo({ frames: 90, fps: 60, width: 640, height: 360, keyInterval: 30, variable: true });
  const vfrVideo = await demuxVideo(fileByteSource(vfr.blob));
  const vfrPtsOk = vfrVideo.frames.every((f, i) => Math.abs(f.ptsSec - vfr.ptsSec[i]!) < 1e-6);
  log(`不均一間隔動画：PTS一致=${vfrPtsOk}、判定=${vfrVideo.timing.status}（warn が期待値）`, vfrPtsOk && vfrVideo.timing.status === 'warn' ? 'ok' : 'ng');

  // <video> のシーク精度
  const html = await probeHtmlVideo(syn.blob, syn.ptsSec, idxs);
  log(
    `video要素シーク（rVFC=${html.hasRVFC}）：${html.correct}/${html.tested} 正解、平均 ${html.avgSeekMs.toFixed(0)} ms` +
      (html.mismatches.length ? `、例 ${html.mismatches.slice(0, 4).map((m) => `#${m.want}→${m.got}`).join(' ')}` : ''),
    html.correct === html.tested ? 'ok' : 'warn',
  );
  log('自己診断 完了');
}

$('selftest').addEventListener('click', (e) => void busy(e.currentTarget as HTMLButtonElement, selfTest));

// ---------- 3. 実動画 ----------
let current: { video: DemuxedVideo; reader: FrameReader; file: File } | null = null;
let index = 0;
let pending: Promise<void> = Promise.resolve();

const view = $('view') as HTMLCanvasElement;
const slider = $('slider') as HTMLInputElement;

function showFrame(i: number): void {
  if (!current) return;
  const { video, reader } = current;
  index = Math.max(0, Math.min(video.frames.length - 1, i));
  slider.value = String(index);
  const f = video.frames[index]!;
  $('pos').textContent = `フレーム ${index} / ${video.frames.length - 1}　PTS ${f.ptsSec.toFixed(4)} s`;
  const want = index;
  pending = pending.then(async () => {
    if (want !== index) return; // 古い要求は捨てる（連打対策）
    const t = performance.now();
    try {
      await reader.drawFrame(want, view);
      $('pos').textContent += `　（${(performance.now() - t).toFixed(0)} ms）`;
    } catch (e) {
      log(`フレーム ${want} の取得に失敗：${(e as Error).message}`, 'ng');
    }
  });
}

$('file').addEventListener('change', async (e) => {
  const file = (e.target as HTMLInputElement).files?.[0];
  if (!file) return;
  current = null;
  for (const id of ['prev', 'next', 'scan', 'htmlcmp']) ($(id) as HTMLButtonElement).disabled = true;
  slider.disabled = true;
  const table = $('meta');
  table.replaceChildren();
  log(`動画：形式 ${file.type || '不明'}、${(file.size / 1e6).toFixed(1)} MB`);
  try {
    const src = fileByteSource(file);
    const t = performance.now();
    const video = await demuxVideo(src);
    log(`デマックス ${(performance.now() - t).toFixed(0)} ms`, 'ok');
    for (const [k, v] of describe(video)) {
      const tr = document.createElement('tr');
      const th = document.createElement('th');
      th.textContent = k;
      const td = document.createElement('td');
      td.textContent = v;
      tr.append(th, td);
      table.append(tr);
      log(`${k}: ${v}`);
    }
    for (const m of [...video.timing.messages, ...video.warnings]) log(m, video.timing.status === 'reject' ? 'ng' : 'warn');
    const support = await checkDecoderSupport(video);
    if (!support.supported) {
      log(support.reason ?? 'デコード不可', 'ng');
      return;
    }
    log('WebCodecs デコード可', 'ok');
    current = { video, reader: new FrameReader(video, src, support.config!), file };
    slider.max = String(video.frames.length - 1);
    slider.disabled = false;
    for (const id of ['prev', 'next', 'scan', 'htmlcmp']) ($(id) as HTMLButtonElement).disabled = false;
    showFrame(0);
  } catch (err) {
    log(`読み込み失敗：${(err as Error).message}`, 'ng');
  }
});

$('prev').addEventListener('click', () => showFrame(index - 1));
$('next').addEventListener('click', () => showFrame(index + 1));
slider.addEventListener('input', () => showFrame(Number(slider.value)));

$('scan').addEventListener('click', (e) =>
  void busy(e.currentTarget as HTMLButtonElement, async () => {
    if (!current) return;
    const { video, reader } = current;
    await pending;
    const t = performance.now();
    let count = 0;
    const off = new OffscreenCanvas(video.width, video.height);
    await reader.readRange(0, video.frames.length - 1, (frame) => {
      drawFrameTo(frame, off, video);
      count++;
    });
    const ms = performance.now() - t;
    log(`全${count}フレームを順序どおり取得：${ms.toFixed(0)} ms（${(ms / count).toFixed(1)} ms/フレーム、描画込み）`, count === video.frames.length ? 'ok' : 'ng');
  }),
);

function thumb(src: CanvasImageSource, w: number, h: number): Uint8ClampedArray {
  const c = document.createElement('canvas');
  c.width = 160;
  c.height = Math.round((160 * h) / w);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(src, 0, 0, c.width, c.height);
  return ctx.getImageData(0, 0, c.width, c.height).data;
}

function mad(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  let s = 0;
  for (let i = 0; i < a.length; i += 4) s += Math.abs(a[i]! - b[i]!) + Math.abs(a[i + 1]! - b[i + 1]!) + Math.abs(a[i + 2]! - b[i + 2]!);
  return s / (a.length / 4);
}

$('htmlcmp').addEventListener('click', (e) =>
  void busy(e.currentTarget as HTMLButtonElement, async () => {
    if (!current) return;
    const { video, reader, file } = current;
    await pending;
    // 回転のない動画のみ比較（<video> は回転を自動適用するため）
    const url = URL.createObjectURL(file);
    const el = document.createElement('video');
    el.muted = true;
    el.playsInline = true;
    el.src = url;
    try {
      await new Promise<void>((r, j) => {
        el.addEventListener('loadeddata', () => r(), { once: true });
        el.addEventListener('error', () => j(new Error('video要素で再生できません')), { once: true });
      });
      const n = video.frames.length;
      const idxs = sampleIndices(n, 12).filter((i) => i > 0 && i < n - 1);
      let ok = 0;
      const work = document.createElement('canvas');
      for (const i of idxs) {
        const refs: Uint8ClampedArray[] = [];
        for (const j of [i - 1, i, i + 1]) {
          await reader.drawFrame(j, work);
          refs.push(thumb(work, video.width, video.height));
        }
        const pts = video.frames[i]!.ptsSec;
        const nextPts = video.frames[i + 1]!.ptsSec;
        el.currentTime = (pts + nextPts) / 2;
        await new Promise<void>((r) => el.addEventListener('seeked', () => r(), { once: true }));
        if ('requestVideoFrameCallback' in el) {
          await Promise.race([new Promise<void>((r) => el.requestVideoFrameCallback(() => r())), new Promise((r) => setTimeout(r, 300))]);
        }
        const got = thumb(el, el.videoWidth, el.videoHeight);
        const d = refs.map((r) => mad(r, got));
        const best = d.indexOf(Math.min(...d)) - 1;
        if (best === 0) ok++;
        else log(`  #${i}：video要素は ${best > 0 ? '+' : ''}${best} フレームずれ（差 ${d.map((x) => x.toFixed(1)).join('/')}）`, 'warn');
      }
      log(`video要素シーク一致：${ok}/${idxs.length}`, ok === idxs.length ? 'ok' : 'warn');
    } finally {
      el.removeAttribute('src');
      el.load();
      URL.revokeObjectURL(url);
    }
  }),
);

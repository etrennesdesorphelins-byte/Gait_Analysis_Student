import { $, busy, log, setupCommon } from './common';
import { demuxVideo, fileByteSource, type DemuxedVideo } from '../src/video/mp4demux';
import { checkDecoderSupport, drawFrameTo, FrameReader } from '../src/video/frameReader';
import { PoseEstimator, type PoseDelegate, type PoseModel, type RawPose } from '../src/pose/poseEstimator';
import { LANDMARK_KEYS, SKELETON_EDGES, sideOf } from '../src/pose/landmarks';
import { makeSyntheticVideo } from '../src/video/syntheticVideo';

setupCommon('技術検証2：骨格推定');

// PC 上の自動試験（scripts/pc-smoke.mjs）用：人物のいない合成動画を作るフック。検証ページ専用。
(window as unknown as Record<string, unknown>).__makeSyntheticVideo = makeSyntheticVideo;

let current: { video: DemuxedVideo; reader: FrameReader } | null = null;
let results: { first: number; poses: (RawPose | null)[] } | null = null;
let abort: AbortController | null = null;

const runBtn = $('run') as HTMLButtonElement;
const cancelBtn = $('cancel') as HTMLButtonElement;
const slider = $('slider') as HTMLInputElement;
const view = $('view') as HTMLCanvasElement;

$('file').addEventListener('change', async (e) => {
  const file = (e.target as HTMLInputElement).files?.[0];
  if (!file) return;
  current = null;
  results = null;
  runBtn.disabled = true;
  try {
    const src = fileByteSource(file);
    const video = await demuxVideo(src);
    log(`動画：${video.codec} ${video.width}×${video.height} ${video.frames.length}フレーム 推定${video.timing.estimatedFps?.toFixed(1)}fps 判定=${video.timing.status}`);
    const support = await checkDecoderSupport(video);
    if (!support.supported) {
      log(support.reason ?? 'デコード不可', 'ng');
      return;
    }
    current = { video, reader: new FrameReader(video, src, support.config!) };
    ($('start') as HTMLInputElement).max = String(video.frames.length - 1);
    runBtn.disabled = false;
  } catch (err) {
    log(`読み込み失敗：${(err as Error).message}`, 'ng');
  }
});

cancelBtn.addEventListener('click', () => abort?.abort());

runBtn.addEventListener('click', () =>
  void busy(runBtn, async () => {
    if (!current) return;
    const { video, reader } = current;
    const model = ($('model') as HTMLSelectElement).value as PoseModel;
    const delegate = ($('delegate') as HTMLSelectElement).value as PoseDelegate;
    const longSide = Number(($('inputSize') as HTMLSelectElement).value);
    const first = Math.max(0, Math.min(video.frames.length - 1, Number(($('start') as HTMLInputElement).value) || 0));
    const last = Math.min(video.frames.length - 1, first + Math.max(1, Number(($('count') as HTMLInputElement).value) || 1) - 1);

    log(`推定開始：${model}/${delegate}、入力長辺 ${longSide || '原寸'}、フレーム ${first}〜${last}（${last - first + 1}枚）`);
    const est = await PoseEstimator.create(model, delegate);
    log(`モデル初期化 ${est.info.initMs.toFixed(0)} ms（実行=${est.info.delegate}${est.info.delegate !== delegate ? '：GPU失敗のためCPUへ切替' : ''}）`, est.info.delegate === delegate ? 'ok' : 'warn');

    const full = new OffscreenCanvas(video.width, video.height);
    const scale = longSide && Math.max(video.width, video.height) > longSide ? Math.max(video.width, video.height) / longSide : 1;
    const inW = Math.round(video.width / scale);
    const inH = Math.round(video.height / scale);
    const input = scale === 1 ? full : new OffscreenCanvas(inW, inH);
    const inputCtx = scale === 1 ? null : input.getContext('2d')!;

    const poses: (RawPose | null)[] = [];
    let detectMs = 0;
    const progress = $('progress') as HTMLProgressElement;
    progress.max = last - first + 1;
    abort = new AbortController();
    cancelBtn.disabled = false;
    const t0 = performance.now();
    try {
      await reader.readRange(
        first,
        last,
        async (frame, idx) => {
          drawFrameTo(frame, full, video);
          if (inputCtx) inputCtx.drawImage(full, 0, 0, inW, inH);
          const t = performance.now();
          poses.push(est.detect(input, inW, inH, scale, (video.frames[idx]!.ptsSec - video.frames[0]!.ptsSec) * 1000));
          detectMs += performance.now() - t;
          progress.value = poses.length;
          // UI 更新とキャンセルのために定期的に制御を返す
          if (poses.length % 4 === 0) await new Promise((r) => setTimeout(r, 0));
        },
        abort.signal,
      );
    } finally {
      est.close();
      cancelBtn.disabled = true;
      abort = null;
    }
    const total = performance.now() - t0;
    const n = poses.length;
    const detected = poses.filter(Boolean).length;
    log(`完了：${n}枚 合計 ${(total / 1000).toFixed(1)} s（推定のみ ${(detectMs / n).toFixed(1)} ms/枚、デコード込み ${(total / n).toFixed(1)} ms/枚）、検出 ${detected}/${n}`, 'ok');

    for (const key of LANDMARK_KEYS) {
      const vis = poses.flatMap((p) => (p?.[key]?.visibility !== undefined ? [p[key]!.visibility!] : []));
      const mean = vis.length ? vis.reduce((a, b) => a + b, 0) / vis.length : NaN;
      const low = vis.filter((v) => v < 0.5).length;
      log(`  ${key}: 平均visibility ${mean.toFixed(2)}、0.5未満 ${low}/${n}`);
    }
    results = { first, poses };
    slider.min = '0';
    slider.max = String(n - 1);
    slider.value = '0';
    slider.disabled = false;
    await showResult(0);
  }),
);

let drawing: Promise<void> = Promise.resolve();
let wanted = 0;
async function showResult(i: number): Promise<void> {
  if (!current || !results) return;
  wanted = i;
  drawing = drawing.then(async () => {
    if (wanted !== i || !current || !results) return;
    const idx = results.first + i;
    await current.reader.drawFrame(idx, view);
    const ctx = view.getContext('2d')!;
    const pose = results.poses[i];
    $('pos').textContent = `フレーム ${idx}　PTS ${current.video.frames[idx]!.ptsSec.toFixed(4)} s　${pose ? '' : '（未検出）'}`;
    if (!pose) return;
    const r = Math.max(4, view.width / 200);
    ctx.lineWidth = r / 1.5;
    for (const [a, b] of SKELETON_EDGES) {
      const p = pose[a];
      const q = pose[b];
      if (!p || !q) continue;
      ctx.strokeStyle = sideOf(a) === sideOf(b) ? (sideOf(a) === 'right' ? '#ff5a3c' : '#2fb5ff') : '#ffffff';
      ctx.beginPath();
      ctx.moveTo(p.xPx, p.yPx);
      ctx.lineTo(q.xPx, q.yPx);
      ctx.stroke();
    }
    for (const key of LANDMARK_KEYS) {
      const p = pose[key];
      if (!p) continue;
      ctx.fillStyle = (p.visibility ?? 1) < 0.5 ? '#ffd400' : sideOf(key) === 'right' ? '#ff5a3c' : '#2fb5ff';
      ctx.beginPath();
      ctx.arc(p.xPx, p.yPx, r, 0, Math.PI * 2);
      ctx.fill();
    }
  });
  await drawing;
}

slider.addEventListener('input', () => void showResult(Number(slider.value)));

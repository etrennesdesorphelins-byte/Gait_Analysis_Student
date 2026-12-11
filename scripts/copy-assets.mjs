// MediaPipe の WASM を node_modules から public/wasm へコピーし、自己配信アセットの存在を確認する。
// 外部 CDN は使わない（要件 §11）。
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const src = resolve(root, 'node_modules/@mediapipe/tasks-vision/wasm');
const dst = resolve(root, 'public/wasm');
mkdirSync(dst, { recursive: true });
cpSync(src, dst, { recursive: true });
cpSync(resolve(root, 'node_modules/@mediapipe/tasks-vision/LICENSE'), resolve(dst, 'LICENSE-mediapipe.txt'));

const required = [
  'public/models/pose_landmarker_lite.task',
  'public/models/pose_landmarker_full.task',
  'public/fonts/NotoSansJP-Regular.ttf',
  'public/fonts/NotoSansJP-Bold.ttf',
  'public/fonts/OFL.txt',
];
const missing = required.filter((p) => !existsSync(resolve(root, p)));
if (missing.length) {
  console.error('必要なアセットがありません: ' + missing.join(', ') + '（README のアセット取得手順を参照）');
  process.exit(1);
}
console.log('assets ok: wasm copied, models/fonts present');

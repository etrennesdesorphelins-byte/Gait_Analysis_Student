import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

// GitHub Pages のリポジトリパス。モデル・WASM・フォントは import.meta.env.BASE_URL から解決する。
const REPO_BASE = '/Gait_Analysis_Student/';

// 外部送信を防ぐ CSP（要件 §11、技術提案 §10）。GitHub Pages はヘッダを設定できないため meta で付与する。
// 開発サーバは React のホットリロードがインラインスクリプトを使うため、ビルド時のみ注入する。
// 'wasm-unsafe-eval'：MediaPipe の WASM コンパイルに必要。connect-src 'self'：自己配信アセットのみ取得可。
export const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "media-src 'self' blob:",
  "worker-src 'self' blob:",
  "connect-src 'self' blob: data:",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join('; ');

function cspPlugin(): Plugin {
  return {
    name: 'inject-csp',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`);
    },
  };
}

export default defineConfig(({ command, isPreview }) => ({
  base: command === 'build' || isPreview ? REPO_BASE : '/',
  plugins: [react(), cspPlugin()],
  build: {
    target: 'safari16',
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        spikeVideo: resolve(import.meta.dirname, 'spikes/video.html'),
        spikePose: resolve(import.meta.dirname, 'spikes/pose.html'),
        spikePdf: resolve(import.meta.dirname, 'spikes/pdf.html'),
      },
    },
  },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
}));

// スパイク（技術検証）ページ共通：環境情報・ログ・結果コピー。個人情報は記録しない。
import { onBlockedRequest } from '../src/security/networkGuard'; // 最初に読み込む（外部通信ガード）
import './spike.css';

onBlockedRequest((b) => log(`外部通信をブロックしました（${b.api} → ${b.origin}）`, 'warn'));

export function $(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} がありません`);
  return el;
}

const lines: string[] = [];

export function log(msg: string, kind: 'info' | 'ok' | 'ng' | 'warn' = 'info'): void {
  const mark = { info: '・', ok: '✅ ', ng: '❌ ', warn: '⚠️ ' }[kind];
  const line = `${mark}${msg}`;
  lines.push(line);
  const out = document.getElementById('log');
  if (out) {
    const div = document.createElement('div');
    div.className = `log-${kind}`;
    div.textContent = line; // textContent のみ（HTML として挿入しない）
    out.appendChild(div);
    div.scrollIntoView({ block: 'nearest' });
  }
}

export function envInfo(): Record<string, string> {
  const nav = navigator as Navigator & { deviceMemory?: number };
  const gl = (() => {
    try {
      const c = document.createElement('canvas');
      const g = c.getContext('webgl2');
      if (!g) return 'なし';
      const ext = g.getExtension('WEBGL_debug_renderer_info');
      return ext ? String(g.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'あり';
    } catch {
      return 'エラー';
    }
  })();
  return {
    userAgent: navigator.userAgent,
    platform: navigator.platform,
    maxTouchPoints: String(navigator.maxTouchPoints),
    screen: `${screen.width}×${screen.height} @${devicePixelRatio}x`,
    deviceMemory: nav.deviceMemory ? `${nav.deviceMemory}GB` : '不明',
    hardwareConcurrency: String(navigator.hardwareConcurrency ?? '不明'),
    VideoDecoder: String(typeof VideoDecoder !== 'undefined'),
    VideoEncoder: String(typeof VideoEncoder !== 'undefined'),
    OffscreenCanvas: String(typeof OffscreenCanvas !== 'undefined'),
    requestVideoFrameCallback: String('requestVideoFrameCallback' in HTMLVideoElement.prototype),
    WebGL2: gl,
    'navigator.share': String(typeof navigator.share === 'function'),
    'navigator.canShare': String(typeof navigator.canShare === 'function'),
    crossOriginIsolated: String(self.crossOriginIsolated),
  };
}

export function setupCommon(title: string): void {
  document.title = title;
  const env = envInfo();
  const dl = document.getElementById('env');
  if (dl) {
    for (const [k, v] of Object.entries(env)) {
      const dt = document.createElement('dt');
      dt.textContent = k;
      const dd = document.createElement('dd');
      dd.textContent = v;
      dl.append(dt, dd);
    }
  }
  const copy = document.getElementById('copy');
  copy?.addEventListener('click', async () => {
    const text = [`# ${title}`, `日時: ${new Date().toISOString()}`, '## 環境', ...Object.entries(env).map(([k, v]) => `${k}: ${v}`), '## 結果', ...lines].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      copy.textContent = 'コピーしました';
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.rows = 12;
      ta.style.width = '100%';
      copy.after(ta);
      ta.select();
      copy.textContent = '下の欄を手動でコピーしてください';
    }
  });
  window.addEventListener('error', (e) => log(`未処理エラー: ${e.message}`, 'ng'));
  window.addEventListener('unhandledrejection', (e) => log(`未処理エラー: ${String((e.reason as Error)?.message ?? e.reason)}`, 'ng'));
}

export function fmt(n: number | null | undefined, digits = 3): string {
  return n === null || n === undefined || !Number.isFinite(n) ? '—' : n.toFixed(digits);
}

export function busy<T>(button: HTMLButtonElement, fn: () => Promise<T>): Promise<T | undefined> {
  button.disabled = true;
  return fn()
    .catch((e: unknown) => {
      log(`${(e as Error).name}: ${(e as Error).message}`, 'ng');
      return undefined;
    })
    .finally(() => {
      button.disabled = false;
    });
}

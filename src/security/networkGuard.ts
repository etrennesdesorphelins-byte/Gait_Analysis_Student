// 外部通信ガード（要件 §11、技術提案 §10）。
// 同一オリジン・blob:・data: 以外への fetch / XMLHttpRequest / sendBeacon を接続前に拒否する。
// 背景：@mediapipe/tasks-vision 1.3.0 は推定タスク生成時に利用統計の送信器を作り、
// https://odml.pa.googleapis.com/v1/log へ定期送信を試みる（無効化オプションなし）。
// CSP（connect-src 'self'）でも遮断されるが、CSP に依存しない二重の防御とする。
// 必ず他のモジュール（MediaPipe 等）より先に読み込むこと。

export interface BlockedRequest {
  api: 'fetch' | 'xhr' | 'beacon';
  origin: string;
  at: number;
}

const blocked: BlockedRequest[] = [];
const listeners = new Set<(b: BlockedRequest) => void>();

export function isAllowedUrl(raw: string, pageHref: string): boolean {
  let url: URL;
  try {
    url = new URL(raw, pageHref);
  } catch {
    return false;
  }
  if (url.protocol === 'blob:' || url.protocol === 'data:') return true;
  return url.origin === new URL(pageHref).origin;
}

function record(api: BlockedRequest['api'], raw: string): void {
  let origin = '不明';
  try {
    origin = new URL(raw, location.href).origin; // パスやクエリは記録しない
  } catch {
    /* noop */
  }
  const b = { api, origin, at: Date.now() };
  blocked.push(b);
  for (const l of listeners) l(b);
}

export function blockedRequests(): readonly BlockedRequest[] {
  return blocked;
}

export function onBlockedRequest(fn: (b: BlockedRequest) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

declare global {
  interface Window {
    __networkGuardInstalled?: boolean;
  }
}

export function installNetworkGuard(): void {
  if (typeof window === 'undefined' || window.__networkGuardInstalled) return;
  window.__networkGuardInstalled = true;

  const originalFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!isAllowedUrl(raw, location.href)) {
      record('fetch', raw);
      return Promise.reject(new TypeError('外部への通信はこのアプリでは禁止されています。'));
    }
    return originalFetch(input, init);
  };

  const originalOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]) {
    const raw = typeof url === 'string' ? url : url.href;
    if (!isAllowedUrl(raw, location.href)) {
      record('xhr', raw);
      throw new TypeError('外部への通信はこのアプリでは禁止されています。');
    }
    return (originalOpen as (...a: unknown[]) => void).call(this, method, url, ...rest);
  } as typeof XMLHttpRequest.prototype.open;

  if (typeof navigator.sendBeacon === 'function') {
    const originalBeacon = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = (url: string | URL, data?: BodyInit | null) => {
      const raw = typeof url === 'string' ? url : url.href;
      if (!isAllowedUrl(raw, location.href)) {
        record('beacon', raw);
        return false;
      }
      return originalBeacon(url, data);
    };
  }
}

installNetworkGuard();

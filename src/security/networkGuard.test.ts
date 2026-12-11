import { describe, expect, it } from 'vitest';
import { isAllowedUrl } from './networkGuard';

const page = 'https://example.github.io/Gait_Analysis_Student/index.html';

describe('networkGuard.isAllowedUrl', () => {
  it('同一オリジンの相対・絶対 URL は許可', () => {
    expect(isAllowedUrl('models/pose_landmarker_lite.task', page)).toBe(true);
    expect(isAllowedUrl('/Gait_Analysis_Student/wasm/x.wasm', page)).toBe(true);
    expect(isAllowedUrl('https://example.github.io/other', page)).toBe(true);
  });
  it('blob: と data: は許可', () => {
    expect(isAllowedUrl('blob:https://example.github.io/1234', page)).toBe(true);
    expect(isAllowedUrl('data:text/plain,hi', page)).toBe(true);
  });
  it('外部オリジン（MediaPipe の利用統計送信先など）は拒否', () => {
    expect(isAllowedUrl('https://odml.pa.googleapis.com/v1/log', page)).toBe(false);
    expect(isAllowedUrl('https://cdn.jsdelivr.net/npm/x', page)).toBe(false);
    expect(isAllowedUrl('http://example.github.io/', page)).toBe(false); // スキーム違いも別オリジン
  });
});

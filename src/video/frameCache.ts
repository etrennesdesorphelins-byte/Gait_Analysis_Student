// 表示用フレーム画像のキャッシュ。要求フレームの前後も同じデコードで得られるため一緒に保持する。
// 原画像を全フレーム保持しない（技術提案 §10）：上限枚数を超えたら古いものから close する。
import { drawFrameTo, type FrameReader } from './frameReader';

export class FrameCache {
  private readonly map = new Map<number, ImageBitmap>();
  private readonly pending = new Map<number, Promise<ImageBitmap>>();
  private disposed = false;

  constructor(
    private readonly reader: FrameReader,
    private readonly capacity = 12,
    private readonly before = 2,
    private readonly after = 4,
  ) {}

  has(index: number): boolean {
    return this.map.has(index);
  }

  async get(index: number): Promise<ImageBitmap> {
    const hit = this.map.get(index);
    if (hit) {
      this.map.delete(index); // LRU 更新
      this.map.set(index, hit);
      return hit;
    }
    const p = this.pending.get(index);
    if (p) return p;
    const n = this.reader.video.frames.length;
    const first = Math.max(0, index - this.before);
    const last = Math.min(n - 1, index + this.after);
    const work = (async () => {
      const canvas = new OffscreenCanvas(this.reader.video.width, this.reader.video.height);
      await this.reader.readRange(first, last, async (frame, i) => {
        if (this.map.has(i)) return;
        drawFrameTo(frame, canvas, this.reader.video);
        this.put(i, await createImageBitmap(canvas));
      });
      const bmp = this.map.get(index);
      if (!bmp) throw new Error('フレームを取得できませんでした。');
      return bmp;
    })();
    for (let i = first; i <= last; i++) if (!this.map.has(i)) this.pending.set(i, work);
    try {
      return await work;
    } finally {
      for (let i = first; i <= last; i++) if (this.pending.get(i) === work) this.pending.delete(i);
    }
  }

  private put(i: number, bmp: ImageBitmap): void {
    if (this.disposed) {
      bmp.close();
      return;
    }
    this.map.set(i, bmp);
    while (this.map.size > this.capacity) {
      const [oldest, old] = this.map.entries().next().value as [number, ImageBitmap];
      this.map.delete(oldest);
      old.close();
    }
  }

  dispose(): void {
    this.disposed = true;
    for (const b of this.map.values()) b.close();
    this.map.clear();
  }
}

// 実フレームの縮小表示（任意で骨格を重畳）。画像は最寄り実フレームそのもので、補間しない。
import { useEffect, useRef } from 'react';
import type { LoadedVideo } from '../video/loadVideo';
import { drawSkeleton, type PosePoints } from './skeleton';
import type { LandmarkKey } from '../pose/landmarks';

export function FrameThumb({
  loaded,
  index,
  pose,
  manual,
  threshold = 0.5,
  width = 360,
  label,
}: {
  loaded: LoadedVideo;
  index: number;
  pose?: PosePoints | null;
  manual?: ReadonlySet<LandmarkKey>;
  threshold?: number;
  width?: number;
  label?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let alive = true;
    loaded.cache
      .get(index)
      .then((bmp) => {
        const c = ref.current;
        if (!alive || !c) return;
        const scale = width / bmp.width;
        c.width = width;
        c.height = Math.round(bmp.height * scale);
        const ctx = c.getContext('2d')!;
        ctx.drawImage(bmp, 0, 0, c.width, c.height);
        if (pose) {
          ctx.save();
          ctx.scale(scale, scale);
          drawSkeleton(ctx, pose, { r: Math.max(3, bmp.width / 150), threshold, manual });
          ctx.restore();
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [loaded, index, pose, manual, threshold, width]);
  return <canvas ref={ref} className="frame-thumb" aria-label={label ?? `フレーム ${index}`} />;
}

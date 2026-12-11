// フレームビューア（要件 R02）：コマ送り・再生・拡大（ピンチ／ボタン）・タップ座標の取得。
// 表示上の拡大は計測座標を変えない：タップ位置は表示矩形から元画像 px へ逆変換する（技術提案 §5.1）。
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { drawFrameTo } from '../video/frameReader';
import type { LoadedVideo } from '../video/loadVideo';

export type OverlayDraw = (ctx: CanvasRenderingContext2D, info: { width: number; height: number; zoom: number }) => void;

export interface FrameViewerProps {
  loaded: LoadedVideo;
  index: number;
  onIndex: (i: number) => void;
  /** 撮影時刻の表示に使う係数 */
  captureTimeFactor?: number;
  overlay?: OverlayDraw;
  /** 画像上のタップ（元画像 px）。指定時はタップ待ち状態として表示する */
  onTap?: (x: number, y: number) => void;
  tapHint?: string;
  accent?: string;
  children?: ReactNode;
  /** 点のドラッグ（R06）。start が true を返すとパンせずにドラッグとして扱う */
  drag?: DragHandler;
}

export interface DragHandler {
  /** x, y：元画像 px。slop：指の大きさに相当する元画像 px（当たり判定用） */
  start: (x: number, y: number, slop: number) => boolean;
  move: (x: number, y: number) => void;
  /** commit=false はピンチ開始などによる取り消し */
  end: (commit: boolean) => void;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 8;
const SPEEDS = [0.25, 0.5, 1] as const;

export function FrameViewer({ loaded, index, onIndex, captureTimeFactor = 1, overlay, onTap, tapHint, accent, children, drag }: FrameViewerProps) {
  const { video, cache, reader } = loaded;
  const n = video.frames.length;
  const baseRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(0.5);
  const [error, setError] = useState<string | null>(null);
  const [loadingFrame, setLoadingFrame] = useState(false);
  const playAbort = useRef<AbortController | null>(null);
  const wanted = useRef(index);
  const shown = useRef(-1);

  // ---- フレーム描画（古い要求は捨てる） ----
  useEffect(() => {
    wanted.current = index;
    if (playing) return; // 再生中は再生ループが描画する
    let cancelled = false;
    setLoadingFrame(!cache.has(index));
    cache
      .get(index)
      .then((bmp) => {
        if (cancelled || wanted.current !== index) return;
        const c = baseRef.current;
        if (!c) return;
        if (c.width !== video.width) c.width = video.width;
        if (c.height !== video.height) c.height = video.height;
        c.getContext('2d')!.drawImage(bmp, 0, 0);
        shown.current = index;
        setError(null);
      })
      .catch((e: Error) => {
        if (!cancelled) setError(`フレーム ${index} を表示できません：${e.message}。このフレームの確定解析は行わないでください。`);
      })
      .finally(() => {
        if (!cancelled) setLoadingFrame(false);
      });
    return () => {
      cancelled = true;
    };
  }, [index, cache, video, playing]);

  // ---- オーバーレイ ----
  useEffect(() => {
    const c = overlayRef.current;
    if (!c) return;
    if (c.width !== video.width) c.width = video.width;
    if (c.height !== video.height) c.height = video.height;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, c.width, c.height);
    overlay?.(ctx, { width: c.width, height: c.height, zoom });
  }, [overlay, video, zoom, index]);

  // ---- 再生（フレーム精度の経路で順次デコードし、撮影時刻の差に合わせて表示） ----
  const stop = useCallback(() => {
    playAbort.current?.abort();
    playAbort.current = null;
    setPlaying(false);
  }, []);

  const play = useCallback(() => {
    if (index >= n - 1) return;
    const ac = new AbortController();
    playAbort.current = ac;
    setPlaying(true);
    const start = index + 1;
    const t0 = performance.now();
    const pts0 = video.frames[index]!.ptsSec;
    const canvas = baseRef.current!;
    reader
      .readRange(
        start,
        n - 1,
        async (frame, i) => {
          const due = t0 + ((video.frames[i]!.ptsSec - pts0) * 1000) / speed;
          const wait = due - performance.now();
          if (wait > 0) await new Promise((r) => setTimeout(r, wait));
          if (ac.signal.aborted) throw new DOMException('停止', 'AbortError');
          drawFrameTo(frame, canvas, video);
          shown.current = i;
          wanted.current = i;
          onIndex(i);
        },
        ac.signal,
      )
      .catch((e: Error) => {
        if (e.name !== 'AbortError') setError(`再生中にエラー：${e.message}`);
      })
      .finally(() => {
        if (playAbort.current === ac) {
          playAbort.current = null;
          setPlaying(false);
        }
      });
  }, [index, n, reader, video, speed, onIndex]);

  useEffect(() => () => playAbort.current?.abort(), []);

  const go = (i: number) => {
    if (playing) stop();
    onIndex(Math.max(0, Math.min(n - 1, i)));
  };

  // ---- 拡大・パン・タップ（Pointer Events） ----
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ moved: boolean; multi: boolean; dragging?: boolean; startX: number; startY: number; startT: number; dist: number; zoom: number; pan: { x: number; y: number }; mid: { x: number; y: number } } | null>(null);

  /** クライアント座標 → 元画像 px（CSS 変換・拡大を含む表示矩形から逆変換） */
  const toImage = (clientX: number, clientY: number) => {
    const c = overlayRef.current;
    if (!c) return null;
    const r = c.getBoundingClientRect();
    return { x: ((clientX - r.left) / r.width) * c.width, y: ((clientY - r.top) / r.height) * c.height, perCss: c.width / r.width };
  };

  const clampPan = useCallback((p: { x: number; y: number }, z: number) => {
    const st = stageRef.current;
    if (!st) return p;
    const w = st.clientWidth;
    const h = st.clientHeight;
    return { x: Math.min(0, Math.max(w - w * z, p.x)), y: Math.min(0, Math.max(h - h * z, p.y)) };
  }, []);

  const zoomAt = useCallback(
    (z: number, cx?: number, cy?: number) => {
      const st = stageRef.current;
      const nz = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z));
      const px = cx ?? (st ? st.clientWidth / 2 : 0);
      const py = cy ?? (st ? st.clientHeight / 2 : 0);
      setPan((p) => clampPan({ x: px - ((px - p.x) * nz) / zoom, y: py - ((py - p.y) * nz) / zoom }, nz));
      setZoom(nz);
    },
    [zoom, clampPan],
  );

  const local = (e: React.PointerEvent) => {
    const r = stageRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, local(e));
    const pts = [...pointers.current.values()];
    if (pts.length === 1) {
      const img = drag ? toImage(e.clientX, e.clientY) : null;
      // 指先の当たり判定は表示上 約 28 CSS px
      const dragging = !!(img && drag?.start(img.x, img.y, 28 * img.perCss));
      gesture.current = { moved: false, multi: false, dragging, startX: pts[0]!.x, startY: pts[0]!.y, startT: performance.now(), dist: 0, zoom, pan, mid: pts[0]! };
    } else if (pts.length === 2 && gesture.current) {
      if (gesture.current.dragging) {
        drag?.end(false);
        gesture.current.dragging = false;
      }
      const [a, b] = pts as [{ x: number; y: number }, { x: number; y: number }];
      gesture.current = { ...gesture.current, multi: true, dist: Math.hypot(a.x - b.x, a.y - b.y), zoom, pan, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId) || !gesture.current) return;
    pointers.current.set(e.pointerId, local(e));
    const g = gesture.current;
    const pts = [...pointers.current.values()];
    if (g.dragging && pts.length === 1) {
      const img = toImage(e.clientX, e.clientY);
      if (img) drag?.move(img.x, img.y);
      g.moved = true;
      return;
    }
    if (pts.length >= 2) {
      const [a, b] = pts as [{ x: number; y: number }, { x: number; y: number }];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const nz = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, (g.zoom * d) / Math.max(1, g.dist)));
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      setZoom(nz);
      setPan(clampPan({ x: mid.x - ((g.mid.x - g.pan.x) * nz) / g.zoom, y: mid.y - ((g.mid.y - g.pan.y) * nz) / g.zoom }, nz));
      g.moved = true;
      return;
    }
    const p = pts[0]!;
    const dx = p.x - g.startX;
    const dy = p.y - g.startY;
    if (!g.moved && Math.hypot(dx, dy) > 8) g.moved = true;
    if (g.moved && !g.multi && zoom > 1) setPan(clampPan({ x: g.pan.x + dx, y: g.pan.y + dy }, zoom));
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const g = gesture.current;
    pointers.current.delete(e.pointerId);
    if (pointers.current.size > 0) return;
    gesture.current = null;
    if (g?.dragging) {
      drag?.end(e.type !== 'pointercancel');
      return;
    }
    if (!g || g.moved || g.multi || performance.now() - g.startT > 600 || !onTap) return;
    const c = overlayRef.current;
    if (!c) return;
    // 表示矩形（CSS 変換・object-fit を含む）→ 元画像 px
    const r = c.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * c.width;
    const y = ((e.clientY - r.top) / r.height) * c.height;
    if (x < 0 || y < 0 || x > c.width || y > c.height) return;
    onTap(x, y);
  };

  const frame = video.frames[index];
  const captureSec = frame ? (frame.ptsSec - video.frames[0]!.ptsSec) * captureTimeFactor : 0;
  const aspect = `${video.width} / ${video.height}`;

  return (
    <div className="viewer" style={accent ? ({ '--accent-c': accent } as React.CSSProperties) : undefined}>
      <div
        ref={stageRef}
        className={`viewer-stage${onTap ? ' tap-mode' : ''}`}
        // 縦長動画でも画面に収まるよう高さ上限から幅を決める
        style={{ aspectRatio: aspect, width: `min(100%, calc(62dvh * ${video.width / video.height}))` }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <div className="viewer-layer" style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}>
          <canvas ref={baseRef} className="viewer-canvas" />
          <canvas ref={overlayRef} className="viewer-canvas viewer-overlay" />
        </div>
        {loadingFrame && <div className="viewer-busy">読み込み中…</div>}
        {onTap && tapHint && <div className="viewer-hint">{tapHint}</div>}
      </div>
      {error && <p className="msg error">{error}</p>}
      <div className="viewer-info">
        <span>
          フレーム <strong>{index}</strong> / {n - 1}
        </span>
        <span>
          時刻 <strong>{captureSec.toFixed(3)}</strong> s
        </span>
        <span className="muted">拡大 {zoom.toFixed(1)}×</span>
      </div>
      <input
        type="range"
        className="viewer-slider"
        min={0}
        max={n - 1}
        value={index}
        aria-label="フレーム位置"
        onChange={(e) => go(Number(e.target.value))}
      />
      <div className="viewer-controls">
        <button type="button" className="btn secondary" onClick={() => go(index - 10)} aria-label="10フレーム戻る">
          −10
        </button>
        <button type="button" className="btn secondary" onClick={() => go(index - 1)} aria-label="1フレーム戻る">
          ◀ 1
        </button>
        {playing ? (
          <button type="button" className="btn" onClick={stop}>
            ■ 停止
          </button>
        ) : (
          <button type="button" className="btn" onClick={play} disabled={index >= n - 1}>
            ▶ 再生
          </button>
        )}
        <button type="button" className="btn secondary" onClick={() => go(index + 1)} aria-label="1フレーム進む">
          1 ▶
        </button>
        <button type="button" className="btn secondary" onClick={() => go(index + 10)} aria-label="10フレーム進む">
          +10
        </button>
        <select aria-label="再生速度" value={speed} onChange={(e) => setSpeed(Number(e.target.value) as (typeof SPEEDS)[number])} disabled={playing}>
          {SPEEDS.map((s) => (
            <option key={s} value={s}>
              {s}倍
            </option>
          ))}
        </select>
        <span className="spacer" />
        <button type="button" className="btn secondary" onClick={() => zoomAt(zoom * 1.5)} aria-label="拡大">
          ＋
        </button>
        <button type="button" className="btn secondary" onClick={() => zoomAt(zoom / 1.5)} aria-label="縮小">
          −
        </button>
        <button
          type="button"
          className="btn secondary"
          onClick={() => {
            setZoom(1);
            setPan({ x: 0, y: 0 });
          }}
        >
          全体
        </button>
      </div>
      {children}
    </div>
  );
}

/** オーバーレイ用：画像サイズと拡大率に応じた見やすい点の半径（元画像 px） */
export function markerRadius(width: number, zoom: number): number {
  return Math.max(4, width / 120) / Math.sqrt(zoom);
}

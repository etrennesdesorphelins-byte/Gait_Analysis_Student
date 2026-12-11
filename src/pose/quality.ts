// 推定品質の集計（要件 §7：信頼度の低い点・欠損を表示）。信頼度は実測誤差を意味しない。
import type { EventKey, Side } from '../domain/types';
import { LANDMARK_KEYS, type LandmarkKey } from './landmarks';
import type { RawLandmark, RawPose } from './poseEstimator';

export type PointStatus = 'ok' | 'low' | 'missing';

/** visibility が閾値未満なら低信頼度。visibility が無い場合は presence で判定し、どちらも無ければ ok とする。 */
export function pointStatus(p: RawLandmark | null | undefined, threshold: number): PointStatus {
  if (!p) return 'missing';
  const c = p.visibility ?? p.presence;
  return c !== undefined && c < threshold ? 'low' : 'ok';
}

export interface LandmarkQuality {
  key: LandmarkKey;
  low: number;
  missing: number;
}

export interface EventPointCheck {
  event: EventKey;
  frameIndex: number;
  key: LandmarkKey;
  status: PointStatus | 'outside';
}

export interface PoseQuality {
  total: number;
  /** 人物を検出できなかったフレーム数 */
  noPerson: number;
  perLandmark: LandmarkQuality[];
  /** イベント時に重要な点の状態（接地＝踵、離地＝足趾。要件 §7） */
  eventPoints: EventPointCheck[];
}

/** 接地（IC）は踵、離地（TO）は足趾を確認対象とする。 */
export function eventPointKey(ev: EventKey, side: Side): LandmarkKey {
  const s = EVENT_SIDE[ev] === 'ref' ? side : side === 'right' ? 'left' : 'right';
  const part = ev === 'contraTO' || ev === 'to' ? 'Toe' : 'Heel';
  return `${s}${part}` as LandmarkKey;
}

/** E1・E4・E5 は解析側、E2・E3 は対側 */
const EVENT_SIDE: Record<EventKey, 'ref' | 'contra'> = { ic1: 'ref', contraTO: 'contra', contraIC: 'contra', to: 'ref', ic2: 'ref' };

export function poseQuality(
  frames: readonly (RawPose | null)[],
  first: number,
  threshold: number,
  side: Side,
  events: Partial<Record<EventKey, { index: number }>>,
): PoseQuality {
  const perLandmark = LANDMARK_KEYS.map((key) => {
    let low = 0;
    let missing = 0;
    for (const f of frames) {
      const s = pointStatus(f?.[key], threshold);
      if (s === 'low') low++;
      else if (s === 'missing') missing++;
    }
    return { key, low, missing };
  });
  const eventPoints: EventPointCheck[] = [];
  for (const ev of Object.keys(EVENT_SIDE) as EventKey[]) {
    const f = events[ev];
    if (!f) continue;
    const key = eventPointKey(ev, side);
    const i = f.index - first;
    const status = i < 0 || i >= frames.length ? 'outside' : pointStatus(frames[i]?.[key], threshold);
    eventPoints.push({ event: ev, frameIndex: f.index, key, status });
  }
  return { total: frames.length, noPerson: frames.filter((f) => !f).length, perLandmark, eventPoints };
}

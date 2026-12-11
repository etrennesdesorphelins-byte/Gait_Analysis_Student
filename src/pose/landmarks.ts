// 解析に使うランドマーク（MediaPipe Pose 33点のうち12点）。
export const LANDMARK_KEYS = [
  'leftShoulder',
  'rightShoulder',
  'leftHip',
  'rightHip',
  'leftKnee',
  'rightKnee',
  'leftAnkle',
  'rightAnkle',
  'leftHeel',
  'rightHeel',
  'leftToe',
  'rightToe',
] as const;
export type LandmarkKey = (typeof LANDMARK_KEYS)[number];

/** MediaPipe Pose Landmarker のインデックス（left_foot_index=31 を足趾とする） */
export const MEDIAPIPE_INDEX: Record<LandmarkKey, number> = {
  leftShoulder: 11,
  rightShoulder: 12,
  leftHip: 23,
  rightHip: 24,
  leftKnee: 25,
  rightKnee: 26,
  leftAnkle: 27,
  rightAnkle: 28,
  leftHeel: 29,
  rightHeel: 30,
  leftToe: 31,
  rightToe: 32,
};

export const LANDMARK_LABEL_JA: Record<LandmarkKey, string> = {
  leftShoulder: '左肩',
  rightShoulder: '右肩',
  leftHip: '左股',
  rightHip: '右股',
  leftKnee: '左膝',
  rightKnee: '右膝',
  leftAnkle: '左足関節',
  rightAnkle: '右足関節',
  leftHeel: '左踵',
  rightHeel: '右踵',
  leftToe: '左足趾',
  rightToe: '右足趾',
};

/** 骨格の描画用の接続（同側） */
export const SKELETON_EDGES: [LandmarkKey, LandmarkKey][] = [
  ['leftShoulder', 'rightShoulder'],
  ['leftHip', 'rightHip'],
  ['leftShoulder', 'leftHip'],
  ['rightShoulder', 'rightHip'],
  ['leftHip', 'leftKnee'],
  ['leftKnee', 'leftAnkle'],
  ['leftAnkle', 'leftHeel'],
  ['leftHeel', 'leftToe'],
  ['leftAnkle', 'leftToe'],
  ['rightHip', 'rightKnee'],
  ['rightKnee', 'rightAnkle'],
  ['rightAnkle', 'rightHeel'],
  ['rightHeel', 'rightToe'],
  ['rightAnkle', 'rightToe'],
];

export function sideOf(key: LandmarkKey): 'left' | 'right' {
  return key.startsWith('left') ? 'left' : 'right';
}

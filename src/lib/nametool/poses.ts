// ============================================================
// ポーズのプリセット（出発点。置いたあと関節を微調整できる：1-C）
// 横向き用（side）と正面向き用（front）の2組を持つ。
//   side  … 斜め前・横・斜め後ろで使用。90=前（顔の向き）、-90=後ろ
//   front … 正面・後ろ向きで使用。90=画面右、-90=画面左。L=画面右側の手足
// 種類はここに足すだけで増やせる。
// ============================================================
import type { FigureView, PoseJoints } from './types';

type J = Partial<PoseJoints>;

export interface PosePreset {
  id: string;
  name: string;
  category: PoseCategory;
  side: J;
  front: J;
  /** このポーズを選んだとき、向きも変える場合 */
  view?: FigureView;
}

export type PoseCategory = 'stand' | 'move' | 'sit' | 'lie' | 'gesture';

export const POSE_CATEGORIES: { id: PoseCategory; name: string }[] = [
  { id: 'stand', name: '立ち' },
  { id: 'move', name: '動き' },
  { id: 'sit', name: '座る' },
  { id: 'lie', name: '寝る' },
  { id: 'gesture', name: 'しぐさ' },
];

export const BASE_JOINTS: PoseJoints = {
  torso: 0, neck: 0,
  shoulderL: 8, elbowL: 4, shoulderR: -8, elbowR: -4,
  hipL: 4, kneeL: 0, hipR: -4, kneeR: 0,
  headTurn: 0, torsoLen: 1, thighLen: 1,
};

const SIDE_STAND: J = { shoulderL: 6, elbowL: 8, shoulderR: -4, elbowR: 8, hipL: 3, kneeL: -3, hipR: -3, kneeR: -2 };

export const POSES: PosePreset[] = [
  // ---- 立ち ----
  { id: 'stand', name: '立つ', category: 'stand', side: SIDE_STAND, front: {} },
  {
    id: 'hands-hips', name: '腰に手', category: 'stand',
    side: { ...SIDE_STAND, shoulderL: -35, elbowL: 105, shoulderR: -35, elbowR: 105 },
    front: { shoulderL: 45, elbowL: -115, shoulderR: -45, elbowR: 115 },
  },
  {
    id: 'arms-crossed', name: '腕組み', category: 'stand',
    side: { ...SIDE_STAND, shoulderL: 22, elbowL: -112, shoulderR: 28, elbowR: -118 },
    front: { shoulderL: 14, elbowL: -112, shoulderR: -14, elbowR: 108 },
  },
  {
    id: 'raise-hand', name: '手を挙げる', category: 'stand',
    side: { ...SIDE_STAND, shoulderR: 160, elbowR: 15 },
    front: { shoulderL: 155, elbowL: 15 },
  },
  {
    id: 'point', name: '指さす', category: 'stand',
    side: { ...SIDE_STAND, shoulderR: 88, elbowR: 0 },
    front: { shoulderL: 88, elbowL: 0 },
  },
  {
    id: 'look-back', name: '振り向き', category: 'stand', view: 'back3q',
    side: { ...SIDE_STAND, neck: -8, headTurn: -1 },
    front: { headTurn: -1 },
  },
  {
    id: 'bow', name: 'お辞儀', category: 'stand',
    side: { ...SIDE_STAND, torso: 55, neck: 10, shoulderL: 18, elbowL: 4, shoulderR: 22, elbowR: 4, hipL: -6, hipR: -10 },
    front: { torsoLen: 0.65, neck: 0 },
  },
  {
    id: 'pocket', name: 'ポケットに手', category: 'stand',
    side: { ...SIDE_STAND, shoulderL: -14, elbowL: 32, shoulderR: -16, elbowR: 34 },
    front: { shoulderL: 22, elbowL: -40, shoulderR: -22, elbowR: 40 },
  },

  // 日常（追加）
  {
    id: 'wave', name: '手を振る', category: 'stand',
    side: { shoulderL: 6, elbowL: 8, shoulderR: 116, elbowR: 83, hipL: 3, kneeL: -3, hipR: -3, kneeR: -2 },
    front: { shoulderL: 114, elbowL: 87 },
  },
  {
    id: 'scratch-head', name: '頭をかく', category: 'stand',
    side: { shoulderL: 6, elbowL: 8, shoulderR: 133, elbowR: 106, hipL: 3, kneeL: -3, hipR: -3, kneeR: -2 },
    front: { shoulderL: 146, elbowL: 103 },
  },
  {
    id: 'hand-mouth', name: '口元に手', category: 'stand',
    side: { shoulderL: 6, elbowL: 8, shoulderR: 73, elbowR: 138, hipL: 3, kneeL: -3, hipR: -3, kneeR: -2 },
    front: { shoulderL: -69, elbowL: -139 },
  },
  {
    id: 'hands-together', name: '両手を合わせる', category: 'stand',
    side: { shoulderL: 45, elbowL: 147, shoulderR: 43, elbowR: 138, hipL: 3, kneeL: -3, hipR: -3, kneeR: -2 },
    front: { shoulderL: -44, elbowL: -143, shoulderR: 44, elbowR: 143 },
  },
  {
    id: 'hands-behind', name: '後ろで手を組む', category: 'stand',
    side: { shoulderL: -61, elbowL: 101, shoulderR: -58, elbowR: 102, hipL: 3, kneeL: -3, hipR: -3, kneeR: -2 },
    front: { shoulderL: 5, elbowL: -6, shoulderR: -5, elbowR: 6 },
  },
  {
    id: 'lean-wall', name: '壁にもたれる', category: 'stand',
    side: { torso: -8, shoulderL: -14, elbowL: 32, shoulderR: -16, elbowR: 34, hipL: 12, kneeL: -4, hipR: 4, kneeR: -38 },
    front: { shoulderL: 22, elbowL: -40, shoulderR: -22, elbowR: 40, hipL: 4, kneeL: 0, hipR: 6, kneeR: 18 },
  },
  {
    id: 'stretch', name: '伸びをする', category: 'stand',
    side: { torso: -4, neck: -14, shoulderL: 172, elbowL: 0, shoulderR: 176, elbowR: 0, hipL: 3, kneeL: -3, hipR: -3, kneeR: -2 },
    front: { neck: 0, shoulderL: 168, elbowL: 0, shoulderR: -168, elbowR: 0 },
  },

  // ---- 動き ----
  {
    id: 'walk', name: '歩く', category: 'move',
    side: { shoulderL: 22, elbowL: 18, shoulderR: -22, elbowR: 14, hipL: -20, kneeL: -12, hipR: 22, kneeR: -4 },
    front: { shoulderL: 12, elbowL: 6, shoulderR: -12, elbowR: -6, hipL: 6, kneeL: 0, hipR: -2, kneeR: 0 },
  },
  {
    id: 'run', name: '走る', category: 'move',
    side: { torso: 18, neck: 4, shoulderL: -45, elbowL: 75, shoulderR: 55, elbowR: 75, hipL: -35, kneeL: -70, hipR: 65, kneeR: -75 },
    front: { shoulderL: 35, elbowL: 80, shoulderR: -35, elbowR: -80, hipL: 14, kneeL: -10, hipR: -10, kneeR: 30 },
  },
  {
    id: 'jump', name: 'ジャンプ', category: 'move',
    side: { torso: 6, shoulderL: 145, elbowL: 10, shoulderR: 155, elbowR: 10, hipL: 15, kneeL: -75, hipR: 35, kneeR: -85 },
    front: { shoulderL: 150, elbowL: 10, shoulderR: -150, elbowR: -10, hipL: 25, kneeL: -45, hipR: -25, kneeR: 45 },
  },
  {
    id: 'fall', name: '転ぶ', category: 'move',
    side: { torso: 70, neck: -15, shoulderL: 105, elbowL: 10, shoulderR: 115, elbowR: 10, hipL: -45, kneeL: -10, hipR: -20, kneeR: -25 },
    front: { torso: 25, neck: 10, shoulderL: 120, elbowL: 20, shoulderR: -60, elbowR: -20, hipL: 20, kneeL: 0, hipR: -40, kneeR: 10 },
  },
  {
    id: 'reach', name: '手を伸ばす', category: 'move',
    side: { torso: 22, shoulderL: 80, elbowL: 5, shoulderR: 100, elbowR: 0, hipL: -25, kneeL: -6, hipR: 18, kneeR: -8 },
    front: { shoulderL: 100, elbowL: 0, shoulderR: -20, elbowR: -10 },
  },

  // ---- 座る ----
  {
    id: 'sit-chair', name: '椅子に座る', category: 'sit',
    side: { shoulderL: 22, elbowL: 55, shoulderR: 18, elbowR: 60, hipL: 85, kneeL: -85, hipR: 90, kneeR: -90 },
    front: { shoulderL: 14, elbowL: -30, shoulderR: -14, elbowR: 30, hipL: 14, kneeL: -14, hipR: -14, kneeR: 14, thighLen: 0.3 },
  },
  {
    id: 'sit-cross', name: 'あぐら', category: 'sit',
    side: { torso: 4, shoulderL: 25, elbowL: 35, shoulderR: 30, elbowR: 35, hipL: 75, kneeL: -160, hipR: 80, kneeR: -165 },
    front: { shoulderL: 25, elbowL: 15, shoulderR: -25, elbowR: -15, hipL: 70, kneeL: -150, hipR: -70, kneeR: 150 },
  },
  {
    id: 'sit-hug', name: '体育座り', category: 'sit',
    side: { torso: -6, shoulderL: 70, elbowL: 35, shoulderR: 75, elbowR: 35, hipL: 140, kneeL: -122, hipR: 135, kneeR: -118 },
    front: { shoulderL: 12, elbowL: -40, shoulderR: -12, elbowR: 40, hipL: 165, kneeL: -160, hipR: -165, kneeR: 160, thighLen: 0.55, torsoLen: 0.9 },
  },
  {
    id: 'seiza', name: '正座', category: 'sit',
    side: { shoulderL: 14, elbowL: 40, shoulderR: 16, elbowR: 42, hipL: 88, kneeL: -176, hipR: 90, kneeR: -178 },
    front: { shoulderL: 12, elbowL: -30, shoulderR: -12, elbowR: 30, hipL: 12, kneeL: 166, hipR: -12, kneeR: -166, thighLen: 0.35 },
  },
  {
    id: 'squat', name: 'しゃがむ', category: 'sit',
    side: { torso: 28, neck: -8, shoulderL: 55, elbowL: 25, shoulderR: 62, elbowR: 22, hipL: 118, kneeL: -128, hipR: 125, kneeR: -138 },
    front: { shoulderL: 35, elbowL: -20, shoulderR: -35, elbowR: 20, hipL: 150, kneeL: -160, hipR: -150, kneeR: 160, torsoLen: 0.9 },
  },

  // 日常（追加）
  {
    id: 'chin-rest', name: '頬杖をつく', category: 'sit',
    side: { torso: 14, neck: -6, hipL: 85, kneeL: -85, hipR: 90, kneeR: -90, shoulderR: 57, elbowR: 149, shoulderL: 12, elbowL: 78 },
    front: { hipL: 14, kneeL: -14, hipR: -14, kneeR: 14, thighLen: 0.3, shoulderL: -58, elbowL: -147, shoulderR: -7, elbowR: 119 },
  },
  {
    id: 'desk-work', name: '机で作業する', category: 'sit',
    side: { torso: 10, neck: 16, hipL: 85, kneeL: -85, hipR: 90, kneeR: -90, shoulderL: 14, elbowL: 74, shoulderR: 18, elbowR: 72 },
    front: { hipL: 14, kneeL: -14, hipR: -14, kneeR: 14, thighLen: 0.3, neck: 0, shoulderL: 18, elbowL: -104, shoulderR: -18, elbowR: 104 },
  },
  {
    id: 'sit-legs-crossed', name: '足を組んで座る', category: 'sit',
    side: { shoulderL: 18, elbowL: 50, shoulderR: 16, elbowR: 55, hipL: 86, kneeL: -86, hipR: 100, kneeR: -82 },
    front: { shoulderL: 14, elbowL: -30, shoulderR: -14, elbowR: 30, hipL: 10, kneeL: -10, hipR: -30, kneeR: 72, thighLen: 0.3 },
  },
  {
    id: 'desk-slump', name: '机に突っ伏す', category: 'sit',
    side: { torso: 62, neck: 38, hipL: 85, kneeL: -85, hipR: 90, kneeR: -90, shoulderL: 66, elbowL: -150, shoulderR: 72, elbowR: -158 },
    front: { hipL: 14, kneeL: -14, hipR: -14, kneeR: 14, thighLen: 0.3, torsoLen: 0.45, neck: 0, headTurn: 2, shoulderL: 162, elbowL: 146, shoulderR: -162, elbowR: -146 },
  },
  {
    id: 'side-sit', name: '横座り', category: 'sit',
    side: { shoulderL: 16, elbowL: 40, shoulderR: -22, elbowR: 4, hipL: 92, kneeL: -174, hipR: 70, kneeR: -158 },
    front: { shoulderL: 14, elbowL: -30, shoulderR: -34, elbowR: 0, hipL: 24, kneeL: 72, hipR: -6, kneeR: 98, thighLen: 0.35 },
  },

  // ---- 寝る ----
  {
    id: 'lie-back', name: '仰向け', category: 'lie',
    side: { torso: -90, neck: 0, shoulderL: 88, elbowL: 0, shoulderR: 92, elbowR: 0, hipL: 88, kneeL: 0, hipR: 92, kneeR: 0 },
    front: { torso: -90, shoulderL: 80, elbowL: 0, shoulderR: 100, elbowR: 0, hipL: 86, kneeL: 0, hipR: 94, kneeR: 0 },
  },
  {
    id: 'lie-front', name: 'うつ伏せ', category: 'lie',
    side: { torso: -90, neck: 0, headTurn: 2, shoulderL: -96, elbowL: 0, shoulderR: -88, elbowR: 0, hipL: 88, kneeL: 0, hipR: 92, kneeR: 0 },
    front: { torso: -90, headTurn: 2, shoulderL: -100, elbowL: 0, shoulderR: -80, elbowR: 0, hipL: 86, kneeL: 0, hipR: 94, kneeR: 0 },
  },
  {
    id: 'lie-side', name: '横向きに寝る', category: 'lie',
    side: { torso: -90, neck: 0, shoulderL: -150, elbowL: 40, shoulderR: -162, elbowR: 50, hipL: 120, kneeL: -45, hipR: 135, kneeR: -60 },
    front: { torso: -90, shoulderL: -150, elbowL: 40, shoulderR: -162, elbowR: 50, hipL: 120, kneeL: -45, hipR: 135, kneeR: -60 },
  },

  // 日常（追加）
  {
    id: 'lie-phone', name: 'うつ伏せでスマホ', category: 'lie', view: 'side',
    side: { torso: 72, neck: -48, shoulderL: 58, elbowL: 52, shoulderR: 62, elbowR: 50, hipL: -94, kneeL: -86, hipR: -96, kneeR: -112 },
    front: { torsoLen: 0.45, neck: 0, shoulderL: 22, elbowL: -150, shoulderR: -22, elbowR: 150, hipL: 172, kneeL: 0, hipR: -172, kneeR: 0, thighLen: 0.25 },
  },

  // ---- しぐさ・感情 ----
  {
    id: 'guts', name: 'ガッツポーズ', category: 'gesture',
    side: { ...SIDE_STAND, shoulderR: 110, elbowR: 65, shoulderL: 10, elbowL: 40 },
    front: { shoulderL: 95, elbowL: 80, shoulderR: -95, elbowR: -80 },
  },
  {
    id: 'head-hold', name: '頭を抱える', category: 'gesture',
    side: { ...SIDE_STAND, torso: 15, neck: 18, shoulderL: 140, elbowL: 105, shoulderR: 148, elbowR: 100 },
    front: { neck: 0, shoulderL: 140, elbowL: -120, shoulderR: -140, elbowR: 120 },
  },
  {
    id: 'surprise', name: '驚く', category: 'gesture',
    side: { torso: -18, neck: -12, shoulderL: 120, elbowL: -25, shoulderR: 140, elbowR: -20, hipL: -12, kneeL: -6, hipR: 8, kneeR: -10 },
    front: { shoulderL: 125, elbowL: -30, shoulderR: -125, elbowR: 30, hipL: 10, kneeL: 0, hipR: -10, kneeR: 0 },
  },
  {
    id: 'depressed', name: '落ち込む', category: 'gesture',
    side: { torso: 25, neck: 30, shoulderL: 12, elbowL: 4, shoulderR: 16, elbowR: 4, hipL: 2, kneeL: -10, hipR: -2, kneeR: -12 },
    front: { torsoLen: 0.9, neck: 0, shoulderL: 4, elbowL: 0, shoulderR: -4, elbowR: 0 },
  },
  {
    id: 'think', name: '考える', category: 'gesture',
    side: { ...SIDE_STAND, neck: 6, shoulderR: 25, elbowR: 140, shoulderL: 40, elbowL: 85 },
    front: { shoulderL: 30, elbowL: -150, shoulderR: -16, elbowR: 110 },
  },
  {
    id: 'phone', name: 'スマホを見る', category: 'gesture',
    side: { ...SIDE_STAND, neck: 22, shoulderL: 38, elbowL: 95, shoulderR: 42, elbowR: 92 },
    front: { neck: 0, shoulderL: 14, elbowL: -100, shoulderR: -14, elbowR: 100 },
  },
  // 日常（追加）
  {
    id: 'phone-call', name: '電話する', category: 'gesture',
    side: { shoulderL: 6, elbowL: 8, shoulderR: 109, elbowR: 138, hipL: 3, kneeL: -3, hipR: -3, kneeR: -2 },
    front: { shoulderL: -102, elbowL: -136 },
  },
  {
    id: 'drink', name: '飲む', category: 'gesture',
    side: { shoulderL: 6, elbowL: 8, shoulderR: 79, elbowR: 140, hipL: 3, kneeL: -3, hipR: -3, kneeR: -2, neck: -12 },
    front: { shoulderL: -69, elbowL: -139 },
  },
  {
    id: 'eat', name: '食べる', category: 'gesture',
    side: { shoulderL: 20, elbowL: 70, shoulderR: 69, elbowR: 134, hipL: 3, kneeL: -3, hipR: -3, kneeR: -2, neck: 8 },
    front: { shoulderL: -65, elbowL: -139, shoulderR: -7, elbowR: 145 },
  },
  {
    id: 'clap', name: '拍手', category: 'gesture',
    side: { shoulderL: 19, elbowL: 149, shoulderR: 24, elbowR: 137, hipL: 3, kneeL: -3, hipR: -3, kneeR: -2 },
    front: { shoulderL: -21, elbowL: -145, shoulderR: 21, elbowR: 145 },
  },
  {
    id: 'cover-face', name: '両手で顔を覆う', category: 'gesture',
    side: { shoulderL: 88, elbowL: 128, shoulderR: 81, elbowR: 124, hipL: 3, kneeL: -3, hipR: -3, kneeR: -2, neck: 12 },
    front: { neck: 0, shoulderL: -91, elbowL: -128, shoulderR: 91, elbowR: 128 },
  },
  {
    id: 'open-arms', name: '両手を広げる', category: 'gesture',
    side: { shoulderL: -48, elbowL: -14, shoulderR: 52, elbowR: 18, hipL: 3, kneeL: -3, hipR: -3, kneeR: -2 },
    front: { shoulderL: 62, elbowL: 20, shoulderR: -62, elbowR: -20 },
  },
];

export function poseById(id: string) {
  return POSES.find((p) => p.id === id) ?? POSES[0];
}

export function isFrontView(view: FigureView) {
  return view === 'front' || view === 'back';
}

/** プリセットから実際の関節角度を作る（向きに合わせて正面用／横用を選ぶ） */
export function jointsFor(presetId: string, view: FigureView): PoseJoints {
  const p = poseById(presetId);
  const set = isFrontView(view) ? p.front : p.side;
  return { ...BASE_JOINTS, ...set };
}

export const VIEWS: { id: FigureView; name: string }[] = [
  { id: 'front', name: '正面' },
  { id: 'front3q', name: '斜め前' },
  { id: 'side', name: '横' },
  { id: 'back3q', name: '斜め後ろ' },
  { id: 'back', name: '後ろ' },
];

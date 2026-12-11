// ============================================================
// 簡易人型の骨組み計算（描画・当たり判定・選択枠で共通）
// 座標は人物ローカル（骨盤=原点、拡大縮小・回転・反転の前）。単位はページ単位（倍率1のとき）。
// ============================================================
import { isFrontView } from './poses';
import type { Figure, FigureView, Framing, PoseJoints, Rect, Vec } from './types';

export const BODY = {
  headR: 24,
  neck: 8,
  torso: 92,
  upperArm: 52,
  foreArm: 48,
  thigh: 70,
  shin: 66,
  foot: 17,
  limbW: 13,
  handR: 8,
};

/** 線の太さ（ページ単位。人物の大きさに関わらず一定にする） */
export const FIGURE_OUTLINE = 3.5;

const SHOULDER: Record<FigureView, [number, number]> = {
  // [奥(L)側のx, 手前(R)側のx]
  front: [32, -32],
  front3q: [16, -24],
  side: [3, -3],
  back3q: [16, -24],
  back: [32, -32],
};
const HIP: Record<FigureView, [number, number]> = {
  front: [17, -17],
  front3q: [9, -14],
  side: [2, -2],
  back3q: [9, -14],
  back: [17, -17],
};
const VIEW_ORDER: FigureView[] = ['front', 'front3q', 'side', 'back3q', 'back'];

const rad = (d: number) => (d * Math.PI) / 180;
/** 真下=0、右=90 の角度を方向ベクトルに */
const dir = (deg: number): Vec => ({ x: Math.sin(rad(deg)), y: Math.cos(rad(deg)) });
const add = (a: Vec, b: Vec, k = 1): Vec => ({ x: a.x + b.x * k, y: a.y + b.y * k });

export interface Limb {
  points: [Vec, Vec, Vec];
  end: Vec; // 手先・足先
  isLeg: boolean;
  far: boolean;
}

export interface FigureGeometry {
  view: FigureView;
  up: Vec;
  torsoLen: number;
  headView: FigureView;
  pelvis: Vec;
  chest: Vec;
  head: Vec;
  headAngle: number;
  torsoPoly: Vec[];
  arms: { L: Limb; R: Limb };
  legs: { L: Limb; R: Limb };
  bounds: Rect;
}

export function figureGeometry(view: FigureView, j: PoseJoints): FigureGeometry {
  const t = j.torso;
  const up = { x: Math.sin(rad(t)), y: -Math.cos(rad(t)) };
  const right = { x: Math.cos(rad(t)), y: Math.sin(rad(t)) };
  const pelvis = { x: 0, y: 0 };
  const torsoLen = BODY.torso * (j.torsoLen || 1);
  const chest = add(pelvis, up, torsoLen);
  const headAngle = t + j.neck;
  const headUp = { x: Math.sin(rad(headAngle)), y: -Math.cos(rad(headAngle)) };
  const head = add(chest, headUp, BODY.neck + BODY.headR);

  const [shL, shR] = SHOULDER[view];
  const [hpL, hpR] = HIP[view];
  const shoulderAt = (ox: number) => add(add(chest, right, ox), up, -6);
  const hipAt = (ox: number) => add(pelvis, right, ox);

  const front = isFrontView(view);
  const footDir = (shinAngle: number, side: 'L' | 'R') => {
    if (front) return dir(shinAngle + (side === 'L' ? 62 : -62));
    if (view === 'front3q') return dir(shinAngle + 78);
    if (view === 'back3q') return dir(shinAngle + 96);
    return dir(shinAngle + 90);
  };

  const arm = (ox: number, s: number, e: number, far: boolean): Limb => {
    const a = shoulderAt(ox);
    const b = add(a, dir(s), BODY.upperArm);
    const c = add(b, dir(s + e), BODY.foreArm);
    return { points: [a, b, c], end: c, isLeg: false, far };
  };
  const leg = (ox: number, h: number, k: number, side: 'L' | 'R', far: boolean): Limb => {
    const a = hipAt(ox);
    const b = add(a, dir(h), BODY.thigh * (j.thighLen ?? 1));
    const c = add(b, dir(h + k), BODY.shin);
    const foot = add(c, footDir(h + k, side), front ? BODY.foot * 0.7 : BODY.foot);
    return { points: [a, b, c], end: foot, isLeg: true, far };
  };

  const arms = {
    L: arm(shL, j.shoulderL, j.elbowL, true),
    R: arm(shR, j.shoulderR, j.elbowR, false),
  };
  const legs = {
    L: leg(hpL, j.hipL, j.kneeL, 'L', true),
    R: leg(hpR, j.hipR, j.kneeR, 'R', false),
  };

  const torsoPoly = [
    shoulderAt(shR),
    shoulderAt(shL),
    hipAt(hpL + (front ? 3 : 4)),
    hipAt(hpR - (front ? 3 : 4)),
  ].map((p, i) => (i < 2 ? add(p, up, 4) : p));

  const vi = VIEW_ORDER.indexOf(view);
  const headView = VIEW_ORDER[Math.max(0, Math.min(4, vi + (j.headTurn || 0)))];

  // 外接矩形
  const pts: Vec[] = [
    ...torsoPoly,
    ...arms.L.points, ...arms.R.points, ...legs.L.points, ...legs.R.points,
    legs.L.end, legs.R.end,
    { x: head.x - BODY.headR, y: head.y - BODY.headR },
    { x: head.x + BODY.headR, y: head.y + BODY.headR },
  ];
  const pad = BODY.limbW / 2 + 4;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of pts) {
    minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
  }
  const bounds = { x: minX - pad, y: minY - pad, w: maxX - minX + pad * 2, h: maxY - minY + pad * 2 };

  return { view, up, torsoLen, headView, pelvis, chest, head, headAngle, torsoPoly, arms, legs, bounds };
}

// ---------- 写す範囲（全身・上半身・バストアップ・下半身・手動の切れ目） ----------

export const FRAMINGS: { id: Framing; name: string }[] = [
  { id: 'full', name: '全身' },
  { id: 'upper', name: '上半身' },
  { id: 'bust', name: 'バストアップ' },
  { id: 'lower', name: '下半身' },
];

export const FRAMING_CUSTOM_NAME = '切れ目を手で調整';

/**
 * 切れ目：胴の軸に対してまっすぐな線。値は骨盤から頭の方向への距離（胴の長さ＝1）。
 * bottom より下（足側）と、top より上（頭側）を消す。null は切らない。
 */
export interface Crop {
  top: number | null;
  bottom: number | null;
}

/** プリセットの切れ目 */
export function presetCrop(framing: Framing): Crop {
  switch (framing) {
    case 'upper':
      return { top: null, bottom: 0.02 };
    case 'bust':
      return { top: null, bottom: 0.52 };
    case 'lower':
      return { top: 0.12, bottom: null };
    default:
      return { top: null, bottom: null };
  }
}

/** 人物の今の切れ目（手で調整していればそれ、なければプリセットから） */
export function cropOf(f: { framing?: Framing; crop?: Crop }): Crop {
  return f.crop ?? presetCrop(f.framing ?? 'full');
}

const noCrop = (c: Crop) => c.top === null && c.bottom === null;

/** 点の、骨盤から胴の軸に沿った距離（胴の長さ＝1） */
export function axisPos(g: FigureGeometry, p: Vec) {
  return ((p.x - g.pelvis.x) * g.up.x + (p.y - g.pelvis.y) * g.up.y) / g.torsoLen;
}

function keeps(c: Crop, g: FigureGeometry, p: Vec) {
  const d = axisPos(g, p);
  if (c.bottom !== null && d < c.bottom - 0.0001) return false;
  if (c.top !== null && d > c.top + 0.0001) return false;
  return true;
}

/** 体全体の軸方向の範囲（足先〜頭のてっぺん） */
export function axisExtent(view: FigureView, j: PoseJoints): { min: number; max: number } {
  const g = figureGeometry(view, j);
  const ds = bodySamples(g).map((p) => axisPos(g, p));
  return { min: Math.min(...ds), max: Math.max(...ds) };
}

/** 切り取り用の多角形（人物ローカル座標）。切らないなら null */
export function cropClip(g: FigureGeometry, c: Crop): Vec[] | null {
  if (noCrop(c)) return null;
  const right = { x: -g.up.y, y: g.up.x };
  const L = 2000;
  const lo = c.bottom === null ? -L : c.bottom * g.torsoLen;
  const hi = c.top === null ? L : c.top * g.torsoLen;
  const a = add(g.pelvis, g.up, lo), b = add(g.pelvis, g.up, hi);
  return [add(a, right, -L), add(a, right, L), add(b, right, L), add(b, right, -L)];
}

/** 切れ目の線の両端（人物ローカル座標）。体の幅に合わせて少し長めに */
export function cropLine(g: FigureGeometry, at: number): [Vec, Vec] {
  const right = { x: -g.up.y, y: g.up.x };
  const samples = bodySamples(g);
  const side = samples.map((p) => (p.x - g.pelvis.x) * right.x + (p.y - g.pelvis.y) * right.y);
  const lo = Math.min(...side) - 14, hi = Math.max(...side) + 14;
  const c = add(g.pelvis, g.up, at * g.torsoLen);
  return [add(c, right, lo), add(c, right, hi)];
}

function bodySamples(g: FigureGeometry): Vec[] {
  const samples: Vec[] = [...g.torsoPoly];
  const seg = (a: Vec, b: Vec) => {
    for (let i = 0; i <= 10; i++) samples.push({ x: a.x + ((b.x - a.x) * i) / 10, y: a.y + ((b.y - a.y) * i) / 10 });
  };
  for (const l of [g.arms.L, g.arms.R, g.legs.L, g.legs.R]) {
    seg(l.points[0], l.points[1]);
    seg(l.points[1], l.points[2]);
    seg(l.points[2], l.end);
  }
  seg(g.torsoPoly[0], g.torsoPoly[3]);
  seg(g.torsoPoly[1], g.torsoPoly[2]);
  seg(g.chest, g.head);
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    samples.push({ x: g.head.x + Math.cos(a) * BODY.headR, y: g.head.y + Math.sin(a) * BODY.headR });
  }
  return samples;
}

/** 見えている部分の外接矩形（人物ローカル座標） */
export function visibleBounds(view: FigureView, j: PoseJoints, crop: Crop | Framing = 'full'): Rect {
  const c = typeof crop === 'string' ? presetCrop(crop) : crop;
  const g = figureGeometry(view, j);
  if (noCrop(c)) return g.bounds;
  const kept = bodySamples(g).filter((p) => keeps(c, g, p));
  // 切れ目の線そのものも見えている範囲に含める
  for (const at of [c.top, c.bottom]) if (at !== null) kept.push(...cropLine(g, at));
  if (kept.length === 0) return g.bounds;
  const pad = BODY.limbW / 2 + 4;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of kept) {
    minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
  }
  return { x: minX - pad, y: minY - pad, w: maxX - minX + pad * 2, h: maxY - minY + pad * 2 };
}

// ---------- ローカル座標 ↔ ページ座標（人物・パーツ共通） ----------

export interface Placed {
  x: number;
  y: number;
  scale: number;
  rotation: number;
  flipX: boolean;
}

export function localToPage(f: Placed, p: Vec): Vec {
  const sx = f.scale * (f.flipX ? -1 : 1);
  const x = p.x * sx, y = p.y * f.scale;
  const r = rad(f.rotation);
  return { x: f.x + x * Math.cos(r) - y * Math.sin(r), y: f.y + x * Math.sin(r) + y * Math.cos(r) };
}

export function placedTransform(f: Placed): string {
  return `translate(${f.x} ${f.y}) rotate(${f.rotation}) scale(${f.scale * (f.flipX ? -1 : 1)} ${f.scale})`;
}

/** ローカルの矩形をページ上の4隅に（左上・右上・右下・左下。反転しても見た目の順を保つ） */
export function rectCorners(f: Placed, b: Rect): Vec[] {
  const local = [
    { x: b.x, y: b.y }, { x: b.x + b.w, y: b.y }, { x: b.x + b.w, y: b.y + b.h }, { x: b.x, y: b.y + b.h },
  ];
  const c = local.map((p) => localToPage(f, p));
  return f.flipX ? [c[1], c[0], c[3], c[2]] : c;
}

export const figureToPage = localToPage;
export const figureTransform = placedTransform;

export function figureCorners(f: Figure): Vec[] {
  return rectCorners(f, visibleBounds(f.view, f.pose.joints, cropOf(f)));
}

/** 見えている部分の中心（ページ座標）。所属コマの判定などに使う */
export function figureVisibleCenter(f: Figure): Vec {
  const b = visibleBounds(f.view, f.pose.joints, cropOf(f));
  return localToPage(f, { x: b.x + b.w / 2, y: b.y + b.h / 2 });
}

/** ページ座標 → ローカル座標（localToPage の逆） */
export function pageToLocal(f: Placed, p: Vec): Vec {
  const r = rad(-f.rotation);
  const dx = p.x - f.x, dy = p.y - f.y;
  const x = dx * Math.cos(r) - dy * Math.sin(r);
  const y = dx * Math.sin(r) + dy * Math.cos(r);
  return { x: x / (f.scale * (f.flipX ? -1 : 1)), y: y / f.scale };
}

export type JointName = 'head' | 'chest' | 'elbowL' | 'handL' | 'elbowR' | 'handR' | 'kneeL' | 'footL' | 'kneeR' | 'footR';

export const JOINT_NAMES: JointName[] = ['head', 'chest', 'elbowL', 'handL', 'elbowR', 'handR', 'kneeL', 'footL', 'kneeR', 'footR'];

/** 関節の点の位置（ローカル）と、奥側かどうか */
export function jointPoints(view: FigureView, j: PoseJoints): Record<JointName, { p: Vec; far: boolean }> {
  const g = figureGeometry(view, j);
  return {
    head: { p: g.head, far: false },
    chest: { p: g.chest, far: false },
    elbowL: { p: g.arms.L.points[1], far: true },
    handL: { p: g.arms.L.points[2], far: true },
    elbowR: { p: g.arms.R.points[1], far: false },
    handR: { p: g.arms.R.points[2], far: false },
    kneeL: { p: g.legs.L.points[1], far: true },
    footL: { p: g.legs.L.points[2], far: true },
    kneeR: { p: g.legs.R.points[1], far: false },
    footR: { p: g.legs.R.points[2], far: false },
  };
}

const deg = (r: number) => (r * 180) / Math.PI;
/** 真下=0、右=90 の角度 */
const downAngle = (from: Vec, to: Vec) => deg(Math.atan2(to.x - from.x, to.y - from.y));
/** 真上=0、右=90 の角度（胴・首用） */
const upAngle = (from: Vec, to: Vec) => deg(Math.atan2(to.x - from.x, -(to.y - from.y)));
const norm = (a: number) => ((a % 360) + 540) % 360 - 180;

/** 関節の点をローカル座標 target へ動かしたときの角度の変更 */
export function jointDrag(view: FigureView, j: PoseJoints, name: JointName, target: Vec): Partial<PoseJoints> {
  const g = figureGeometry(view, j);
  switch (name) {
    case 'head':
      return { neck: norm(upAngle(g.chest, target) - j.torso) };
    case 'chest':
      return { torso: norm(upAngle(g.pelvis, target)) };
    case 'elbowL':
      return { shoulderL: norm(downAngle(g.arms.L.points[0], target)) };
    case 'handL':
      return { elbowL: norm(downAngle(g.arms.L.points[1], target) - j.shoulderL) };
    case 'elbowR':
      return { shoulderR: norm(downAngle(g.arms.R.points[0], target)) };
    case 'handR':
      return { elbowR: norm(downAngle(g.arms.R.points[1], target) - j.shoulderR) };
    case 'kneeL':
      return { hipL: norm(downAngle(g.legs.L.points[0], target)) };
    case 'footL':
      return { kneeL: norm(downAngle(g.legs.L.points[1], target) - j.hipL) };
    case 'kneeR':
      return { hipR: norm(downAngle(g.legs.R.points[0], target)) };
    case 'footR':
      return { kneeR: norm(downAngle(g.legs.R.points[1], target) - j.hipR) };
  }
}

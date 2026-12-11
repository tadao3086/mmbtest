// ============================================================
// パーツ（顔・目元・口元・手・足）の一覧と大きさ（ローカル座標、倍率1のとき）
// 表情や細かな形は描かない。表情・動きの詳細はテキストネームで指定する（仕様5-2・7）。
// ============================================================
import { localToPage, rectCorners } from './figureModel';
import type { FigureView, PartCloseup, PartKind, Rect, Vec } from './types';

export type PartGroup = 'face' | 'hand' | 'foot';

export const PART_KINDS: { id: PartKind; name: string; group: PartGroup }[] = [
  { id: 'face-front', name: '顔（正面）', group: 'face' },
  { id: 'face-front3q', name: '顔（斜め前）', group: 'face' },
  { id: 'face-side', name: '顔（横）', group: 'face' },
  { id: 'face-back3q', name: '顔（斜め後ろ）', group: 'face' },
  { id: 'face-back', name: '顔（後ろ）', group: 'face' },
  { id: 'eyes', name: '目元', group: 'face' },
  { id: 'mouth', name: '口元', group: 'face' },
  { id: 'hand-open', name: '手（開く）', group: 'hand' },
  { id: 'hand-fist', name: '手（握る）', group: 'hand' },
  { id: 'hand-point', name: '手（指さす）', group: 'hand' },
  { id: 'hand-grab', name: '手（つかむ）', group: 'hand' },
  { id: 'foot-side', name: '足（横）', group: 'foot' },
  { id: 'foot-front', name: '足（正面）', group: 'foot' },
];

export const PART_GROUPS: { id: PartGroup; name: string }[] = [
  { id: 'face', name: '顔・目元・口元' },
  { id: 'hand', name: '手' },
  { id: 'foot', name: '足' },
];

export function partName(kind: PartKind) {
  return PART_KINDS.find((k) => k.id === kind)?.name ?? 'パーツ';
}

export function faceView(kind: PartKind): FigureView | null {
  return kind.startsWith('face-') ? (kind.slice(5) as FigureView) : null;
}

const BOUNDS: Record<string, Rect> = {
  face: { x: -56, y: -56, w: 112, h: 112 },
  eyes: { x: -92, y: -34, w: 184, h: 64 },
  mouth: { x: -54, y: -26, w: 108, h: 58 },
  hand: { x: -54, y: -70, w: 104, h: 140 },
  foot: { x: -62, y: -76, w: 128, h: 112 },
};

export function partBounds(kind: PartKind): Rect {
  if (kind.startsWith('face-')) return BOUNDS.face;
  if (kind === 'eyes') return BOUNDS.eyes;
  if (kind === 'mouth') return BOUNDS.mouth;
  if (kind.startsWith('hand-')) return BOUNDS.hand;
  return BOUNDS.foot;
}

export function partCorners(p: PartCloseup): Vec[] {
  return rectCorners(p, partBounds(p.kind));
}

export function partTop(p: PartCloseup): Vec {
  const b = partBounds(p.kind);
  return localToPage(p, { x: b.x + b.w / 2, y: b.y });
}

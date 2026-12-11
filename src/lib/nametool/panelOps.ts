// ============================================================
// コマ割りの強化（第2段階 2-A）
//  ・頂点の移動（斜めコマ・台形）と、隣のコマの角の連動（境界線ごと動く）
//  ・コマの間隔をまとめて調整（余白スライダー）
//  ・断ち切り（辺をページの端まで伸ばす）
//  ・コマの複製（同じページ／別ページ）
// ============================================================
import { bbox } from './geometry';
import { newId } from './ids';
import type { Panel, ProjectDoc, Vec } from './types';

export interface VertexRef {
  panelId: string;
  idx: number;
}

/** 連動させる角を探す距離（ページ単位）。テンプレートの間隔より少し広い */
export const LINK_DISTANCE = 75;

/** ある角の近くにある「他のコマの角」（境界をはさんで向かい合う角） */
export function linkedVertices(doc: ProjectDoc, panelId: string, idx: number, dist = LINK_DISTANCE): VertexRef[] {
  const p = doc.panels[panelId];
  if (!p) return [];
  const v = p.points[idx];
  const out: VertexRef[] = [];
  for (const id of doc.pages[p.pageId].panelIds) {
    if (id === panelId) continue;
    const q = doc.panels[id];
    if (q.locked) continue;
    q.points.forEach((w, i) => {
      if (Math.hypot(w.x - v.x, w.y - v.y) <= dist) out.push({ panelId: id, idx: i });
    });
  }
  return out;
}

/**
 * 動かす頂点。自分の角は follow なし（そのまま動く）。
 * 連動で動く隣のコマの角は、間にある境目（辺）に対して「直角の向き」の動きだけを受け継ぐ（follow）。
 *   連動するのは、縦の境目をはさんだ左右のコマだけ（左右の動きだけを受け継ぐ）。
 *   上下のコマ（横の境目の向こう）は動かさない。→ 角を上下に動かしても、上下の段は動かない。
 */
export type DragTarget = VertexRef & { orig: Vec; k: number; follow?: { n: Vec; k: number }[] };

/** 点 p の、線分 a→b に沿った位置 t（はみ出しあり）と、線分の外側へのはみ出し量・線までの距離 */
function segInfo(p: Vec, a: Vec, b: Vec) {
  const ux = b.x - a.x, uy = b.y - a.y;
  const L = Math.hypot(ux, uy) || 1;
  const along = ((p.x - a.x) * ux + (p.y - a.y) * uy) / L; // a からの距離（辺に沿って）
  const t = along / L;
  const over = Math.max(0, -along, along - L); // 辺の端から外へはみ出している長さ
  const dist = Math.abs((p.x - a.x) * uy - (p.y - a.y) * ux) / L; // 辺の線までの距離
  return { t: Math.max(0, Math.min(1, t)), over, dist, n: { x: -uy / L, y: ux / L } };
}

/** 辺の端からこれ以上はみ出した角は「向かい側」とみなさない（斜め向こうのコマを動かさない） */
const OVERHANG = 8;

/**
 * 頂点を動かす対象。
 * 自分の角は k=1。連動オンのときは、動く辺の向かい側（境目をはさんだ所）にある他のコマの角も、
 * 辺に沿った位置に応じた割合 k で、境目に直角な向きの動きだけ一緒に動かす。
 * 辺（◆）を動かすときは両端が同じだけ動くので、向かい側の角は k=1。
 */
export function dragTargets(doc: ProjectDoc, panelId: string, idxs: number[], link: boolean): DragTarget[] {
  const p = doc.panels[panelId];
  if (!p) return [];
  const n = p.points.length;
  const out = new Map<string, DragTarget>();
  for (const i of idxs) out.set(`${panelId}:${i}`, { panelId, idx: i, orig: p.points[i], k: 1 });
  if (!link) return [...out.values()];

  // 動く辺：頂点なら両どなりの辺（動く端から見た割合）、辺なら1本（両端とも動く）
  const edges: { a: Vec; b: Vec; moving: 'b' | 'both' }[] = [];
  if (idxs.length === 1) {
    const i = idxs[0];
    edges.push({ a: p.points[(i - 1 + n) % n], b: p.points[i], moving: 'b' });
    edges.push({ a: p.points[(i + 1) % n], b: p.points[i], moving: 'b' });
  } else {
    edges.push({ a: p.points[idxs[0]], b: p.points[idxs[1]], moving: 'both' });
  }

  for (const id of doc.pages[p.pageId].panelIds) {
    if (id === panelId) continue;
    const q = doc.panels[id];
    if (q.locked) continue;
    q.points.forEach((w, j) => {
      const follow: { n: Vec; k: number }[] = [];
      for (const e of edges) {
        const { t, over, dist, n: nv } = segInfo(w, e.a, e.b);
        if (dist > LINK_DISTANCE || over > OVERHANG) continue;
        // 横向きの境目（上下のコマとの境目）をはさんだコマは連動させない（上下のコマは動かさない）
        if (Math.abs(nv.y) > Math.abs(nv.x)) continue;
        const k = e.moving === 'both' ? 1 : t;
        if (k > 0.001) follow.push({ n: nv, k });
      }
      if (follow.length) out.set(`${id}:${j}`, { panelId: id, idx: j, orig: w, k: Math.max(...follow.map((f) => f.k)), follow });
    });
  }
  return [...out.values()];
}

export function setVertices(doc: ProjectDoc, targets: DragTarget[], dx: number, dy: number) {
  for (const t of targets) {
    const p = doc.panels[t.panelId];
    if (!p || p.locked) continue;
    if (!t.follow) {
      p.points[t.idx] = { x: t.orig.x + dx * t.k, y: t.orig.y + dy * t.k };
      continue;
    }
    // 境目に直角な向きの成分だけを足す（直角に交わる2本の辺の向かい側なら、両方の成分＝そのまま動く）
    let mx = 0, my = 0;
    for (const f of t.follow) {
      const proj = (dx * f.n.x + dy * f.n.y) * f.k;
      mx += f.n.x * proj;
      my += f.n.y * proj;
    }
    p.points[t.idx] = { x: t.orig.x + mx, y: t.orig.y + my };
  }
}

// ---------- 余白（コマの間隔） ----------

interface Edge {
  panelId: string;
  i: number; // 辺 = points[i] → points[(i+1)%4]
  a: Vec;
  b: Vec;
}

function edgesOf(p: Panel): Edge[] {
  return p.points.map((a, i) => ({ panelId: p.id, i, a, b: p.points[(i + 1) % p.points.length] }));
}

const sub = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: Vec, b: Vec) => a.x * b.x + a.y * b.y;
const len = (a: Vec) => Math.hypot(a.x, a.y);

/** 向かい合う辺の組（ほぼ平行・近い・重なりがある） */
function facingPairs(doc: ProjectDoc, pageId: string) {
  const panels = doc.pages[pageId].panelIds.map((id) => doc.panels[id]);
  const edges = panels.flatMap(edgesOf);
  const pairs: { e: Edge; f: Edge; n: Vec; d: number }[] = [];
  for (let x = 0; x < edges.length; x++) {
    for (let y = x + 1; y < edges.length; y++) {
      const e = edges[x], f = edges[y];
      if (e.panelId === f.panelId) continue;
      const ue = sub(e.b, e.a), uf = sub(f.b, f.a);
      const le = len(ue), lf = len(uf);
      if (le < 1 || lf < 1) continue;
      const cos = Math.abs(dot(ue, uf) / (le * lf));
      if (cos < 0.985) continue; // 約10度以内で平行
      const t = { x: ue.x / le, y: ue.y / le };
      const n = { x: -t.y, y: t.x };
      const d = dot(sub(f.a, e.a), n); // e から f までの距離（符号付き）
      if (Math.abs(d) > 160 || Math.abs(d) < 0.5) continue;
      // 辺に沿った重なり
      const s1 = [0, le].sort((p, q) => p - q);
      const s2 = [dot(sub(f.a, e.a), t), dot(sub(f.b, e.a), t)].sort((p, q) => p - q);
      const overlap = Math.min(s1[1], s2[1]) - Math.max(s1[0], s2[0]);
      if (overlap < Math.min(le, lf) * 0.3) continue;
      // e のコマの外側を向いているか（向かい合っているか）
      const pe = doc.panels[e.panelId], pf = doc.panels[f.panelId];
      const ce = bbox(pe.points), cf = bbox(pf.points);
      const centerE = { x: ce.x + ce.w / 2, y: ce.y + ce.h / 2 };
      const centerF = { x: cf.x + cf.w / 2, y: cf.y + cf.h / 2 };
      if (Math.sign(dot(sub(centerE, e.a), n)) === Math.sign(d)) continue;
      if (Math.sign(dot(sub(centerF, e.a), n)) !== Math.sign(d)) continue;
      pairs.push({ e, f, n, d });
    }
  }
  return pairs;
}

/** 今のコマの間隔（向かい合う辺の距離の中央値）。測れなければ null */
export function currentGutter(doc: ProjectDoc, pageId: string): number | null {
  const ds = facingPairs(doc, pageId).map((p) => Math.abs(p.d)).sort((a, b) => a - b);
  if (ds.length === 0) return null;
  return ds[Math.floor(ds.length / 2)];
}

/** すべての向かい合う辺の間隔を g にそろえる（両側から半分ずつ動かす） */
export function setGutter(doc: ProjectDoc, pageId: string, g: number) {
  const pairs = facingPairs(doc, pageId);
  // 辺ごとの移動量（1つの辺が複数のコマと向かい合うときは平均する）
  const edgeMoves = new Map<string, Vec[]>();
  const addEdge = (panelId: string, i: number, v: Vec) => {
    const k = `${panelId}:${i}`;
    edgeMoves.set(k, [...(edgeMoves.get(k) ?? []), v]);
  };
  for (const { e, f, n, d } of pairs) {
    const sign = Math.sign(d);
    const delta = (g - Math.abs(d)) / 2; // 正：広げる
    addEdge(e.panelId, e.i, { x: -n.x * sign * delta, y: -n.y * sign * delta });
    addEdge(f.panelId, f.i, { x: n.x * sign * delta, y: n.y * sign * delta });
  }
  const moves = new Map<string, Vec>(); // 角ごとの移動量
  for (const [k, list] of edgeMoves) {
    const [panelId, i] = k.split(':');
    const m = { x: list.reduce((s, v) => s + v.x, 0) / list.length, y: list.reduce((s, v) => s + v.y, 0) / list.length };
    for (const idx of [Number(i), (Number(i) + 1) % 4]) {
      const key = `${panelId}:${idx}`;
      const cur = moves.get(key) ?? { x: 0, y: 0 };
      moves.set(key, { x: cur.x + m.x, y: cur.y + m.y });
    }
  }
  for (const [k, v] of moves) {
    const [panelId, idx] = k.split(':');
    const p = doc.panels[panelId];
    if (!p || p.locked) continue;
    const i = Number(idx);
    p.points[i] = { x: p.points[i].x + v.x, y: p.points[i].y + v.y };
  }
}

// ---------- 断ち切り ----------

export type Side = 'top' | 'right' | 'bottom' | 'left';

/** 選んだ側の辺をページの端まで伸ばす（その側にある2つの角を端へ） */
export function bleed(doc: ProjectDoc, panelId: string, side: Side) {
  const p = doc.panels[panelId];
  if (!p || p.locked) return;
  const page = doc.pages[p.pageId];
  const idx = p.points.map((v, i) => ({ v, i }));
  const key = (v: Vec) => (side === 'top' ? v.y : side === 'bottom' ? -v.y : side === 'left' ? v.x : -v.x);
  const two = idx.sort((a, b) => key(a.v) - key(b.v)).slice(0, 2);
  for (const { i } of two) {
    const v = p.points[i];
    if (side === 'top') p.points[i] = { x: v.x, y: 0 };
    if (side === 'bottom') p.points[i] = { x: v.x, y: page.height };
    if (side === 'left') p.points[i] = { x: 0, y: v.y };
    if (side === 'right') p.points[i] = { x: page.width, y: v.y };
  }
}

// ---------- コマの複製 ----------

/**
 * コマを複製する。中の人物・パーツ・吹き出しも一緒に複製し、独立して編集できる。
 * 同じページなら少しずらして置き、別ページなら同じ位置に置く。
 */
export function duplicatePanel(doc: ProjectDoc, panelId: string, targetPageId: string): string | null {
  const src = doc.panels[panelId];
  const target = doc.pages[targetPageId];
  if (!src || !target) return null;
  const same = src.pageId === targetPageId;
  const off = same ? 30 : 0;
  const mv = (v: Vec): Vec => ({ x: v.x + off, y: v.y + off });
  const nid = newId('pnl');
  const copy: Panel = {
    ...JSON.parse(JSON.stringify(src)),
    id: nid,
    pageId: targetPageId,
    points: src.points.map(mv),
    memberIds: [],
    locked: false,
  };
  doc.panels[nid] = copy;
  target.panelIds.push(nid);
  // 中身を元の重なり順のまま複製（人物・パーツは吹き出しより奥に入れる）
  const srcPage = doc.pages[src.pageId];
  const place = (id: string, isBubble: boolean) => {
    const first = target.layerOrder.findIndex((x) => !!doc.bubbles[x]);
    if (isBubble || first < 0) target.layerOrder.push(id);
    else target.layerOrder.splice(first, 0, id);
  };
  for (const id of srcPage.layerOrder) {
    if (!src.memberIds.includes(id)) continue;
    const f = doc.figures[id], b = doc.bubbles[id], pt = doc.parts[id];
    if (f) {
      const n = newId('fig');
      doc.figures[n] = { ...JSON.parse(JSON.stringify(f)), id: n, pageId: targetPageId, panelId: nid, x: f.x + off, y: f.y + off, locked: false };
      copy.memberIds.push(n);
      place(n, false);
    } else if (b) {
      const n = newId('bub');
      doc.bubbles[n] = { ...JSON.parse(JSON.stringify(b)), id: n, pageId: targetPageId, panelId: nid, x: b.x + off, y: b.y + off, tail: mv(b.tail), locked: false };
      copy.memberIds.push(n);
      place(n, true);
    } else if (pt) {
      const n = newId('prt');
      doc.parts[n] = { ...JSON.parse(JSON.stringify(pt)), id: n, pageId: targetPageId, panelId: nid, x: pt.x + off, y: pt.y + off, locked: false };
      copy.memberIds.push(n);
      place(n, false);
    }
  }
  return nid;
}

import type { Rect, Vec } from './types';

export function bbox(points: Vec[]): Rect {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

export function rectPoints(r: Rect): Vec[] {
  return [
    { x: r.x, y: r.y },
    { x: r.x + r.w, y: r.y },
    { x: r.x + r.w, y: r.y + r.h },
    { x: r.x, y: r.y + r.h },
  ];
}

export function centroid(points: Vec[]): Vec {
  const b = bbox(points);
  return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
}

/** 点が多角形の内側にあるか（レイキャスト法） */
export function pointInPolygon(p: Vec, poly: Vec[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

export function polygonArea(poly: Vec[]): number {
  let s = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    s += (poly[j].x + poly[i].x) * (poly[j].y - poly[i].y);
  }
  return Math.abs(s / 2);
}

/** 元の外接矩形 from から新しい外接矩形 to へ、点を比例配置で写す */
export function mapPoints(points: Vec[], from: Rect, to: Rect): Vec[] {
  return points.map((p) => ({
    x: to.x + (from.w === 0 ? 0 : ((p.x - from.x) / from.w) * to.w),
    y: to.y + (from.h === 0 ? 0 : ((p.y - from.y) / from.h) * to.h),
  }));
}

export function pointsToSvg(points: Vec[]): string {
  return points.map((p) => `${round(p.x)},${round(p.y)}`).join(' ');
}

export function round(n: number, d = 2): number {
  const f = 10 ** d;
  return Math.round(n * f) / f;
}

export function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n));
}

/**
 * 多角形を内側に d だけ縮める（各辺を内側へ平行移動して、となりの辺との交点をとる）。
 * コマの切り取りで、枠線の太さの半分を避けるために使う。
 */
export function insetPolygon(poly: Vec[], d: number): Vec[] {
  const n = poly.length;
  if (n < 3) return poly;
  // 向き（時計回りかどうか）で内側の法線の向きが変わる
  let area = 0;
  for (let i = 0; i < n; i++) {
    const a = poly[i], b = poly[(i + 1) % n];
    area += a.x * b.y - b.x * a.y;
  }
  const s = area > 0 ? 1 : -1; // y下向きの画面座標で、時計回りなら area > 0
  const lines = poly.map((a, i) => {
    const b = poly[(i + 1) % n];
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const nx = (-(b.y - a.y) / len) * s, ny = ((b.x - a.x) / len) * s;
    return { a: { x: a.x + nx * d, y: a.y + ny * d }, b: { x: b.x + nx * d, y: b.y + ny * d } };
  });
  return lines.map((l1, i) => {
    const l0 = lines[(i - 1 + n) % n];
    const x1 = l0.a.x, y1 = l0.a.y, x2 = l0.b.x, y2 = l0.b.y;
    const x3 = l1.a.x, y3 = l1.a.y, x4 = l1.b.x, y4 = l1.b.y;
    const den = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);
    if (Math.abs(den) < 1e-9) return l1.a;
    const t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / den;
    return { x: x1 + t * (x2 - x1), y: y1 + t * (y2 - y1) };
  });
}

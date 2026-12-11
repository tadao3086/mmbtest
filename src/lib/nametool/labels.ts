// ============================================================
// コマの「物理的位置ラベル」を作る（例：右上コマ／中段左コマ／最下段の横長大ゴマ）。
// 保存はせず、レイアウトから毎回計算する（配置を変えれば自動で更新される）。
// 【暫定アルゴリズム】仕様14で詳細は未決定。第3段階で実例を見ながら調整する。
// ============================================================
import { bbox, polygonArea } from './geometry';
import type { Panel } from './types';

interface Item { id: string; x: number; y: number; w: number; h: number; area: number }

function rowNames(n: number): string[] {
  if (n === 1) return [''];
  if (n === 2) return ['上段', '下段'];
  if (n === 3) return ['上段', '中段', '下段'];
  return Array.from({ length: n }, (_, i) =>
    i === 0 ? '最上段' : i === n - 1 ? '最下段' : `上から${i + 1}段目`,
  );
}

function colNames(n: number): string[] {
  if (n === 1) return [''];
  if (n === 2) return ['右', '左'];
  if (n === 3) return ['右', '中央', '左'];
  return Array.from({ length: n }, (_, i) => (i === 0 ? '右端' : i === n - 1 ? '左端' : `右から${i + 1}番目`));
}

function gridLabels(panels: Panel[]): Map<string, string> {
  const result = new Map<string, string>();
  if (panels.length === 0) return result;
  if (panels.length === 1) {
    result.set(panels[0].id, '1コマのみ（ページ全体）');
    return result;
  }
  const items: Item[] = panels.map((p) => {
    const b = bbox(p.points);
    return { id: p.id, ...b, area: polygonArea(p.points) };
  });
  const totalArea = items.reduce((s, i) => s + i.area, 0);
  const pageW = Math.max(...items.map((i) => i.x + i.w)) - Math.min(...items.map((i) => i.x));

  // 段に分ける：縦方向に十分重なるものを同じ段にする（読み順：上→下）
  const sorted = [...items].sort((a, b) => a.y + a.h / 2 - (b.y + b.h / 2));
  const rows: Item[][] = [];
  for (const it of sorted) {
    const row = rows.find((r) =>
      r.some((o) => {
        const overlap = Math.min(o.y + o.h, it.y + it.h) - Math.max(o.y, it.y);
        return overlap > 0.5 * Math.min(o.h, it.h);
      }),
    );
    if (row) row.push(it);
    else rows.push([it]);
  }
  const rn = rowNames(rows.length);
  rows.forEach((row, ri) => {
    // 段の中は右→左（日本式）
    row.sort((a, b) => b.x + b.w / 2 - (a.x + a.w / 2));
    const cn = colNames(row.length);
    row.forEach((it, ci) => {
      const wide = it.w > pageW * 0.6 && it.w > it.h * 1.2;
      const big = it.area > totalArea * 0.3;
      let label: string;
      if (row.length === 1) {
        const shape = `${wide ? '横長' : ''}${big ? '大ゴマ' : 'コマ'}`;
        label = rn[ri] ? `${rn[ri]}の${shape}` : shape;
      } else if (rows.length === 1) {
        label = `${cn[ci]}コマ`;
      } else if (ri === 0 && rows.length <= 3 && row.length <= 3) {
        label = `${cn[ci]}上コマ`;
      } else if (ri === rows.length - 1 && rows.length <= 3 && row.length <= 3) {
        label = `${cn[ci]}下コマ`;
      } else {
        label = `${rn[ri]}${cn[ci]}コマ`;
      }
      if (row.length > 1 && big) label = label.replace(/コマ$/, 'の大ゴマ');
      result.set(it.id, label);
    });
  });

  // 同じ名前が重なったときは上下で補足（暫定）
  const byLabel = new Map<string, Item[]>();
  for (const it of items) {
    const l = result.get(it.id)!;
    byLabel.set(l, [...(byLabel.get(l) ?? []), it]);
  }
  for (const [l, list] of byLabel) {
    if (list.length < 2) continue;
    list.sort((a, b) => a.y - b.y).forEach((it, i) => result.set(it.id, `${l}（上から${i + 1}つ目）`));
  }
  return result;
}

// ------------------------------------------------------------
// 入れ子のコマ割り（例：中段の右の列がさらに上下に分かれる）に対応する。
// ページを「段」に切り、段を「列」に切り、列をさらに切る…を繰り返す（漫画の読み順の考え方）。
// ------------------------------------------------------------
type Box = { id: string; x: number; y: number; w: number; h: number };
type Node = { kind: 'leaf'; item: Box } | { kind: 'rows' | 'cols' | 'flat'; children: Node[] };

/** 縦（y）または横（x）に、どの枠もまたがない切れ目で分ける。斜めの枠は少し重なっても同じ扱い */
function split(items: Box[], axis: 'x' | 'y'): Box[][] {
  const iv = items
    .map((it) => {
      const a = axis === 'x' ? it.x : it.y;
      const len = axis === 'x' ? it.w : it.h;
      const tol = Math.min(40, len * 0.2);
      return { it, s: a + tol, e: a + len - tol };
    })
    .sort((p, q) => p.s - q.s);
  const groups: Box[][] = [];
  let end = -Infinity;
  for (const v of iv) {
    if (groups.length && v.s < end) {
      groups[groups.length - 1].push(v.it);
      end = Math.max(end, v.e);
    } else {
      groups.push([v.it]);
      end = v.e;
    }
  }
  return groups;
}

function buildTree(items: Box[]): Node {
  if (items.length === 1) return { kind: 'leaf', item: items[0] };
  const rows = split(items, 'y');
  if (rows.length > 1) return { kind: 'rows', children: rows.map(buildTree) };
  const cols = split(items, 'x');
  if (cols.length > 1) return { kind: 'cols', children: cols.reverse().map(buildTree) }; // 右→左
  // きれいに切れない（大きく斜め・重なり）：これまでどおり段の中を右→左
  return { kind: 'flat', children: flatOrder(items).map((it) => ({ kind: 'leaf', item: it }) as Node) };
}

function flatOrder<T extends Box>(items: T[]): T[] {
  const sorted = [...items].sort((a, b) => a.y + a.h / 2 - (b.y + b.h / 2));
  const rows: T[][] = [];
  for (const it of sorted) {
    const row = rows.find((r) =>
      r.some((o) => Math.min(o.y + o.h, it.y + it.h) - Math.max(o.y, it.y) > 0.5 * Math.min(o.h, it.h)),
    );
    if (row) row.push(it);
    else rows.push([it]);
  }
  return rows.flatMap((r) => r.sort((a, b) => b.x + b.w / 2 - (a.x + a.w / 2)));
}

function leaves(n: Node): Box[] {
  return n.kind === 'leaf' ? [n.item] : n.children.flatMap(leaves);
}

const isNested = (n: Node) => n.kind !== 'leaf' && n.children.some((c) => c.kind !== 'leaf');

function vertNames(n: number): string[] {
  if (n === 2) return ['上', '下'];
  if (n === 3) return ['上', '中', '下'];
  return Array.from({ length: n }, (_, i) => `上から${i + 1}番目の`);
}

/** 入れ子の中の名前：「中段右」＋「上」＋「コマ」、「中段右下の」＋「右」＋「コマ」 */
function nestedNames(n: Node, prefix: string, out: Map<string, string>) {
  if (n.kind === 'leaf') {
    out.set(n.item.id, `${prefix}コマ`);
    return;
  }
  const names = n.kind === 'rows' ? vertNames(n.children.length) : n.kind === 'cols' ? colNames(n.children.length) : n.children.map((_, i) => `右から${i + 1}番目の`);
  n.children.forEach((c, i) => {
    if (c.kind === 'leaf') out.set(c.item.id, `${prefix}${names[i]}コマ`.replace('のコマ', 'コマ'));
    else nestedNames(c, `${prefix}${names[i]}の`, out);
  });
}

export function panelLabels(panels: Panel[]): Map<string, string> {
  const result = gridLabels(panels);
  if (panels.length < 3) return result;
  const tree = buildTree(panels.map((p) => ({ id: p.id, ...bbox(p.points) })));
  if (tree.kind !== 'rows') return result;
  const rn = rowNames(tree.children.length);
  const totalArea = panels.reduce((s, p) => s + polygonArea(p.points), 0);
  const area = new Map(panels.map((p) => [p.id, polygonArea(p.points)]));
  tree.children.forEach((row, ri) => {
    // ふつうの段（コマが横に並ぶだけ）は、これまでの名前のまま
    if (row.kind !== 'cols' || !isNested(row)) return;
    const cn = colNames(row.children.length);
    row.children.forEach((col, ci) => {
      if (col.kind === 'leaf') {
        const big = (area.get(col.item.id) ?? 0) > totalArea * 0.3;
        result.set(col.item.id, `${rn[ri]}${cn[ci]}${big ? 'の大ゴマ' : 'コマ'}`);
      } else nestedNames(col, `${rn[ri]}${cn[ci]}`, result);
    });
  });
  // 同じ名前が重なったら上下で補足
  const byLabel = new Map<string, string[]>();
  for (const p of panels) byLabel.set(result.get(p.id)!, [...(byLabel.get(result.get(p.id)!) ?? []), p.id]);
  for (const [l, ids] of byLabel) {
    if (ids.length < 2) continue;
    ids
      .map((id) => panels.find((p) => p.id === id)!)
      .sort((a, b) => bbox(a.points).y - bbox(b.points).y)
      .forEach((p, i) => result.set(p.id, `${l}（上から${i + 1}つ目）`));
  }
  return result;
}

/** 日本式の読み順：上の段から。段の中は右→左。列がさらに分かれていれば、その列を読み切ってから次の列へ */
export function readingOrder(panels: Panel[]): string[] {
  if (panels.length === 0) return [];
  return leaves(buildTree(panels.map((p) => ({ id: p.id, ...bbox(p.points) })))).map((i) => i.id);
}

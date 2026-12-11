import { GUTTER_X, GUTTER_Y, PAGE_MARGIN_X, PAGE_MARGIN_Y } from './constants';
import type { Rect } from './types';

/**
 * コマ割りテンプレート。
 * rows: 上から順の段。各段は高さの比率 h と、横に並ぶコマの幅比率 cols（左→右で記述）。
 * 適用後はユーザーが自由に手動編集する（仕様4-2）。
 */
export interface PanelTemplate {
  id: string;
  name: string;
  count: number;
  rows: { h: number; cols: number[] }[];
}

export const TEMPLATES: PanelTemplate[] = [
  { id: 't1', name: '1コマ', count: 1, rows: [{ h: 1, cols: [1] }] },
  { id: 't2-v', name: '2段', count: 2, rows: [{ h: 1, cols: [1] }, { h: 1, cols: [1] }] },
  { id: 't2-h', name: '左右2コマ', count: 2, rows: [{ h: 1, cols: [1, 1] }] },
  { id: 't3-v', name: '3段', count: 3, rows: [{ h: 1, cols: [1] }, { h: 1, cols: [1] }, { h: 1, cols: [1] }] },
  { id: 't3-top', name: '上大＋下2', count: 3, rows: [{ h: 1.2, cols: [1] }, { h: 1, cols: [1, 1] }] },
  { id: 't3-bottom', name: '上2＋下大', count: 3, rows: [{ h: 1, cols: [1, 1] }, { h: 1.2, cols: [1] }] },
  { id: 't4-v', name: '4コマ', count: 4, rows: [{ h: 1, cols: [1] }, { h: 1, cols: [1] }, { h: 1, cols: [1] }, { h: 1, cols: [1] }] },
  { id: 't4-grid', name: '2×2', count: 4, rows: [{ h: 1, cols: [1, 1] }, { h: 1, cols: [1, 1] }] },
  { id: 't4-mix', name: '上1＋中2＋下1', count: 4, rows: [{ h: 1, cols: [1] }, { h: 1, cols: [1, 1] }, { h: 1, cols: [1] }] },
  { id: 't5-a', name: '2＋1＋2', count: 5, rows: [{ h: 1, cols: [1, 1.2] }, { h: 0.9, cols: [1] }, { h: 1, cols: [1.2, 1] }] },
  { id: 't5-b', name: '1＋2＋2', count: 5, rows: [{ h: 1, cols: [1] }, { h: 1, cols: [1, 1] }, { h: 1, cols: [1, 1] }] },
  { id: 't6-a', name: '3段×2', count: 6, rows: [{ h: 1, cols: [1, 1] }, { h: 1, cols: [1, 1] }, { h: 1, cols: [1, 1] }] },
  { id: 't6-b', name: '3＋1＋2', count: 6, rows: [{ h: 1, cols: [1, 1, 1] }, { h: 1.1, cols: [1] }, { h: 1, cols: [1, 1] }] },
];

export function templateById(id: string) {
  return TEMPLATES.find((t) => t.id === id) ?? TEMPLATES[0];
}

/** テンプレートをページ寸法に当てはめ、各コマの矩形を返す */
export function layoutTemplate(t: PanelTemplate, pageW: number, pageH: number): Rect[] {
  const innerX = PAGE_MARGIN_X;
  const innerY = PAGE_MARGIN_Y;
  const innerW = pageW - PAGE_MARGIN_X * 2;
  const innerH = pageH - PAGE_MARGIN_Y * 2;
  const totalH = t.rows.reduce((s, r) => s + r.h, 0);
  const usableH = innerH - GUTTER_Y * (t.rows.length - 1);
  const rects: Rect[] = [];
  let y = innerY;
  for (const row of t.rows) {
    const rowH = (usableH * row.h) / totalH;
    const totalW = row.cols.reduce((s, c) => s + c, 0);
    const usableW = innerW - GUTTER_X * (row.cols.length - 1);
    let x = innerX;
    for (const c of row.cols) {
      const w = (usableW * c) / totalW;
      rects.push({ x, y, w, h: rowH });
      x += w + GUTTER_X;
    }
    y += rowH + GUTTER_Y;
  }
  return rects;
}

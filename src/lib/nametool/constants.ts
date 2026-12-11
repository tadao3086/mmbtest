// アプリのバージョン（画面に表示して「古い版のまま」かを確認できるようにする）
export const APP_VERSION = '1.1.2';

/** 保存形式のバージョン。形式を変えたら上げて migrate.ts に変換処理を足す */
export const SCHEMA_VERSION = 2;

/** ページ幅の内部単位。高さは比率から計算 */
export const PAGE_WIDTH = 1000;

/**
 * ページ縦横比の選択肢。
 * 【暫定】仕様書で「具体的な選択値は未決定」のため、試作用の値。
 * ratio = 高さ / 幅
 */
export const ASPECTS: { id: string; label: string; sub: string; ratio: number }[] = [
  { id: '9:16', label: '9:16', sub: 'スマホ縦長', ratio: 16 / 9 },
  { id: 'manuscript', label: '原稿風', sub: '約1:1.41（B5・A4相当・暫定）', ratio: Math.SQRT2 },
  { id: '1:1', label: '1:1', sub: '正方形', ratio: 1 },
];

export function aspectById(id: string) {
  return ASPECTS.find((a) => a.id === id) ?? ASPECTS[1];
}

/** テンプレートの余白（ページ単位）。第2段階で自由調整に対応 */
export const PAGE_MARGIN_X = 60;
export const PAGE_MARGIN_Y = 70;
export const GUTTER_X = 20; // 左右に並ぶコマの間
export const GUTTER_Y = 30; // 上下に並ぶコマの間

export const MIN_PANEL_SIZE = 60;

// ============================================================
// 画像ネームの編集データ（正本）の型定義
// 画面表示・PNG出力・補助情報シートはすべてこのデータから作る。
// 座標はすべて「ページ座標」（ページ幅=1000の内部単位）。
// ============================================================

export type Vec = { x: number; y: number };

export type Rect = { x: number; y: number; w: number; h: number };

/** ページ縦横比のID（具体的な選択値は暫定。constants.ts 参照） */
export type AspectId = string;

export interface Character {
  id: string;
  /** 表示ID（A / B など） */
  label: string;
  name: string;
  /** 見た目の目印（例：うさ耳、黒と白の髪）。参照画像が効かなかったときの保険として補助情報シートに書く */
  look?: string;
}

export interface Page {
  id: string;
  aspectId: AspectId;
  /** 内部座標系でのページ寸法。幅は常に PAGE_WIDTH、高さは比率から計算 */
  width: number;
  height: number;
  /** コマの描画順（先が奥） */
  panelIds: string[];
  /** 人物・吹き出し・部位素材の重なり順（先が奥）。第2段階で本格利用 */
  layerOrder: string[];
}

export interface Panel {
  id: string;
  pageId: string;
  /** 4頂点（左上→右上→右下→左下の時計回り）。四角・台形・斜めを表す */
  points: Vec[];
  /** 所属する人物・吹き出し・部位素材のID */
  memberIds: string[];
  /** このコマに所属する要素の枠外はみ出しを許可するか（コマ単位の設定。第2段階で描画に反映） */
  allowOverflow: boolean;
  /** 個別ロック（第2段階でUI追加） */
  locked: boolean;
  /** 対応するテキストネーム（任意・第3段階でUI追加） */
  textName: string;
  /** カメラ指定（俯瞰・あおりなど）。絵は変えず、補助情報シートに書き出す */
  camera?: string;
}

/**
 * 簡易ポーズの関節角度（度）。必要最小限のみ。
 * 角度はすべて画面上の向き（真下=0、前（右）=90、真上=180、後ろ（左）=-90）。
 * 肘・膝は上の部位からの相対角度。L=奥側（正面向きでは画面右側）、R=手前側。
 */
export interface PoseJoints {
  torso: number;
  neck: number;
  shoulderL: number;
  elbowL: number;
  shoulderR: number;
  elbowR: number;
  hipL: number;
  kneeL: number;
  hipR: number;
  kneeR: number;
  /** 頭だけ向きを変える段数（-2〜2。振り向きなど） */
  headTurn: number;
  /** 胴の長さの倍率（正面向きのお辞儀など、奥行きの表現用） */
  torsoLen: number;
  /** 太ももの長さの倍率（正面向きで座るなど、手前に向いた脚の表現用） */
  thighLen: number;
}

/** 体の向き（斜め・横・斜め後ろは右向きが基準。左向きは flipX） */
export type FigureView = 'front' | 'front3q' | 'side' | 'back3q' | 'back';

/** 人物の写す範囲 */
export type Framing = 'full' | 'upper' | 'bust' | 'lower' | 'custom';

/** パーツの種類 */
export type PartKind =
  | 'face-front' | 'face-front3q' | 'face-side' | 'face-back3q' | 'face-back'
  | 'eyes' | 'mouth'
  | 'hand-open' | 'hand-fist' | 'hand-point' | 'hand-grab'
  | 'foot-side' | 'foot-front';

/** 吹き出しの形 */
export type BubbleShape = 'ellipse' | 'round' | 'jagged' | 'rect' | 'cloud' | 'dotted' | 'wavy' | 'flash' | 'uni';

/** しっぽの種類 */
export type TailType = 'normal' | 'bubbles' | 'none';

export interface Figure {
  id: string;
  pageId: string;
  characterId: string | null;
  panelId: string | null;
  x: number;
  y: number;
  scale: number;
  rotation: number;
  flipX: boolean;
  view: FigureView;
  framing: Framing;
  /** 手で調整した切れ目（framing='custom' のとき）。上・下とも胴の軸に対してまっすぐ */
  crop?: { top: number | null; bottom: number | null };
  /** custom=true：関節を手で調整した（向きを変えても角度を保つ） */
  pose: { preset: string; joints: PoseJoints; custom?: boolean };
  locked: boolean;
  /** 所属コマを手動で決めた（動かしても自動で変えない） */
  panelFixed?: boolean;
}

export interface Bubble {
  id: string;
  pageId: string;
  panelId: string | null;
  shape: BubbleShape;
  x: number;
  y: number;
  w: number;
  h: number;
  /** しっぽの先（ページ座標） */
  tail: Vec;
  tailType: TailType;
  /** 左右反転（形の鏡写し） */
  flipX: boolean;
  speakerId: string | null;
  /** 話者なし（ナレーション）。true のとき speakerId は null */
  narration?: boolean;
  /** 使わない（1.16 までの名残）。古いデータとの互換のためだけに残す。表示・出力しない（セリフは dialogue） */
  text: string;
  /** この吹き出しのセリフ（MANGA BLOCKING 1.17.0〜）。画像ネームのPNGには描かない */
  dialogue?: string;
  locked: boolean;
  /** 所属コマを手動で決めた（動かしても自動で変えない） */
  panelFixed?: boolean;
}

export interface PartCloseup {
  id: string;
  pageId: string;
  panelId: string | null;
  characterId: string | null;
  kind: PartKind;
  x: number;
  y: number;
  scale: number;
  rotation: number;
  flipX: boolean;
  locked: boolean;
  /** 所属コマを手動で決めた（動かしても自動で変えない） */
  panelFixed?: boolean;
}

export interface ProjectDoc {
  schemaVersion: number;
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  characters: Character[];
  pageOrder: string[];
  pages: Record<string, Page>;
  panels: Record<string, Panel>;
  figures: Record<string, Figure>;
  bubbles: Record<string, Bubble>;
  parts: Record<string, PartCloseup>;
}

export interface ProjectSummary {
  id: string;
  name: string;
  updatedAt: number;
  pageCount: number;
}

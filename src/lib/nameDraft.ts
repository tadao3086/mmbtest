// ============================================================
// 画像ネームの「設計メモ」（Claude などが書くかんたんな JSON）を、
// MANGA BLOCKINGで「読み込み」できる作品ファイルに変換する。
// 変換にはMANGA BLOCKING自身の編集部品（./nametool、写し）を使うので、
// できたファイルはアプリで作ったものと同じ形になり、タップで自由に直せる。
// 1つの設計メモ＝1話（MANGA BLOCKINGの1作品）。座標はすべてコマの中の割合（0〜1）。
// ============================================================
import {
  addBubble, addCharacter, addFigure, addPage, addPart, composeFigure, moveElement, setBubbleShape, setCamera,
  setPanelPoints, setPose, setSpeaker, setView, updateBubble, updateCharacter, updateFigure, updatePart, CAMERAS,
} from './nametool/ops';
import { APP_VERSION as NAMETOOL_VERSION, ASPECTS, GUTTER_X, GUTTER_Y, PAGE_MARGIN_X, PAGE_MARGIN_Y, SCHEMA_VERSION } from './nametool/constants';
import { figureVisibleCenter } from './nametool/figureModel';
import { migrateProject } from './nametool/migrate';
import { pageNotes } from './nametool/notes';
import { PART_KINDS } from './nametool/partModel';
import { POSES } from './nametool/poses';
import { newId } from './nametool/ids';
import type { BubbleShape, FigureView, PartKind, ProjectDoc, Vec } from './nametool/types';

export const DRAFT_FORMAT = 'mmb-name-draft';

export interface DraftFigure {
  who: string | null; // キャラID（A・B…）。モブは null
  x: number;
  y: number;
  pose: string; // ポーズのID（POSES）
  view?: FigureView; // 体の向き（既定 front）
  facing?: 'left' | 'right'; // 斜め・横・斜め後ろのとき、画面のどちらを向くか（既定 right）
  shot?: 'full' | 'upper' | 'face' | 'extreme'; // 写す範囲（既定 full）
  size?: number; // 大きさの倍率（既定 1。全身のときだけ使う。0.3〜2）
}
export interface DraftPart {
  who?: string | null;
  kind: PartKind;
  x: number;
  y: number;
  size?: number;
}
export interface DraftBubble {
  who: string; // 話者のキャラID、またはナレーションは 'narration'
  shape?: BubbleShape;
  x: number;
  y: number;
  size?: 's' | 'm' | 'l';
  tailTo?: string | { x: number; y: number }; // しっぽの先：同じコマのキャラID、またはコマの中の位置
  line?: string; // セリフ（0.43.0〜。テキストネームのとおり。MANGA BLOCKINGの吹き出しに入る。画像ネームには描かれない。改行は \n）
}
export interface DraftPanel {
  width?: number; // 同じ段の中での幅の比（既定 1）
  camera?: string | null; // 俯瞰など（CAMERAS のID）。絵は変わらず補助情報シートに書かれる
  note?: string; // コマのメモ（何を描くか。アプリのコマのメモ欄に入る）
  figures?: DraftFigure[];
  parts?: DraftPart[];
  bubbles?: DraftBubble[];
}
export interface DraftPage {
  page: number;
  rows: { height?: number; panels: DraftPanel[] }[]; // 段は上から、コマは読む順（右から左）
}
export interface NameDraft {
  format: typeof DRAFT_FORMAT;
  version: 1;
  aspect?: string; // 9:16（既定）／manuscript／1:1
  characters: { id: string; name: string; look?: string }[];
  pages: DraftPage[];
}

export interface ConvertResult {
  file: string; // MANGA BLOCKINGの読み込み用ファイル（JSON 文字列）
  doc: ProjectDoc;
  notes: string[]; // ページごとの補助情報シート（確認用）
  warnings: string[];
}

export class DraftError extends Error {
  constructor(public problems: string[]) {
    super(`設計メモに直すところがあります：\n${problems.map((p) => `・${p}`).join('\n')}`);
  }
}

const VIEWS: FigureView[] = ['front', 'front3q', 'side', 'back3q', 'back'];
const SHAPES: BubbleShape[] = ['ellipse', 'round', 'jagged', 'rect', 'cloud', 'dotted', 'wavy', 'flash', 'uni'];
const SIZES = { s: { w: 110, h: 145 }, m: { w: 150, h: 195 }, l: { w: 200, h: 250 } } as const;
const clamp01 = (n: unknown) => Math.max(0, Math.min(1, typeof n === 'number' && isFinite(n) ? n : 0.5));

/** 設計メモの中身を確かめる（足りない・知らない値は日本語で全部まとめて返す） */
export function checkDraft(raw: unknown): { draft: NameDraft; problems: string[] } {
  const problems: string[] = [];
  const d = (typeof raw === 'string' ? safeParse(raw, problems) : raw) as NameDraft;
  if (!d || typeof d !== 'object') return { draft: d, problems: problems.length ? problems : ['設計メモが空です。'] };
  if (d.format !== DRAFT_FORMAT) problems.push(`format は "${DRAFT_FORMAT}" にしてください。`);
  if (d.aspect && !ASPECTS.some((a) => a.id === d.aspect)) problems.push(`aspect「${d.aspect}」は使えません（${ASPECTS.map((a) => a.id).join('／')}）。`);
  const chars = new Set<string>();
  if (!Array.isArray(d.characters)) problems.push('characters（登場キャラの一覧）がありません。');
  else
    for (const c of d.characters) {
      if (!c?.id || !c?.name) problems.push('characters の各キャラには id と name が必要です。');
      else if (chars.has(c.id)) problems.push(`キャラID「${c.id}」が重なっています。`);
      else chars.add(c.id);
    }
  if (!Array.isArray(d.pages) || d.pages.length === 0) problems.push('pages（ページ）がありません。');
  else {
    const seen = new Set<number>();
    for (const pg of d.pages) {
      const where = `${pg?.page ?? '?'}ページ目`;
      if (!Number.isInteger(pg?.page) || pg.page < 1) problems.push(`${where}：page は1以上の整数にしてください。`);
      else if (seen.has(pg.page)) problems.push(`${where}が2回あります。`);
      else seen.add(pg.page);
      if (!Array.isArray(pg?.rows) || pg.rows.length === 0) {
        problems.push(`${where}：rows（段）がありません。`);
        continue;
      }
      let n = 0;
      for (const row of pg.rows) {
        if (!Array.isArray(row?.panels) || row.panels.length === 0) {
          problems.push(`${where}：コマのない段があります。`);
          continue;
        }
        for (const p of row.panels) {
          n++;
          const at = `${where} ${n}コマ目`;
          if (p.camera && !CAMERAS.some((c) => c.id === p.camera)) problems.push(`${at}：camera「${p.camera}」は使えません（${CAMERAS.map((c) => c.id).join('／')}）。`);
          for (const f of p.figures ?? []) {
            if (!POSES.some((x) => x.id === f.pose)) problems.push(`${at}：ポーズ「${f.pose}」はありません。`);
            if (f.view && !VIEWS.includes(f.view)) problems.push(`${at}：view「${f.view}」は使えません（${VIEWS.join('／')}）。`);
            if (f.who !== null && f.who !== undefined && !chars.has(f.who)) problems.push(`${at}：人物のキャラID「${f.who}」が characters にありません。`);
          }
          for (const pt of p.parts ?? []) {
            if (!PART_KINDS.some((k) => k.id === pt.kind)) problems.push(`${at}：パーツ「${pt.kind}」はありません。`);
            if (pt.who && !chars.has(pt.who)) problems.push(`${at}：パーツのキャラID「${pt.who}」が characters にありません。`);
          }
          for (const b of p.bubbles ?? []) {
            if (b.who !== 'narration' && !chars.has(b.who)) problems.push(`${at}：吹き出しの話者「${b.who}」が characters にありません（ナレーションは "narration"）。`);
            if (b.shape && !SHAPES.includes(b.shape)) problems.push(`${at}：吹き出しの形「${b.shape}」は使えません。`);
            if (typeof b.tailTo === 'string' && !chars.has(b.tailTo)) problems.push(`${at}：tailTo「${b.tailTo}」が characters にありません。`);
            if (b.line !== undefined && typeof b.line !== 'string') problems.push(`${at}：吹き出しの line（セリフ）は文字で書いてください。`);
          }
        }
      }
    }
  }
  return { draft: d, problems };
}

function safeParse(s: string, problems: string[]): unknown {
  // ```json … ``` で囲まれていても読めるようにする
  const body = s.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  try {
    return JSON.parse(body);
  } catch {
    problems.push('設計メモが JSON の形になっていません。');
    return null;
  }
}

/** 設計メモ → MANGA BLOCKINGの作品ファイル。name は作品一覧に出る名前（例：テスト 第1話） */
export function draftToNameToolFile(raw: unknown, name: string): ConvertResult {
  const { draft, problems } = checkDraft(raw);
  if (problems.length) throw new DraftError(problems);
  const warnings: string[] = [];
  const now = Date.now();
  const doc: ProjectDoc = {
    schemaVersion: SCHEMA_VERSION,
    id: newId('prj'),
    name,
    createdAt: now,
    updatedAt: now,
    characters: [],
    pageOrder: [],
    pages: {},
    panels: {},
    figures: {},
    bubbles: {},
    parts: {},
  };
  const charId = new Map<string, string>();
  for (const c of draft.characters) {
    const id = addCharacter(doc, c.name);
    updateCharacter(doc, id, { label: c.id, ...(c.look ? { look: c.look } : {}) });
    charId.set(c.id, id);
  }
  const aspect = draft.aspect ?? '9:16';
  const pages = [...draft.pages].sort((a, b) => a.page - b.page);
  pages.forEach((pg, i) => {
    if (pg.page !== i + 1) warnings.push(`${i + 1}ページ目の設計がないので、${pg.page}ページ目を${i + 1}ページ目として並べました。`);
    const pageId = addPage(doc, aspect, 't1');
    const page = doc.pages[pageId];
    for (const id of [...page.panelIds]) delete doc.panels[id];
    page.panelIds = [];
    const W = page.width, H = page.height;
    const innerW = W - PAGE_MARGIN_X * 2;
    const rowH = pg.rows.map((r) => (r.height && r.height > 0 ? r.height : 1));
    const usable = H - PAGE_MARGIN_Y * 2 - GUTTER_Y * (pg.rows.length - 1);
    const sumH = rowH.reduce((a, b) => a + b, 0);
    let y = PAGE_MARGIN_Y;
    pg.rows.forEach((row, ri) => {
      const h = Math.round((usable * rowH[ri]) / sumH);
      const ws = row.panels.map((p) => (p.width && p.width > 0 ? p.width : 1));
      const usableW = innerW - GUTTER_X * (row.panels.length - 1);
      const sumW = ws.reduce((a, b) => a + b, 0);
      // 読む順（右から左）に並んでいるので、右端から置いていく
      let right = W - PAGE_MARGIN_X;
      row.panels.forEach((p, ci) => {
        const w = Math.round((usableW * ws[ci]) / sumW);
        const x = Math.max(PAGE_MARGIN_X, right - w);
        const box = { x, y, w: right - x, h };
        const panelId = addPanelAt(doc, pageId, box);
        if (p.camera) setCamera(doc, panelId, p.camera);
        if (p.note?.trim()) doc.panels[panelId].textName = p.note.trim();
        placeMembers(doc, pageId, panelId, box, p, charId);
        right = x - GUTTER_X;
      });
      y += h + GUTTER_Y;
    });
  });
  const payload = { app: 'manga-name-tool', appVersion: NAMETOOL_VERSION, exportedAt: new Date().toISOString(), from: 'manga-master-base', project: doc };
  const file = JSON.stringify(payload, null, 2);
  migrateProject(JSON.parse(file)); // MANGA BLOCKINGの読み込みと同じ確認を通す（壊れていればここで止まる）
  return { file, doc, notes: doc.pageOrder.map((id) => pageNotes(doc, id)), warnings };
}

function addPanelAt(doc: ProjectDoc, pageId: string, b: { x: number; y: number; w: number; h: number }): string {
  const id = newId('pnl');
  doc.panels[id] = {
    id,
    pageId,
    points: [
      { x: b.x, y: b.y },
      { x: b.x + b.w, y: b.y },
      { x: b.x + b.w, y: b.y + b.h },
      { x: b.x, y: b.y + b.h },
    ],
    memberIds: [],
    allowOverflow: false,
    locked: false,
    textName: '',
  };
  doc.pages[pageId].panelIds.push(id);
  setPanelPoints(doc, id, doc.panels[id].points);
  return id;
}

function placeMembers(doc: ProjectDoc, pageId: string, _panelId: string, box: { x: number; y: number; w: number; h: number }, p: DraftPanel, charId: Map<string, string>) {
  const at = (fx: number, fy: number): Vec => ({ x: box.x + box.w * clamp01(fx), y: box.y + box.h * clamp01(fy) });
  const figByWho = new Map<string, string>();
  for (const f of p.figures ?? []) {
    const id = addFigure(doc, pageId, at(f.x, f.y), f.who ? charId.get(f.who)! : null);
    setView(doc, id, f.view ?? 'front');
    setPose(doc, id, f.pose);
    const fig = doc.figures[id];
    if (f.facing === 'left' && fig.view !== 'front' && fig.view !== 'back') updateFigure(doc, id, { flipX: true });
    if (f.shot && f.shot !== 'full') {
      composeFigure(doc, id, f.shot);
      const target = at(f.x, f.y);
      moveElement(doc, id, target.x - doc.figures[id].x, 0);
    } else if (f.size && f.size > 0) {
      updateFigure(doc, id, { scale: fig.scale * Math.max(0.3, Math.min(2, f.size)) });
    }
    if (f.who && !figByWho.has(f.who)) figByWho.set(f.who, id);
  }
  for (const pt of p.parts ?? []) {
    const id = addPart(doc, pageId, at(pt.x, pt.y), pt.kind, pt.who ? charId.get(pt.who)! : null);
    if (pt.size && pt.size > 0) updatePart(doc, id, { scale: doc.parts[id].scale * Math.max(0.3, Math.min(2, pt.size)) });
  }
  for (const b of p.bubbles ?? []) {
    const id = addBubble(doc, pageId, at(b.x, b.y));
    const shape = b.shape ?? (b.who === 'narration' ? 'rect' : 'ellipse');
    setBubbleShape(doc, id, shape, shape === 'cloud' ? 'bubbles' : shape === 'rect' ? 'none' : 'normal');
    setSpeaker(doc, id, b.who === 'narration' ? 'narration' : charId.get(b.who)!);
    // セリフ（あれば）。MANGA BLOCKING 1.17.0〜の吹き出しのセリフ欄に入る
    const line = typeof b.line === 'string' ? b.line.replace(/\r\n?/g, '\n').trim() : '';
    if (line) doc.bubbles[id].dialogue = line;
    const base = SIZES[b.size ?? 'm'];
    const sz = shape === 'rect' ? { w: base.w * 1.6, h: base.h * 0.6 } : base;
    const w = Math.min(sz.w, box.w * 0.9), h = Math.min(sz.h, box.h * 0.85);
    const c = at(b.x, b.y);
    const bx = Math.max(box.x + 4, Math.min(box.x + box.w - w - 4, c.x - w / 2));
    const by = Math.max(box.y + 4, Math.min(box.y + box.h - h - 4, c.y - h / 2));
    updateBubble(doc, id, { x: bx, y: by, w, h });
    // しっぽの先：指定 → 同じコマの話者の顔のあたり → そのまま
    let tail: Vec | null = null;
    if (typeof b.tailTo === 'object' && b.tailTo) tail = at(b.tailTo.x, b.tailTo.y);
    else {
      const who = typeof b.tailTo === 'string' ? b.tailTo : b.who;
      const fid = figByWho.get(who);
      if (fid) {
        const center = figureVisibleCenter(doc.figures[fid]);
        tail = shortTail({ x: bx, y: by, w, h }, { x: center.x, y: Math.max(box.y + 8, center.y - box.h * 0.15) });
      }
    }
    if (tail) updateBubble(doc, id, { tail });
  }
}

/**
 * 自動で話す人へ向けるしっぽを短くする（2026-12 本人の依頼）。
 * 向きは話す人の顔のまま、吹き出しの縁から「吹き出しの大きさの約半分」で止める。もともと短いときはそのまま。
 */
export function shortTail(b: { x: number; y: number; w: number; h: number }, target: Vec): Vec {
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2, rx = b.w / 2, ry = b.h / 2;
  const a = Math.atan2((target.y - cy) / ry, (target.x - cx) / rx);
  const ex = cx + rx * Math.cos(a), ey = cy + ry * Math.sin(a);
  const dx = target.x - ex, dy = target.y - ey;
  const dist = Math.hypot(dx, dy), cap = Math.max(b.w, b.h) * 0.55;
  if (dist <= cap) return target;
  return { x: ex + (dx * cap) / dist, y: ey + (dy * cap) / dist };
}

/** 設計メモの書き方（Claude への説明に使う。使えるポーズ・向き・パーツ・吹き出し・カメラの一覧つき） */
export function draftGuide(): string {
  return [
    '## 画像ネームの設計メモの書き方（MANGA BLOCKINGで読み込めるファイルに変換されます）',
    '- 1つの設計メモ＝1話。JSON で、全ページ分を1つにまとめる。',
    `- 形：{"format":"${DRAFT_FORMAT}","version":1,"aspect":"9:16","characters":[{"id":"A","name":"ハル","look":"見た目の目印"}],"pages":[{"page":1,"rows":[{"height":1.2,"panels":[{…コマ…}]}]}]}`,
    '- rows は上の段から順に。height は段の高さの比。panels は読む順（右から左）に並べ、width は幅の比。',
    '- コマ：{"note":"何を描くコマか","camera":"high など（任意）","figures":[…],"parts":[…],"bubbles":[…]}',
    '- 座標 x・y はコマの中の割合（左上0・右下1）。人物の x・y は体の中心あたり。',
    '- 人物：{"who":"A"（モブは null）,"x":0.5,"y":0.6,"pose":"stand","view":"side","facing":"left","shot":"full","size":1}',
    '  - shot：full（全身）／upper（上半身）／face（顔のアップ）／extreme（超アップ）。size は全身のときの大きさの倍率（0.3〜2）。',
    '  - facing：斜め・横・斜め後ろのとき、画面の left／right のどちらを向くか。',
    '- パーツ（体の一部のアップ）：{"who":"A","kind":"hand-grab","x":0.5,"y":0.6}',
    '- 吹き出し：{"who":"A"（ナレーションは "narration"）,"shape":"ellipse","x":0.8,"y":0.25,"size":"m","tailTo":"A","line":"セリフ"}',
    '  - line にはテキストネームのセリフをそのまま書く（吹き出しの中で改行したい所は \\n）。画像ネームには描かれず、MANGA BLOCKINGの吹き出しと補助情報シートの【セリフ一覧】に入る。しっぽは省くと同じコマの話者の方へ短く向く。だれのセリフか分かるよう、吹き出しは話す人の近く（頭の上や横）に置き、ほかの人をはさまない。',
    `- view：${VIEWS.join('／')}（front3q＝斜め前、back3q＝斜め後ろ）`,
    `- pose：${POSES.map((p) => `${p.id}（${p.name}）`).join('、')}`,
    `- parts の kind：${PART_KINDS.map((k) => `${k.id}（${k.name}）`).join('、')}`,
    `- 吹き出しの shape：ellipse（楕円）、round（角丸）、jagged（叫び）、rect（ナレーション）、cloud（心の声）、dotted（小声）、wavy（動揺）、flash、uni`,
    `- camera：${CAMERAS.map((c) => `${c.id}（${c.name}）`).join('、')}（絵は変わらず、補助情報シートに書かれる）`,
    '- 俯瞰・あおりなどの構図は人型で無理に表さず、camera と note で伝える。',
  ].join('\n');
}

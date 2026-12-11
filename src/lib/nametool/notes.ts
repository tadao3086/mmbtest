// ============================================================
// 補助情報シートと共通作画指示文（第3段階 3-B）
// 画像だけでは分からないこと（誰がどの人物か、どの吹き出しが誰の発言か、枠またぎ、カメラ等）を
// 言葉で補う。座標・百分率・大きさの数値は書かない（仕様8-2・37）。セリフは書かない（テキストネームで指示）。
// ============================================================
import { cameraName, speakerLabel } from './ops';
import { figureCorners, figureGeometry } from './figureModel';
import { bbox } from './geometry';
import { panelLabels, readingOrder } from './labels';
import { partCorners, partName } from './partModel';
import type { Bubble, Figure, FigureView, Page, ProjectDoc, Rect } from './types';

const SHAPE_NAMES: Record<string, string> = {
  ellipse: '楕円', round: '角丸', jagged: 'ギザギザ（叫び）', rect: '四角（ナレーション）', cloud: '雲形（心の声）',
  dotted: '点線（小声）', wavy: '波線（動揺）', flash: 'フラッシュ', uni: 'ウニフラッシュ',
};

export const COMMON_INSTRUCTIONS = [
  '添付資料を使い、日本の漫画の読み順（右上から左下、各段は右から左）に沿って作画してください。',
  'コマ割り、人物・吹き出しの配置、構図は「画像ネーム」を優先してください。',
  '【画風】絵柄・線のタッチ・顔立ち・頭身は、添付の「キャラクター参照画像」のイラストの画風に合わせてください。写実的な絵柄や、別の画風にしないでください。',
  '【仕上げ】白黒の漫画原稿として仕上げてください（墨のペン線、ベタ、スクリーントーン）。参照画像がカラーでも、仕上がりは白黒にしてください。',
  '【キャラの見た目】髪の色と形、耳、しっぽ、服などは参照画像と補助情報シートの【キャラID】の目印のとおりに描いてください。名前から見た目・年齢・性別を想像しないでください。',
  'キャラクターの容姿・髪型・基本衣装は「キャラクター参照画像」を優先し、明示された衣装変更、セリフ、感情、表情、行動の詳細、集中線などの演出は「テキストネーム」に従ってください。',
  'どの棒人間がどの人物か、各空吹き出しがどの人物の発言かは「補助情報シート」に従い、吹き出しに入れるセリフはテキストネームから選んでください。',
  '「話者：なし（ナレーション）」の吹き出しには、テキストネームのナレーション（語り）を入れてください。',
  'キャラクター参照画像は、ファイル名の頭（ref-A など）または絵に書いた記号で、補助情報シートの【参照画像】のキャラに対応します。',
  '補助情報シートの「キャラID」「話者ID」はセリフではありません。吹き出しの中や画面に、名前やIDを書き込まないでください。',
  '対象コマは「右上コマ」「中段左コマ」「最下段の横長大ゴマ」などの位置で特定してください。',
  '補助情報シートの「顔の向き」は、画像ネームの十字線と同じ意味です（左右は画面から見た向き）。目線や表情はテキストネームに従ってください。',
  '画像ネームの人物の頭にある十字線は顔の向きを示す目印です。画像ネームに記載のない編集ガイド、人物ID、補助記号とあわせて、漫画に描き込まないでください。',
].join('\n');

/** 「話者ID：A」／「話者：なし（ナレーション）」／「話者ID：未設定」 */
function speakerPart(doc: ProjectDoc, b: Bubble): string {
  const s = speakerLabel(doc, b);
  return s.kind === 'narration' ? '話者：なし（ナレーション）' : `話者ID：${s.text}`;
}

/** 顔の向き（画像ネームの十字線と同じ意味）。左右は画面から見た向き。体と顔の向きが違えば両方書く */
const VIEW_WORDS: Record<FigureView, string> = { front: '正面', front3q: '斜め前', side: '横向き', back3q: '斜め後ろ', back: '後ろ向き' };
export function facingText(f: Figure): string {
  const head = figureGeometry(f.view, f.pose.joints).headView;
  const lr = (v: FigureView) => (v === 'front' || v === 'back' ? '' : f.flipX ? '（画面の左を向く）' : '（画面の右を向く）');
  if (head === f.view) return `顔の向き：${VIEW_WORDS[head]}${lr(head)}`;
  return `体：${VIEW_WORDS[f.view]}${lr(f.view)}・顔の向き：${VIEW_WORDS[head]}${lr(head)}`;
}

/** 参照画像のファイル名の頭（例：ref-A） */
export const refPrefix = (label: string) => `ref-${label}`;

type Item = { id: string; kind: 'figure' | 'bubble' | 'part'; box: Rect; layer: number };

function boxOf(doc: ProjectDoc, id: string): Rect | null {
  const f = doc.figures[id];
  if (f) return bbox(figureCorners(f));
  const b = doc.bubbles[id];
  if (b) return { x: b.x, y: b.y, w: b.w, h: b.h };
  const p = doc.parts[id];
  if (p) return bbox(partCorners(p));
  return null;
}

/** コマの中での位置を言葉に（右側・中央・左側／上・下） */
function placeWord(box: Rect, area: Rect, withVertical: boolean): string {
  const cx = (box.x + box.w / 2 - area.x) / area.w;
  const cy = (box.y + box.h / 2 - area.y) / area.h;
  const h = cx > 0.62 ? '右' : cx < 0.38 ? '左' : '中央';
  const v = !withVertical ? '' : cy < 0.38 ? '上' : cy > 0.62 ? '下' : '';
  if (h === '中央') return v ? (v === '上' ? '上' : '下') : '中央';
  return v ? `${h}${v}` : `${h}側`;
}

/** 同じ言葉になったものに「右から○つ目」を足す */
function disambiguate<T extends { word: string; box: Rect }>(list: T[]): (T & { label: string })[] {
  const groups = new Map<string, T[]>();
  for (const it of list) groups.set(it.word, [...(groups.get(it.word) ?? []), it]);
  return list.map((it) => {
    const g = groups.get(it.word)!;
    if (g.length < 2) return { ...it, label: it.word };
    const sorted = [...g].sort((a, b) => b.box.x + b.box.w / 2 - (a.box.x + a.box.w / 2));
    return { ...it, label: `${it.word}（右から${sorted.indexOf(it) + 1}つ目）` };
  });
}

function overlapRatio(a: Rect, b: Rect) {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / Math.max(1, a.w * a.h);
}

/** コマの吹き出しを、補助情報シートと同じ位置の言葉で右から左の順に（ひな形と共通） */
export function panelBubbles(doc: ProjectDoc, pid: string): { id: string; label: string }[] {
  const p = doc.panels[pid];
  const area = bbox(p.points);
  const list = p.memberIds
    .filter((id) => doc.bubbles[id])
    .map((id) => ({ id, box: boxOf(doc, id)!, word: '' }))
    .map((i) => ({ ...i, word: placeWord(i.box, area, true) }));
  return disambiguate(list)
    .sort((a, b) => b.box.x + b.box.w / 2 - (a.box.x + a.box.w / 2) || a.box.y - b.box.y)
    .map((b) => ({ id: b.id, label: b.label }));
}

export interface NotesFileNames {
  page: string;
  panels: Map<string, string>;
}

/** 1ページ分の補助情報シート（テキスト） */
export function pageNotes(doc: ProjectDoc, pageId: string, files?: NotesFileNames): string {
  const page: Page = doc.pages[pageId];
  const pageNo = doc.pageOrder.indexOf(pageId) + 1;
  const chars = new Map(doc.characters.map((c) => [c.id, c]));
  const panels = page.panelIds.map((id) => doc.panels[id]);
  const labels = panelLabels(panels);
  const order = readingOrder(panels);
  const L: string[] = [];

  L.push(`【補助情報シート】${doc.name}　${pageNo}ページ目${files ? `（画像ネーム：${files.page}）` : ''}`);
  L.push('※画像ネームだけでは分からないことを補う資料です。配置・大きさ・構図は画像ネームを見てください。');
  L.push('※「キャラID」「話者ID」はセリフではありません。セリフはテキストネームに従ってください。');
  L.push('');
  if (doc.characters.length) {
    L.push(`【キャラID】${doc.characters.map((c) => `${c.label}＝${c.name}${c.look?.trim() ? `（目印：${c.look.trim()}）` : ''}`).join('／')}`);
    L.push(`【参照画像】${doc.characters.map((c) => `${refPrefix(c.label)}＝${c.name}`).join('／')}（キャラ表にまとめた場合は、絵に書いた記号で対応）`);
    L.push('');
  }
  L.push(`【コマの読み順】${order.map((id) => labels.get(id) ?? 'コマ').join(' → ')}`);
  L.push('');

  const layerIndex = new Map(page.layerOrder.map((id, i) => [id, i]));
  const charName = (id: string | null) => {
    const c = id ? chars.get(id) : null;
    return c ? `${c.label}（${c.name}）` : 'キャラ未設定';
  };

  const describePanel = (pid: string) => {
    const p = doc.panels[pid];
    const area = bbox(p.points);
    const name = labels.get(pid) ?? 'コマ';
    L.push(`■${name}${files?.panels.get(pid) ? `（${files.panels.get(pid)}）` : ''}`);
    const cam = cameraName(p.camera);
    if (cam) L.push(`・カメラ：${cam}`);

    const items: Item[] = p.memberIds
      .map((id) => {
        const box = boxOf(doc, id);
        const kind = doc.figures[id] ? 'figure' : doc.bubbles[id] ? 'bubble' : doc.parts[id] ? 'part' : null;
        return box && kind ? { id, kind, box, layer: layerIndex.get(id) ?? 0 } : null;
      })
      .filter((x): x is Item => !!x);

    // 人物：左右の位置＋（重なっていれば）手前・奥
    const figs = disambiguate(items.filter((i) => i.kind === 'figure').map((i) => ({ ...i, word: placeWord(i.box, area, false) })));
    if (figs.length) {
      const parts = figs
        .sort((a, b) => b.box.x + b.box.w / 2 - (a.box.x + a.box.w / 2))
        .map((f) => {
          const others = figs.filter((o) => o !== f && overlapRatio(f.box, o.box) > 0.15);
          const depth = others.length ? (others.every((o) => o.layer < f.layer) ? '・手前' : others.every((o) => o.layer > f.layer) ? '・奥' : '') : '';
          return `${f.label}${depth}の人物＝${charName(doc.figures[f.id].characterId)}、${facingText(doc.figures[f.id])}`;
        });
      L.push(`・人物：${parts.join('／')}`);
    }

    // パーツ（アップ用）
    const parts = disambiguate(items.filter((i) => i.kind === 'part').map((i) => ({ ...i, word: placeWord(i.box, area, true) })));
    for (const pt of parts) {
      const part = doc.parts[pt.id];
      const c = part.characterId ? chars.get(part.characterId) : null;
      L.push(`・アップ：${pt.label}の${partName(part.kind)}${c ? `＝${c.label}（${c.name}）のもの` : ''}`);
    }

    // 吹き出し：位置／形／話者ID（右から左の順）
    const bubbles = panelBubbles(doc, pid);
    bubbles.forEach((bb) => {
      const b = doc.bubbles[bb.id];
      L.push(`・［吹き出し］位置：${bb.label}／形：${SHAPE_NAMES[b.shape] ?? b.shape}／${speakerPart(doc, b)}`);
    });
    if (!figs.length && !parts.length && !bubbles.length) L.push('・人物・吹き出しなし（背景・情景のコマ）');

    // 枠またぎ（ほかのコマにもかかっているもの）
    for (const it of items) {
      const over = page.panelIds.filter((o) => o !== pid && overlapRatio(it.box, bbox(doc.panels[o].points)) > 0.08);
      if (!over.length || !p.allowOverflow) continue; // はみ出し許可がないコマは枠で切り取られるので、またがない
      const what =
        it.kind === 'figure' ? `${charName(doc.figures[it.id].characterId)}の人物`
        : it.kind === 'bubble' ? `${speakerPart(doc, doc.bubbles[it.id])}の吹き出し`
        : partName(doc.parts[it.id].kind);
      L.push(`・枠またぎ：${what}は、このコマに属し、${over.map((o) => labels.get(o) ?? 'コマ').join('・')}にもかかっています`);
    }

    if (p.textName.trim()) L.push(`・テキストネーム：${p.textName.trim().replace(/\n+/g, ' ／ ')}`);
    L.push('');
  };

  order.forEach(describePanel);

  // どのコマにも属さないもの
  const loose = page.layerOrder.filter((id) => {
    const el = doc.figures[id] ?? doc.bubbles[id] ?? doc.parts[id];
    return el && !el.panelId;
  });
  if (loose.length) {
    L.push('■どのコマにも属さないもの');
    for (const id of loose) {
      if (doc.figures[id]) L.push(`・人物＝${charName(doc.figures[id].characterId)}`);
      else if (doc.bubbles[id]) {
        L.push(`・［吹き出し］形：${SHAPE_NAMES[doc.bubbles[id].shape]}／${speakerPart(doc, doc.bubbles[id])}`);
      } else if (doc.parts[id]) L.push(`・アップ：${partName(doc.parts[id].kind)}`);
    }
    L.push('');
  }
  return L.join('\n');
}

export const notesFileName = (pageIndex: number) => `page-${String(pageIndex + 1).padStart(3, '0')}-notes.txt`;
export const INSTRUCTIONS_FILE = 'common-instructions.txt';

// ============================================================
// テキストネームのひな形（穴埋め用の下書き）
// コマ名・吹き出しの位置・話者は補助情報シートと同じ言葉で入れる。
// 書くのは「表情・しぐさ」と「セリフ」が中心。空欄はそのままでよい。
// ============================================================
const SHAPE_SHORT: Record<string, string> = {
  ellipse: '吹き出し', round: '吹き出し', jagged: 'ギザギザ', rect: '四角', cloud: '雲形',
  dotted: '点線', wavy: '波線', flash: 'フラッシュ', uni: 'ウニフラッシュ',
};

export function textNameTemplate(doc: ProjectDoc, pageId: string): string {
  const page: Page = doc.pages[pageId];
  const pageNo = doc.pageOrder.indexOf(pageId) + 1;
  const panels = page.panelIds.map((id) => doc.panels[id]);
  const labels = panelLabels(panels);
  const order = readingOrder(panels);
  const L: string[] = [];
  L.push(`【テキストネーム】${doc.name}　${pageNo}ページ目`);
  L.push('※コマの名前・吹き出しの位置・話者は、補助情報シートと同じ呼び方です。書かない欄は空のままで大丈夫です。');
  L.push('');
  L.push('場所・時間帯：');
  L.push('');
  for (const pid of order) {
    L.push(...panelTemplateLines(doc, pid, labels.get(pid) ?? 'コマ', true));
    L.push('');
  }
  return L.join('\n').trimEnd() + '\n';
}

/** 1コマ分のひな形（ページのひな形と同じ書き方）。withMemo=false ならコマのメモ行を入れない */
function panelTemplateLines(doc: ProjectDoc, pid: string, label: string, withMemo: boolean): string[] {
  const p = doc.panels[pid];
  const L: string[] = [`■${label}`];
  if (withMemo && p.textName.trim()) L.push(`メモ：${p.textName.trim().replace(/\n+/g, ' ／ ')}`);
  L.push('表情・しぐさ：');
  for (const bb of panelBubbles(doc, pid)) {
    const b = doc.bubbles[bb.id];
    const sp = speakerLabel(doc, b);
    const who = sp.kind === 'unset' ? '話者未設定' : sp.text;
    L.push(`・${bb.label}の${SHAPE_SHORT[b.shape] ?? '吹き出し'}（${who}）「」`);
  }
  L.push('演出・効果音：');
  return L;
}

/** このコマのひな形（コマのメモ画面で見るだけの表示用。今の吹き出しの位置・話者から毎回作る） */
export function panelTemplate(doc: ProjectDoc, pid: string): string {
  const page = doc.pages[doc.panels[pid].pageId];
  const labels = panelLabels(page.panelIds.map((id) => doc.panels[id]));
  return panelTemplateLines(doc, pid, labels.get(pid) ?? 'コマ', false).join('\n') + '\n';
}

export const templateFileName = (pageIndex: number) => `page-${String(pageIndex + 1).padStart(3, '0')}-textname.txt`;

/** ChatGPTに貼る文章：共通作画指示文＋補助情報シート（ページ順）。テキストネームはこの後ろに貼り足す */
export function pasteText(instructions: string, notes: string[]): string {
  return [instructions.trimEnd(), ...notes.map((n) => n.trimEnd())].join('\n\n') + '\n';
}

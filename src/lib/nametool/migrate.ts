// ============================================================
// プロジェクトファイルの読み込み検証と、旧形式→新形式の変換。
// 形式を変えたら SCHEMA_VERSION を上げ、ここに変換ステップを足す。
// ============================================================
import { SCHEMA_VERSION } from './constants';
import type { ProjectDoc } from './types';
import { POSES } from './poses';

export class ImportError extends Error {}

type Step = (doc: Record<string, unknown>) => Record<string, unknown>;

/** steps[n] は バージョン n → n+1 への変換 */
const steps: Record<number, Step> = {
  // 1 → 2：人物の「写す範囲」、吹き出しの「反転」、パーツの項目を追加
  1: (d) => {
    const figures = { ...(d.figures as Record<string, Record<string, unknown>>) };
    for (const [k, f] of Object.entries(figures)) figures[k] = { framing: 'full', ...f };
    const bubbles = { ...(d.bubbles as Record<string, Record<string, unknown>>) };
    for (const [k, b] of Object.entries(bubbles)) bubbles[k] = { flipX: false, ...b };
    const parts = { ...(d.parts as Record<string, Record<string, unknown>>) };
    for (const [k, p] of Object.entries(parts)) parts[k] = { flipX: false, characterId: null, ...p };
    return { ...d, figures, bubbles, parts, schemaVersion: 2 };
  },
};

export function migrateProject(raw: unknown): ProjectDoc {
  if (!raw || typeof raw !== 'object') throw new ImportError('ファイルの中身が読み取れませんでした。');
  let doc = raw as Record<string, unknown>;
  // 書き出しファイルは { app, exportedAt, project } で包んでいる
  if ('project' in doc && doc.project && typeof doc.project === 'object') {
    doc = doc.project as Record<string, unknown>;
  }
  const v = doc.schemaVersion;
  if (typeof v !== 'number') throw new ImportError('このアプリのプロジェクトファイルではないようです。');
  if (v > SCHEMA_VERSION) {
    throw new ImportError('新しいバージョンのアプリで作られたファイルです。アプリを更新してから読み込んでください。');
  }
  let cur = v;
  while (cur < SCHEMA_VERSION) {
    const step = steps[cur];
    if (!step) throw new ImportError(`保存形式 ${cur} からの変換に対応していません。`);
    doc = step(doc);
    cur += 1;
  }
  validate(doc);
  retireRemovedPoses(doc);
  return doc as unknown as ProjectDoc;
}

function validate(doc: Record<string, unknown>) {
  const need = ['id', 'name', 'pageOrder', 'pages', 'panels', 'figures', 'bubbles', 'parts', 'characters'];
  for (const k of need) {
    if (!(k in doc)) throw new ImportError(`ファイルが壊れているようです（${k} がありません）。`);
  }
  const pages = doc.pages as Record<string, { panelIds?: unknown }>;
  const panels = doc.panels as Record<string, unknown>;
  for (const pid of doc.pageOrder as string[]) {
    const p = pages[pid];
    if (!p || !Array.isArray(p.panelIds)) throw new ImportError('ページ情報が壊れているようです。');
    for (const id of p.panelIds as string[]) {
      if (!panels[id]) throw new ImportError('コマ情報が壊れているようです。');
    }
  }
}

/**
 * 削除したポーズ（パンチ・キック・構え 等）を使っている人物は、関節の角度をそのまま残し、
 * 「カスタム（元：立つ）」として扱う（絵は変わらない。向きを変えても角度を保つ）
 */
function retireRemovedPoses(doc: Record<string, unknown>) {
  const known = new Set(POSES.map((p) => p.id));
  const figures = doc.figures as Record<string, { pose?: { preset: string; custom?: boolean } }>;
  for (const f of Object.values(figures)) {
    if (f.pose && !known.has(f.pose.preset)) {
      f.pose.preset = 'stand';
      f.pose.custom = true;
    }
  }
}

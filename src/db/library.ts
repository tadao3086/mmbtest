// 資料庫：受信箱で「資料にする」を押したもの＋資料庫に直接入れたもの。
// 保存先は受信箱と同じ表（sources、origin 'inbox'、状態 archived）。未整理のままでも検索できる。
import { db, newId, now } from './db';
import type { InboxItem, Work } from './types';

export async function listLibrary(): Promise<InboxItem[]> {
  const all = ((await (await db()).getAll('sources')) as InboxItem[]).filter((s) => s.origin === 'inbox' && s.status === 'archived');
  return all.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** 資料を直接入れる。原文は分けずにそのまま1件として残す */
export async function addMaterial(text: string, opts: { title?: string; workId?: string; ai?: string; fileName?: string | null } = {}): Promise<InboxItem> {
  if (!text.trim()) throw new Error('中身が空です。');
  const d = await db();
  if (opts.workId && !((await d.get('works', opts.workId)) as Work | undefined)) throw new Error('作品が見つかりません。');
  const firstLine = text.split('\n').find((l) => l.trim())?.trim() ?? '';
  const it: InboxItem = {
    id: newId('inbox'),
    origin: 'inbox',
    raw: text,
    body: text,
    fileName: opts.fileName ?? null,
    sourceAi: opts.ai?.trim() || '不明',
    title: opts.title?.trim() || (opts.fileName ?? '') || firstLine.slice(0, 40) || '（本文なし）',
    ...(opts.workId ? { workId: opts.workId } : {}),
    page: null,
    kind: 'other',
    how: 'manual',
    problems: [],
    declared: {},
    decisions: [],
    openQuestions: [],
    nextActions: [],
    rejectedList: [],
    status: 'archived',
    filedProposalId: null,
    memo: '',
    organized: false,
    createdAt: now(),
    updatedAt: now(),
  };
  await d.add('sources', it);
  return it;
}

/** 少しずつ整理する（題名・作品・メモ・整理済みの印）。原文は変えない */
export async function updateMaterial(id: string, patch: { title?: string; workId?: string | null; memo?: string; organized?: boolean }): Promise<InboxItem> {
  const d = await db();
  const tx = d.transaction(['sources', 'works'], 'readwrite');
  const cur = (await tx.objectStore('sources').get(id)) as InboxItem | undefined;
  if (!cur) throw new Error('資料が見つかりません。');
  if (patch.workId && !(await tx.objectStore('works').get(patch.workId))) throw new Error('作品が見つかりません。');
  const next: InboxItem = { ...cur, updatedAt: now() };
  if (patch.title !== undefined) next.title = patch.title.trim() || cur.title;
  if (patch.memo !== undefined) next.memo = patch.memo;
  if (patch.organized !== undefined) next.organized = patch.organized;
  if (patch.workId !== undefined) {
    if (patch.workId) next.workId = patch.workId;
    else delete next.workId;
    // 作品を変えたら、別作品の話を指したままにしない
    if (next.episodeId && patch.workId !== cur.workId) delete next.episodeId;
  }
  await tx.objectStore('sources').put(next);
  await tx.done;
  return next;
}

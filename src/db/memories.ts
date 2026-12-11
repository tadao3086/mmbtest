// 制作記憶（作品ごと）：話し合いの要約など。本人が承認したものだけ引き継ぎ資料に使う。
// 決めた理由・未決・次の作業は「決定事項」にあるものをそのまま使う（二重に持たない）。
import { db, newId, now } from './db';
import type { Episode, InboxItem, Memory, TrashItem } from './types';

export async function listMemories(workId: string): Promise<Memory[]> {
  const all = (await (await db()).getAllFromIndex('memories', 'workId', workId)) as Memory[];
  return all.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

async function checkEp(workId: string, episodeId?: string | null) {
  if (!episodeId) return;
  const ep = (await (await db()).get('episodes', episodeId)) as Episode | undefined;
  if (!ep || ep.workId !== workId) throw new Error('この作品の話ではありません。');
}

/** 手で書いたものは、書いた本人が承認したものとして扱う（approved を選べる） */
export async function addMemory(workId: string, i: { title: string; text: string; episodeId?: string | null; approved?: boolean }): Promise<Memory> {
  if (!i.text.trim()) throw new Error('中身を入れてください。');
  const d = await db();
  if (!(await d.get('works', workId))) throw new Error('作品が見つかりません。');
  await checkEp(workId, i.episodeId);
  const t = now();
  const m: Memory = {
    id: newId('mem'),
    workId,
    title: i.title.trim() || i.text.trim().split('\n')[0].slice(0, 30),
    text: i.text.trim(),
    episodeId: i.episodeId || null,
    approved: i.approved ?? false,
    approvedAt: i.approved ? t : null,
    source: null,
    createdAt: t,
    updatedAt: t,
  };
  await d.add('memories', m);
  return m;
}

/** 受信箱の1件から「承認待ち」の制作記憶を作る（原文は受信箱にそのまま残る） */
export async function memoryFromInbox(inboxId: string, workId: string): Promise<Memory> {
  const d = await db();
  const it = (await d.get('sources', inboxId)) as InboxItem | undefined;
  if (!it) throw new Error('受信したものが見つかりません。');
  if (!(await d.get('works', workId))) throw new Error('作品を選んでください。');
  if (!it.body.trim()) throw new Error('本文がありません。');
  const t = now();
  const m: Memory = {
    id: newId('mem'),
    workId,
    title: it.title,
    text: it.body.trim(),
    episodeId: it.episodeId && (await d.get('episodes', it.episodeId)) ? it.episodeId : null,
    approved: false,
    approvedAt: null,
    source: { inboxId: it.id, ai: it.sourceAi, title: it.title },
    createdAt: t,
    updatedAt: t,
  };
  await d.add('memories', m);
  return m;
}

/** 直す。中身を変えたら承認し直し（承認待ちに戻す） */
export async function updateMemory(id: string, i: { title?: string; text?: string; episodeId?: string | null }): Promise<Memory> {
  const d = await db();
  const cur = (await d.get('memories', id)) as Memory | undefined;
  if (!cur) throw new Error('見つかりません。');
  if (i.text !== undefined && !i.text.trim()) throw new Error('中身を入れてください。');
  if (i.episodeId) await checkEp(cur.workId, i.episodeId);
  const next: Memory = {
    ...cur,
    ...(i.title !== undefined ? { title: i.title.trim() || cur.title } : {}),
    ...(i.text !== undefined ? { text: i.text.trim() } : {}),
    ...(i.episodeId !== undefined ? { episodeId: i.episodeId || null } : {}),
    updatedAt: now(),
  };
  if (next.text !== cur.text) {
    next.approved = false;
    next.approvedAt = null;
  }
  await d.put('memories', next);
  return next;
}

export async function setMemoryApproved(id: string, approved: boolean): Promise<Memory> {
  const d = await db();
  const cur = (await d.get('memories', id)) as Memory | undefined;
  if (!cur) throw new Error('見つかりません。');
  const next: Memory = { ...cur, approved, approvedAt: approved ? now() : null, updatedAt: now() };
  await d.put('memories', next);
  return next;
}

export async function trashMemory(id: string): Promise<void> {
  const d = await db();
  const tx = d.transaction(['memories', 'trash'], 'readwrite');
  const cur = (await tx.objectStore('memories').get(id)) as Memory | undefined;
  if (!cur) throw new Error('見つかりません。');
  const item: TrashItem = { id, store: 'memories', label: `制作記憶「${cur.title}」`, deletedAt: now(), record: cur };
  await tx.objectStore('trash').put(item);
  await tx.objectStore('memories').delete(id);
  await tx.done;
}

/** AIに話し合いの要約を書いてもらう依頼文（答えは受信箱へ → 「制作記憶に入れる」→ 承認） */
export function makeSummaryRequest(t: { workId: string; workTitle: string }): string {
  return [
    '【お願い】この会話で話し合った内容を、あとで別のAIが続きから作業できるように要約してください。先頭の --- から --- までの見出しはそのまま付け、sourceAI だけあなたの名前に書き換えてください。',
    '要約には「何を話し合ったか」「決まったことと理由」「まだ決まっていないこと」「次にやること」を入れてください。決まったことなどは、別に箇条書きの見出し（## 決定事項／## 未決／## 不採用／## 次の作業）を付けてもらえると、決定事項にも登録できます。',
    '',
    '---',
    'schemaVersion: 1',
    `workId: ${t.workId}`,
    `作品: ${t.workTitle}`,
    'kind: other',
    'title: 話し合いの要約',
    'sourceAI: （あなたのAIの名前。例：ChatGPT）',
    '---',
    '（ここに要約）',
  ].join('\n');
}

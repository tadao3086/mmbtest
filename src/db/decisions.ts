// 決定事項：決定・未決・不採用・次の作業（済み）。状態を変えると履歴に残す。
// AIの出力から登録するときは、本人が印を付けた行だけを登録し、出典（受信箱の原文）とつないでおく。
import { db, newId, now } from './db';
import type { Decision, DecisionHistory, DecisionStatus, Episode, InboxItem, TrashItem, Work } from './types';
import { DECISION_LABEL } from './types';

export async function listDecisions(workId: string): Promise<Decision[]> {
  const all = (await (await db()).getAllFromIndex('decisions', 'workId', workId)) as Decision[];
  return all.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export interface NewDecision {
  status: DecisionStatus;
  text: string;
  reason?: string;
  episodeId?: string | null;
  source?: Decision['source'];
}

function make(workId: string, input: NewDecision): Decision {
  const text = input.text.trim();
  if (!text) throw new Error('内容が空です。');
  const t = now();
  return {
    id: newId('dec'),
    workId,
    status: input.status,
    text,
    reason: input.reason?.trim() ?? '',
    episodeId: input.episodeId || null,
    source: input.source ?? null,
    history: [{ at: t, from: null, to: input.status, ...(input.reason?.trim() ? { note: input.reason.trim() } : {}) }],
    createdAt: t,
    updatedAt: t,
  };
}

export async function addDecision(workId: string, input: NewDecision): Promise<Decision> {
  const d = await db();
  const tx = d.transaction(['works', 'episodes', 'decisions'], 'readwrite');
  if (!(await tx.objectStore('works').get(workId))) throw new Error('作品が見つかりません。');
  if (input.episodeId) {
    const ep = (await tx.objectStore('episodes').get(input.episodeId)) as Episode | undefined;
    if (!ep || ep.workId !== workId) throw new Error('この作品の話ではありません。');
  }
  const dec = make(workId, input);
  await tx.objectStore('decisions').add(dec);
  await tx.done;
  return dec;
}

/** 内容・理由・関係する話を直す（履歴に「内容を直した」と残す） */
export async function updateDecision(id: string, patch: { text?: string; reason?: string; episodeId?: string | null }): Promise<Decision> {
  const d = await db();
  const tx = d.transaction(['decisions', 'episodes'], 'readwrite');
  const cur = (await tx.objectStore('decisions').get(id)) as Decision | undefined;
  if (!cur) throw new Error('見つかりません。');
  if (patch.text !== undefined && !patch.text.trim()) throw new Error('内容が空です。');
  if (patch.episodeId) {
    const ep = (await tx.objectStore('episodes').get(patch.episodeId)) as Episode | undefined;
    if (!ep || ep.workId !== cur.workId) throw new Error('この作品の話ではありません。');
  }
  const next: Decision = {
    ...cur,
    ...(patch.text !== undefined ? { text: patch.text.trim() } : {}),
    ...(patch.reason !== undefined ? { reason: patch.reason.trim() } : {}),
    ...(patch.episodeId !== undefined ? { episodeId: patch.episodeId || null } : {}),
    updatedAt: now(),
  };
  const changed = next.text !== cur.text || (next.reason ?? '') !== (cur.reason ?? '') || (next.episodeId ?? null) !== (cur.episodeId ?? null);
  if (changed) next.history = [...(cur.history ?? []), { at: now(), from: cur.status, to: cur.status, note: '内容を直した' }];
  await tx.objectStore('decisions').put(next);
  await tx.done;
  return next;
}

/** 状態を変える（未決→決定など）。理由を添えられる。履歴に残す */
export async function setDecisionStatus(id: string, status: DecisionStatus, reason?: string): Promise<Decision> {
  const d = await db();
  const tx = d.transaction('decisions', 'readwrite');
  const cur = (await tx.store.get(id)) as Decision | undefined;
  if (!cur) throw new Error('見つかりません。');
  if (cur.status === status) {
    await tx.done;
    return cur;
  }
  const r = reason?.trim();
  const h: DecisionHistory = { at: now(), from: cur.status, to: status, ...(r ? { note: r } : {}) };
  const next: Decision = { ...cur, status, ...(r ? { reason: r } : {}), history: [...(cur.history ?? []), h], updatedAt: now() };
  await tx.store.put(next);
  await tx.done;
  return next;
}

export async function trashDecision(id: string): Promise<void> {
  const d = await db();
  const tx = d.transaction(['decisions', 'trash'], 'readwrite');
  const cur = (await tx.objectStore('decisions').get(id)) as Decision | undefined;
  if (!cur) throw new Error('見つかりません。');
  const item: TrashItem = { id: cur.id, store: 'decisions', label: `${DECISION_LABEL[cur.status]}：${cur.text.slice(0, 30)}`, deletedAt: now(), record: cur };
  await tx.objectStore('trash').put(item);
  await tx.objectStore('decisions').delete(id);
  await tx.done;
}

/** 受信箱の1件から、本人が選んだ行だけを決定事項に登録する（出典をつなぐ）。まとめて1回で書き込む */
export async function fileDecisionsFromInbox(inboxId: string, workId: string, picks: NewDecision[]): Promise<Decision[]> {
  if (picks.length === 0) throw new Error('登録する行を選んでください。');
  const d = await db();
  const tx = d.transaction(['sources', 'works', 'episodes', 'decisions'], 'readwrite');
  const it = (await tx.objectStore('sources').get(inboxId)) as InboxItem | undefined;
  if (!it) throw new Error('受信したものが見つかりません。');
  if (!((await tx.objectStore('works').get(workId)) as Work | undefined)) throw new Error('作品を選んでください。');
  const out: Decision[] = [];
  for (const p of picks) {
    if (p.episodeId) {
      const ep = (await tx.objectStore('episodes').get(p.episodeId)) as Episode | undefined;
      if (!ep || ep.workId !== workId) throw new Error('この作品の話ではありません。');
    }
    const dec = make(workId, { ...p, source: { inboxId: it.id, ai: it.sourceAi, title: it.title } });
    await tx.objectStore('decisions').add(dec);
    out.push(dec);
  }
  await tx.objectStore('sources').put({ ...it, decisionsFiledAt: now(), updatedAt: now() });
  await tx.done;
  return out;
}

/** 受信箱の1件から、登録の候補（決定・未決・不採用・次の作業）を並べる */
export function decisionCandidates(it: Pick<InboxItem, 'decisions' | 'openQuestions' | 'nextActions' | 'rejectedList'>, split: (l: string) => { text: string; reason: string }) {
  const rows: { status: DecisionStatus; text: string; reason: string }[] = [];
  for (const l of it.decisions) rows.push({ status: 'decided', ...split(l) });
  for (const l of it.openQuestions) rows.push({ status: 'open', ...split(l) });
  for (const l of it.rejectedList ?? []) rows.push({ status: 'rejected', ...split(l) });
  for (const l of it.nextActions) rows.push({ status: 'next', ...split(l) });
  return rows;
}

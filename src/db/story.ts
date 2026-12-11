// 伏線と時系列
import { db, newId, now } from './db';
import type { Episode, Foreshadow, ForeshadowStatus, TimelineEvent, TrashItem } from './types';

// ---------- 伏線 ----------
export async function listForeshadows(workId: string): Promise<Foreshadow[]> {
  const all = (await (await db()).getAllFromIndex('foreshadows', 'workId', workId)) as Foreshadow[];
  return all.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export type ForeshadowInput = Partial<Omit<Foreshadow, 'id' | 'workId' | 'createdAt' | 'updatedAt'>>;

function cleanFs(input: ForeshadowInput) {
  const out: ForeshadowInput = { ...input };
  if (out.title !== undefined) {
    out.title = out.title.trim();
    if (!out.title) throw new Error('伏線の名前を入れてください。');
  }
  for (const k of ['plantedPage', 'resolvePage'] as const) {
    const v = out[k];
    if (v !== undefined && v !== null && (!Number.isInteger(v) || v < 1)) throw new Error('ページは1以上の数にしてください。');
  }
  return out;
}

export async function createForeshadow(workId: string, input: ForeshadowInput & { title: string }): Promise<Foreshadow> {
  const v = cleanFs(input);
  const d = await db();
  if (!(await d.get('works', workId))) throw new Error('作品が見つかりません。');
  const f: Foreshadow = {
    id: newId('fs'),
    workId,
    title: v.title!,
    detail: v.detail ?? '',
    status: (v.status as ForeshadowStatus) ?? 'planned',
    plantedEpisodeId: v.plantedEpisodeId ?? null,
    plantedPage: v.plantedPage ?? null,
    resolveEpisodeId: v.resolveEpisodeId ?? null,
    resolvePage: v.resolvePage ?? null,
    characterIds: v.characterIds ?? [],
    createdAt: now(),
    updatedAt: now(),
  };
  await d.add('foreshadows', f);
  return f;
}

export async function updateForeshadow(id: string, patch: ForeshadowInput): Promise<Foreshadow> {
  const v = cleanFs(patch);
  const d = await db();
  const cur = (await d.get('foreshadows', id)) as Foreshadow | undefined;
  if (!cur) throw new Error('伏線が見つかりません。');
  const next: Foreshadow = { ...cur, ...v, updatedAt: now() } as Foreshadow;
  await d.put('foreshadows', next);
  return next;
}

// ---------- 時系列 ----------
export async function listTimeline(workId: string): Promise<TimelineEvent[]> {
  const all = (await (await db()).getAllFromIndex('timeline', 'workId', workId)) as TimelineEvent[];
  return all.sort((a, b) => a.order - b.order);
}

export type TimelineInput = Partial<Pick<TimelineEvent, 'when' | 'title' | 'detail' | 'episodeIds' | 'characterIds'>>;

export async function createTimelineEvent(workId: string, input: TimelineInput & { title: string }, afterId?: string | null): Promise<TimelineEvent> {
  const title = input.title.trim();
  if (!title) throw new Error('出来事を入れてください。');
  const d = await db();
  const tx = d.transaction(['works', 'timeline'], 'readwrite');
  if (!(await tx.objectStore('works').get(workId))) throw new Error('作品が見つかりません。');
  const list = ((await tx.objectStore('timeline').index('workId').getAll(workId)) as TimelineEvent[]).sort((a, b) => a.order - b.order);
  const ev: TimelineEvent = {
    id: newId('tl'),
    workId,
    order: 0,
    when: (input.when ?? '').trim(),
    title,
    detail: input.detail ?? '',
    episodeIds: input.episodeIds ?? [],
    characterIds: input.characterIds ?? [],
    createdAt: now(),
    updatedAt: now(),
  };
  // 指定した出来事の後ろ（指定なしは一番後ろ）に入れて、順番を振り直す
  const at = afterId ? list.findIndex((e) => e.id === afterId) + 1 : list.length;
  list.splice(at < 0 ? list.length : at, 0, ev);
  for (let i = 0; i < list.length; i++) {
    if (list[i].order !== i + 1 || list[i] === ev) {
      list[i] = { ...list[i], order: i + 1 };
      await tx.objectStore('timeline').put(list[i]);
    }
  }
  await tx.done;
  return list.find((e) => e.id === ev.id)!;
}

export async function updateTimelineEvent(id: string, patch: TimelineInput): Promise<TimelineEvent> {
  if (patch.title !== undefined && !patch.title.trim()) throw new Error('出来事は空にできません。');
  const d = await db();
  const cur = (await d.get('timeline', id)) as TimelineEvent | undefined;
  if (!cur) throw new Error('出来事が見つかりません。');
  const next: TimelineEvent = { ...cur, ...patch, title: (patch.title ?? cur.title).trim(), when: (patch.when ?? cur.when).trim(), updatedAt: now() };
  await d.put('timeline', next);
  return next;
}

export async function moveTimelineEvent(id: string, dir: -1 | 1): Promise<void> {
  const d = await db();
  const tx = d.transaction('timeline', 'readwrite');
  const cur = (await tx.store.get(id)) as TimelineEvent | undefined;
  if (!cur) throw new Error('出来事が見つかりません。');
  const list = ((await tx.store.index('workId').getAll(cur.workId)) as TimelineEvent[]).sort((a, b) => a.order - b.order);
  const i = list.findIndex((e) => e.id === id);
  const j = i + dir;
  if (j < 0 || j >= list.length) return tx.done;
  [list[i], list[j]] = [list[j], list[i]];
  for (let k = 0; k < list.length; k++) if (list[k].order !== k + 1) await tx.store.put({ ...list[k], order: k + 1, updatedAt: now() });
  await tx.done;
}

// ---------- 削除（一時保管へ） ----------
export async function trashStoryItem(store: 'foreshadows' | 'timeline', id: string): Promise<void> {
  const d = await db();
  const tx = d.transaction([store, 'trash'], 'readwrite');
  const r = (await tx.objectStore(store).get(id)) as Foreshadow | TimelineEvent | undefined;
  if (!r) throw new Error('見つかりません。');
  const item: TrashItem = { id: r.id, store, label: `${store === 'foreshadows' ? '伏線' : '時系列'}「${r.title}」`, deletedAt: now(), record: r };
  await tx.objectStore('trash').put(item);
  await tx.objectStore(store).delete(id);
  await tx.done;
}

/** 伏線の「おかしいかも」を機械的に知らせる（直すかどうかは本人が決める） */
export function foreshadowWarnings(f: Foreshadow, eps: Episode[]): string[] {
  const w: string[] = [];
  const p = eps.find((e) => e.id === f.plantedEpisodeId);
  const r = eps.find((e) => e.id === f.resolveEpisodeId);
  if (p && r && (r.number < p.number || (r.number === p.number && (f.resolvePage ?? 0) < (f.plantedPage ?? 0) && f.resolvePage !== null)))
    w.push('回収が、張るより前になっています');
  if (f.status === 'resolved' && !f.resolveEpisodeId) w.push('回収済みですが、回収した話が入っていません');
  if ((f.status === 'planted' || f.status === 'resolved') && !f.plantedEpisodeId) w.push('張った話が入っていません');
  if (f.plantedEpisodeId && !p) w.push('張った話が削除されています');
  if (f.resolveEpisodeId && !r) w.push('回収する話が削除されています');
  return w;
}


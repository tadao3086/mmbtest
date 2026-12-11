import { needsAction } from './inbox';
import { db, newId, now } from './db';
import { MAX_FINALART_PER_PAGE, type Decision, type Episode, type Proposal, type TrashItem, type Work, type WorkStatus } from './types';

// ---------- 作品 ----------
export async function listWorks(): Promise<Work[]> {
  const all = (await (await db()).getAll('works')) as Work[];
  return all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getWork(id: string): Promise<Work | undefined> {
  return (await (await db()).get('works', id)) as Work | undefined;
}

export async function createWork(title: string): Promise<Work> {
  const t = title.trim();
  if (!t) throw new Error('作品名を入れてください。');
  const w: Work = { id: newId('work'), title: t, status: 'idea', nextAction: '', createdAt: now(), updatedAt: now() };
  await (await db()).add('works', w);
  return w;
}

export async function updateWork(id: string, patch: Partial<Pick<Work, 'title' | 'status' | 'nextAction' | 'theme' | 'direction' | 'longPlan' | 'drawingGuide'>>): Promise<Work> {
  const d = await db();
  const tx = d.transaction('works', 'readwrite');
  const cur = (await tx.store.get(id)) as Work | undefined;
  if (!cur) throw new Error('作品が見つかりません（削除された可能性があります）。');
  if (patch.title !== undefined && !patch.title.trim()) throw new Error('作品名は空にできません。');
  const next: Work = { ...cur, ...patch, title: (patch.title ?? cur.title).trim(), updatedAt: now() };
  await tx.store.put(next);
  await tx.done;
  return next;
}

/** 削除は一時保管へ移すだけ。1回の処理で行い、途中で失敗したら何も変わらない */
export async function trashWork(id: string): Promise<void> {
  const d = await db();
  const tx = d.transaction(['works', 'trash'], 'readwrite');
  const cur = (await tx.objectStore('works').get(id)) as Work | undefined;
  if (!cur) throw new Error('作品が見つかりません。');
  const item: TrashItem = { id: cur.id, store: 'works', label: cur.title, deletedAt: now(), record: cur };
  await tx.objectStore('trash').put(item);
  await tx.objectStore('works').delete(id);
  await tx.done;
}

// ---------- 一時保管 ----------
export async function listTrash(): Promise<TrashItem[]> {
  const all = (await (await db()).getAll('trash')) as TrashItem[];
  return all.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
}

export async function restoreTrash(id: string): Promise<void> {
  const d = await db();
  const tx = d.transaction(['trash', 'works', 'episodes', 'candidates', 'adoptions', 'chapters', 'manuscripts', 'charRefs', 'foreshadows', 'timeline', 'sources', 'decisions', 'rules', 'memories', 'requests'], 'readwrite');
  const item = (await tx.objectStore('trash').get(id)) as TrashItem | undefined;
  if (!item) throw new Error('一時保管に見つかりません。');
  if (['works', 'candidates', 'chapters', 'charRefs', 'foreshadows', 'timeline', 'sources', 'decisions', 'rules', 'memories', 'requests'].includes(item.store)) {
    const rec = item.record as { id: string; workId?: string; episodeId?: string };
    if (await tx.objectStore(item.store).get(rec.id)) throw new Error('同じIDの記録がすでにあります。');
    if (item.store === 'candidates' && !(await tx.objectStore('episodes').get(rec.episodeId!)))
      throw new Error('この案の話が見つかりません。先に話を元に戻してください。');
    if (item.store === 'candidates') {
      const p = item.record as Proposal;
      if (p.kind === 'finalart') {
        const same = ((await tx.objectStore('candidates').index('episodeId').getAll(p.episodeId)) as Proposal[]).filter((x) => x.kind === 'finalart' && x.page === p.page);
        if (same.length >= MAX_FINALART_PER_PAGE) throw new Error(`${p.page}ページの完成原稿がすでに${MAX_FINALART_PER_PAGE}枚あるので戻せません。いらない絵を削除してから戻してください。`);
      }
    }
    await tx.objectStore(item.store).put(item.record);
  } else if (item.store === 'episodes') {
    const r = item.record as { episode: { id: string }; proposals: unknown[]; adoptions: unknown[]; manuscripts?: unknown[]; charRefs?: unknown[] };
    if (await tx.objectStore('episodes').get(r.episode.id)) throw new Error('同じIDの話がすでにあります。');
    await tx.objectStore('episodes').put(r.episode);
    for (const p of r.proposals) await tx.objectStore('candidates').put(p);
    for (const a of r.adoptions) await tx.objectStore('adoptions').put(a);
    for (const m of r.manuscripts ?? []) await tx.objectStore('manuscripts').put(m);
    for (const c of r.charRefs ?? []) await tx.objectStore('charRefs').put(c);
  } else throw new Error('この種類の復元はまだ対応していません。');
  await tx.objectStore('trash').delete(id);
  await tx.done;
}

/** 完全削除（画面側で本人の確認を取ってから呼ぶ） */
export async function purgeTrash(id: string): Promise<void> {
  await (await db()).delete('trash', id);
}

// ---------- ホーム用の集計 ----------
export interface WorkSummary {
  work: Work;
  episodes: number;
  considering: number; // 検討中の案の数
  undecidedSlots: number; // 採用が決まっていない枠（ストーリー＋ページ×2）
  /** 採用待ちの内訳（ストーリー・テキストネーム・画像ネーム） */
  waiting: { story: number; textname: number; imagename: number };
  totalSlots: number;
}

export interface Dashboard {
  works: Work[];
  summaries: WorkSummary[];
  byStatus: Record<WorkStatus, number>;
  openIssues: number;
  considering: number;
  nextActions: { key: string; workId: string; title: string; text: string; href: string }[];
  openByWork: { workId: string; title: string; count: number }[];
  trashCount: number;
  charSnapshotAt: string | null;
  lastBackupAt: string | null;
  inboxPending: number;
}

export async function loadDashboard(): Promise<Dashboard> {
  const d = await db();
  const inboxPending = ((await d.getAll('sources')) as Parameters<typeof needsAction>[0][]).filter(needsAction).length;
  const [works, decisions, episodes, proposals, trashCount, snaps] = await Promise.all([
    listWorks(),
    d.getAll('decisions') as Promise<Decision[]>,
    d.getAll('episodes') as Promise<Episode[]>,
    d.getAll('candidates') as Promise<Proposal[]>,
    d.count('trash'),
    d.getAll('charSnapshots') as Promise<{ exportedAt: string; kind: string }[]>,
  ]);
  const byStatus: Record<WorkStatus, number> = { idea: 0, active: 0, paused: 0, done: 0 };
  for (const w of works) byStatus[w.status]++;
  const order: WorkStatus[] = ['active', 'idea', 'paused', 'done'];
  const liveWork = new Set(works.map((w) => w.id));
  const liveDecisions = decisions.filter((x) => liveWork.has(x.workId));
  const nextActions = works
    .filter((w) => w.status !== 'done')
    .sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status))
    .flatMap((w) => {
      const out: Dashboard['nextActions'] = [];
      if (w.nextAction.trim()) out.push({ key: `w-${w.id}`, workId: w.id, title: w.title, text: w.nextAction, href: `/works/${w.id}` });
      // 決定事項の「次の作業」から一番上（いちばん古い）1件
      const top = liveDecisions.filter((x) => x.workId === w.id && x.status === 'next').sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
      if (top) out.push({ key: `d-${top.id}`, workId: w.id, title: `${w.title}・決定事項`, text: top.text, href: `/works/${w.id}/decisions` });
      return out;
    });
  const openByWork = works
    .map((w) => ({ workId: w.id, title: w.title, count: liveDecisions.filter((x) => x.workId === w.id && x.status === 'open').length }))
    .filter((x) => x.count > 0);
  const liveEp = new Set(episodes.map((e) => e.id));
  const live = proposals.filter((p) => liveEp.has(p.episodeId));
  const summaries = works.map((w) => {
    const eps = episodes.filter((e) => e.workId === w.id);
    const ps = live.filter((p) => p.workId === w.id);
    const adoptedSlots = new Set(ps.filter((p) => p.status === 'adopted').map((p) => slotKey(p.episodeId, p.kind, p.page)));
    for (const e of eps) for (const k of Object.keys(e.official ?? {})) adoptedSlots.add(`${e.id}|${k}`);
    const totalSlots = eps.reduce((n, e) => n + 1 + e.pageCount * 2, 0);
    // 枠ごとに数える（完成原稿の採用や、ページ数を減らす前の採用は数に入れない）
    const waiting = { story: 0, textname: 0, imagename: 0 };
    for (const e of eps) {
      if (!adoptedSlots.has(slotKey(e.id, 'story', null))) waiting.story++;
      for (let pg = 1; pg <= e.pageCount; pg++) {
        if (!adoptedSlots.has(slotKey(e.id, 'textname', pg))) waiting.textname++;
        if (!adoptedSlots.has(slotKey(e.id, 'imagename', pg))) waiting.imagename++;
      }
    }
    return {
      work: w,
      episodes: eps.length,
      considering: ps.filter((p) => p.status === 'considering').length,
      undecidedSlots: waiting.story + waiting.textname + waiting.imagename,
      waiting,
      totalSlots,
    };
  });
  const latest = snaps.filter((s) => s.kind === 'full').map((s) => s.exportedAt).sort().pop() ?? null;
  return {
    works,
    summaries,
    byStatus,
    openIssues: liveDecisions.filter((x) => x.status === 'open').length,
    openByWork,
    considering: summaries.reduce((n, s) => n + s.considering, 0),
    nextActions,
    trashCount,
    charSnapshotAt: latest,
    inboxPending,
    lastBackupAt: ((await d.get('meta', 'lastBackupAt')) as { value: string } | undefined)?.value ?? null,
  };
}

export const slotKey = (episodeId: string, kind: string, page: number | null) => `${episodeId}|${kind}|${page ?? 'story'}`;

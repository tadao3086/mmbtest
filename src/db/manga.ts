import { stripReplyHeaders } from '../lib/intake';
import { toStoredImage, type StoredImage } from '../lib/storedImage';
// 話・案（ストーリー／テキストネーム／画像ネーム）・採用の読み書き
import { db, newId, now } from './db';
import { MAX_FINALART_PER_PAGE, hasTextVersions, type Adoption, type Chapter, type Episode, type Proposal, type ProposalKind, type ProposalStatus, type TrashItem, type Work } from './types';
import { KIND_LABEL } from './types';
import type { Manuscript } from './types';
import { addVersionInTx, slot } from './official';

const MAX_PAGES = 200;
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

// ---------- 話 ----------
export async function listEpisodes(workId: string): Promise<Episode[]> {
  const all = (await (await db()).getAllFromIndex('episodes', 'workId', workId)) as Episode[];
  return all.sort((a, b) => a.number - b.number);
}

export async function getEpisode(id: string): Promise<Episode | undefined> {
  return (await (await db()).get('episodes', id)) as Episode | undefined;
}

export async function createEpisode(workId: string, input: { title?: string; pageCount: number; number?: number }): Promise<Episode> {
  const d = await db();
  const tx = d.transaction(['works', 'episodes'], 'readwrite');
  const w = (await tx.objectStore('works').get(workId)) as Work | undefined;
  if (!w) throw new Error('作品が見つかりません。');
  checkPages(input.pageCount);
  const eps = (await tx.objectStore('episodes').index('workId').getAll(workId)) as Episode[];
  const number = input.number ?? (eps.reduce((m, e) => Math.max(m, e.number), 0) + 1);
  if (!Number.isInteger(number) || number < 0) throw new Error('話数は0以上の整数にしてください。');
  if (eps.some((e) => e.number === number)) throw new Error(`第${number}話はすでにあります。`);
  const ep: Episode = { id: newId('ep'), workId, number, title: (input.title ?? '').trim(), pageCount: input.pageCount, createdAt: now(), updatedAt: now() };
  await tx.objectStore('episodes').add(ep);
  await tx.objectStore('works').put({ ...w, updatedAt: now() });
  await tx.done;
  return ep;
}

function checkPages(n: number) {
  if (!Number.isInteger(n) || n < 1 || n > MAX_PAGES) throw new Error(`ページ数は1〜${MAX_PAGES}にしてください。`);
}

export async function updateEpisode(
  id: string,
  patch: Partial<Pick<Episode, 'title' | 'pageCount' | 'number' | 'chapterId' | 'synopsis' | 'climax'>> & { flowImage?: StoredImage | null },
): Promise<Episode> {
  const d = await db();
  const tx = d.transaction(['episodes', 'candidates', 'chapters', 'manuscripts'], 'readwrite');
  const cur = (await tx.objectStore('episodes').get(id)) as Episode | undefined;
  if (!cur) throw new Error('話が見つかりません。');
  if (patch.chapterId) {
    const ch = (await tx.objectStore('chapters').get(patch.chapterId)) as Chapter | undefined;
    if (!ch || ch.workId !== cur.workId) throw new Error('その章は見つかりません。');
  }
  if (patch.pageCount !== undefined) {
    checkPages(patch.pageCount);
    if (patch.pageCount < cur.pageCount) {
      const ps = (await tx.objectStore('candidates').index('episodeId').getAll(id)) as Proposal[];
      const ms = (await tx.objectStore('manuscripts').index('episodeId').getAll(id)) as Manuscript[];
      const over = [...ps, ...ms].filter((p) => p.page !== null && p.page > patch.pageCount!);
      if (over.length) {
        const pages = [...new Set(over.map((p) => p.page))].sort((a, b) => a! - b!).join('・');
        throw new Error(`${pages}ページに案や正式版があるため、ページ数を減らせません。`);
      }
    }
  }
  if (patch.number !== undefined) {
    if (!Number.isInteger(patch.number) || patch.number < 0) throw new Error('話数は0以上の整数にしてください。');
    const eps = (await tx.objectStore('episodes').index('workId').getAll(cur.workId)) as Episode[];
    if (eps.some((e) => e.id !== id && e.number === patch.number)) throw new Error(`第${patch.number}話はすでにあります。`);
  }
  const { flowImage, ...rest } = patch;
  const next: Episode = { ...cur, ...rest, title: (patch.title ?? cur.title).trim(), updatedAt: now() };
  if (patch.synopsis !== undefined) next.synopsis = patch.synopsis.trim();
  if (flowImage === null) delete next.flowImage;
  else if (flowImage) next.flowImage = flowImage;
  await tx.objectStore('episodes').put(next);
  await tx.done;
  return next;
}

/** 話を一時保管へ（その話の案・採用記録もまとめて） */
export async function trashEpisode(id: string): Promise<void> {
  const d = await db();
  const tx = d.transaction(['episodes', 'candidates', 'adoptions', 'manuscripts', 'charRefs', 'trash'], 'readwrite');
  const ep = (await tx.objectStore('episodes').get(id)) as Episode | undefined;
  if (!ep) throw new Error('話が見つかりません。');
  const proposals = await tx.objectStore('candidates').index('episodeId').getAll(id);
  const adoptions = await tx.objectStore('adoptions').index('episodeId').getAll(id);
  const manuscripts = await tx.objectStore('manuscripts').index('episodeId').getAll(id);
  const charRefs = ((await tx.objectStore('charRefs').index('workId').getAll(ep.workId)) as { id: string; episodeId: string | null }[]).filter((r) => r.episodeId === id);
  const item: TrashItem = { id: ep.id, store: 'episodes', label: `第${ep.number}話${ep.title ? ' ' + ep.title : ''}`, deletedAt: now(), record: { episode: ep, proposals, adoptions, manuscripts, charRefs } };
  await tx.objectStore('trash').put(item);
  for (const p of proposals) await tx.objectStore('candidates').delete(p.id);
  for (const a of adoptions) await tx.objectStore('adoptions').delete(a.id);
  for (const m of manuscripts) await tx.objectStore('manuscripts').delete(m.id);
  for (const r of charRefs) await tx.objectStore('charRefs').delete(r.id);
  await tx.objectStore('episodes').delete(id);
  await tx.done;
}

// ---------- 章（任意） ----------
export async function listChapters(workId: string): Promise<Chapter[]> {
  const all = (await (await db()).getAllFromIndex('chapters', 'workId', workId)) as Chapter[];
  return all.sort((a, b) => a.order - b.order);
}

export async function createChapter(workId: string, title: string): Promise<Chapter> {
  const t = title.trim();
  if (!t) throw new Error('章の名前を入れてください。');
  const d = await db();
  const tx = d.transaction(['works', 'chapters'], 'readwrite');
  if (!(await tx.objectStore('works').get(workId))) throw new Error('作品が見つかりません。');
  const chs = (await tx.objectStore('chapters').index('workId').getAll(workId)) as Chapter[];
  const ch: Chapter = { id: newId('ch'), workId, title: t, order: chs.reduce((m, c) => Math.max(m, c.order), 0) + 1, createdAt: now(), updatedAt: now() };
  await tx.objectStore('chapters').add(ch);
  await tx.done;
  return ch;
}

export async function renameChapter(id: string, title: string): Promise<Chapter> {
  const t = title.trim();
  if (!t) throw new Error('章の名前は空にできません。');
  const d = await db();
  const cur = (await d.get('chapters', id)) as Chapter | undefined;
  if (!cur) throw new Error('章が見つかりません。');
  const next = { ...cur, title: t, updatedAt: now() };
  await d.put('chapters', next);
  return next;
}

/** 章の順番を1つ上（-1）か下（+1）へ */
export async function moveChapter(id: string, dir: -1 | 1): Promise<void> {
  const d = await db();
  const tx = d.transaction('chapters', 'readwrite');
  const cur = (await tx.store.get(id)) as Chapter | undefined;
  if (!cur) throw new Error('章が見つかりません。');
  const list = ((await tx.store.index('workId').getAll(cur.workId)) as Chapter[]).sort((a, b) => a.order - b.order);
  const i = list.findIndex((c) => c.id === id);
  const j = i + dir;
  if (j < 0 || j >= list.length) return tx.done;
  [list[i], list[j]] = [list[j], list[i]];
  for (let k = 0; k < list.length; k++) if (list[k].order !== k + 1) await tx.store.put({ ...list[k], order: k + 1, updatedAt: now() });
  await tx.done;
}

/** 章を一時保管へ。話は消さず、そのまま「章なし」に並ぶ（章を元に戻せば、また章の中に並ぶ） */
export async function trashChapter(id: string): Promise<void> {
  const d = await db();
  const tx = d.transaction(['chapters', 'trash'], 'readwrite');
  const ch = (await tx.objectStore('chapters').get(id)) as Chapter | undefined;
  if (!ch) throw new Error('章が見つかりません。');
  const item: TrashItem = { id: ch.id, store: 'chapters', label: `章「${ch.title}」`, deletedAt: now(), record: ch };
  await tx.objectStore('trash').put(item);
  await tx.objectStore('chapters').delete(id);
  await tx.done;
}

// ---------- 案 ----------
export async function listProposals(episodeId: string): Promise<Proposal[]> {
  const all = (await (await db()).getAllFromIndex('candidates', 'episodeId', episodeId)) as Proposal[];
  return all.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function listWorkProposals(workId: string): Promise<Proposal[]> {
  return (await (await db()).getAllFromIndex('candidates', 'workId', workId)) as Proposal[];
}

export interface NewProposal {
  kind: ProposalKind;
  page: number | null;
  ai: string;
  content: string;
  image?: Blob;
  memo?: string;
}

export async function addProposal(episodeId: string, input: NewProposal): Promise<Proposal> {
  const ai = input.ai.trim();
  if (!ai) throw new Error('どのAIの案か選んでください。');
  if (input.kind === 'story' && input.page !== null) throw new Error('ストーリーは話ごとの案です。');
  if (input.kind !== 'story' && input.page === null) throw new Error('ページを指定してください。');
  if (input.kind === 'finalart') {
    if (!input.image) throw new Error('完成原稿の絵を選んでください。');
    if (input.image.size > MAX_IMAGE_BYTES) throw new Error('画像が大きすぎます（20MBまで）。');
    if (!input.image.type.startsWith('image/')) throw new Error('画像ファイルを選んでください。');
  } else if (input.kind === 'imagename') {
    if (!input.image && !input.content.trim()) throw new Error('画像生成に使ったプロンプトを貼り付けてください。');
    if (input.image && input.image.size > MAX_IMAGE_BYTES) throw new Error('画像が大きすぎます（20MBまで）。');
    if (input.image && !input.image.type.startsWith('image/')) throw new Error('画像ファイルを選んでください。');
  } else if (!input.content.trim()) throw new Error(`${KIND_LABEL[input.kind]}の本文を貼り付けてください。`);
  // 画像は保存の前に元のデータに直す（トランザクションの中では待てないので、ここで）
  const image = input.image ? await toStoredImage(input.image) : undefined;
  // AIの返事を見出しごと貼ったときは、振り分けの見出し（--- workId / kind … ---）を本文から外す
  input = { ...input, content: stripReplyHeaders(input.content ?? '') };
  const d = await db();
  const tx = d.transaction(['episodes', 'candidates'], 'readwrite');
  const ep = (await tx.objectStore('episodes').get(episodeId)) as Episode | undefined;
  if (!ep) throw new Error('話が見つかりません。');
  if (input.page !== null && (input.page < 1 || input.page > ep.pageCount)) throw new Error(`ページは1〜${ep.pageCount}で指定してください。`);
  if (input.kind === 'finalart') {
    // 1ページ3枚まで（同じ処理の中で数えるので、続けて押しても超えない）
    const same = ((await tx.objectStore('candidates').index('episodeId').getAll(episodeId)) as Proposal[]).filter((x) => x.kind === 'finalart' && x.page === input.page);
    if (same.length >= MAX_FINALART_PER_PAGE) throw new Error(finalartFullMessage(input.page!));
  }
  const p: Proposal = {
    id: newId('prop'),
    workId: ep.workId,
    episodeId,
    kind: input.kind,
    page: input.page,
    ai,
    content: input.content,
    image,
    memo: (input.memo ?? '').trim(),
    status: 'considering',
    createdAt: now(),
    updatedAt: now(),
  };
  await tx.objectStore('candidates').add(p);
  await tx.done;
  return p;
}

export async function updateProposalMemo(id: string, memo: string): Promise<Proposal> {
  const d = await db();
  const tx = d.transaction('candidates', 'readwrite');
  const cur = (await tx.store.get(id)) as Proposal | undefined;
  if (!cur) throw new Error('案が見つかりません。');
  const next = { ...cur, memo, updatedAt: now() };
  await tx.store.put(next);
  await tx.done;
  return next;
}

/**
 * 状態を変える。採用は「同じ話・種類・ページで1つだけ」。
 * 別の案を採用すると、前の採用案は検討中に戻り、採用記録に残る。1回の処理で行う。
 */
export async function setProposalStatus(id: string, status: ProposalStatus): Promise<Proposal> {
  const d = await db();
  const tx = d.transaction(['candidates', 'adoptions', 'episodes', 'manuscripts'], 'readwrite');
  const cur = (await tx.objectStore('candidates').get(id)) as Proposal | undefined;
  if (!cur) throw new Error('案が見つかりません。');
  let previousId: string | null = null;
  if (status === 'adopted') {
    const siblings = (await tx.objectStore('candidates').index('episodeId').getAll(cur.episodeId)) as Proposal[];
    for (const s of siblings) {
      if (s.id !== id && s.kind === cur.kind && s.page === cur.page && s.status === 'adopted') {
        previousId = s.id;
        await tx.objectStore('candidates').put({ ...s, status: 'considering', adoptedAt: undefined, updatedAt: now() });
      }
    }
  }
  const next: Proposal = { ...cur, status, adoptedAt: status === 'adopted' ? now() : undefined, updatedAt: now() };
  await tx.objectStore('candidates').put(next);
  const ep = (await tx.objectStore('episodes').get(cur.episodeId)) as Episode | undefined;
  if (status === 'adopted') {
    const a: Adoption & { workId: string } = { id: newId('adopt'), workId: cur.workId, episodeId: cur.episodeId, kind: cur.kind, page: cur.page, proposalId: id, previousId, at: now() };
    await tx.objectStore('adoptions').add(a);
    // 採用した案の中身を写して、正式版の新しい版にする（完成原稿は絵そのものが成果物なので、文章の版は作らない）
    if (ep && hasTextVersions(cur.kind)) await addVersionInTx(tx, ep, cur.kind, cur.page, cur.content, 'adopt', { proposalId: id, ai: cur.ai });
  } else if (cur.status === 'adopted' && ep?.official) {
    // 採用をやめた案が、いまの正式版の元なら、正式版の印を外す（版の履歴は残る）
    const key = slot(cur.kind, cur.page);
    const msId = ep.official[key];
    const ms = msId ? ((await tx.objectStore('manuscripts').get(msId)) as Manuscript | undefined) : undefined;
    if (ms && ms.sourceProposalId === id) {
      const official = { ...ep.official };
      delete official[key];
      await tx.objectStore('episodes').put({ ...ep, official, updatedAt: now() });
    }
  }
  await tx.done;
  return next;
}

export async function listAdoptions(episodeId: string): Promise<Adoption[]> {
  const all = (await (await db()).getAllFromIndex('adoptions', 'episodeId', episodeId)) as Adoption[];
  return all.sort((a, b) => b.at.localeCompare(a.at));
}

/** 案を一時保管へ */
export async function trashProposal(id: string): Promise<void> {
  const d = await db();
  const tx = d.transaction(['candidates', 'trash'], 'readwrite');
  const p = (await tx.objectStore('candidates').get(id)) as Proposal | undefined;
  if (!p) throw new Error('案が見つかりません。');
  const where = p.page === null ? '' : `${p.page}p `;
  const item: TrashItem = { id: p.id, store: 'candidates', label: `${KIND_LABEL[p.kind]} ${where}（${p.ai}）`, deletedAt: now(), record: p };
  await tx.objectStore('trash').put(item);
  await tx.objectStore('candidates').delete(id);
  await tx.done;
}

// ---------- 画面用のまとめ ----------
export interface SlotSummary {
  adopted: Proposal | null;
  considering: number;
  total: number;
  /** 正式版がある（案を採用していなくても、直接書いた正式版があれば true） */
  official: boolean;
}

export function summarize(proposals: Proposal[], kind: ProposalKind, page: number | null, ep?: Episode): SlotSummary {
  const ps = proposals.filter((p) => p.kind === kind && p.page === page);
  const adopted = ps.find((p) => p.status === 'adopted') ?? null;
  return {
    adopted,
    considering: ps.filter((p) => p.status === 'considering').length,
    total: ps.length,
    official: !!ep?.official?.[slot(kind, page)] || !!adopted,
  };
}

export function finalartFullMessage(page: number): string {
  return `${page}ページの完成原稿は${MAX_FINALART_PER_PAGE}枚までです。いらない絵を削除してから登録してください。`;
}

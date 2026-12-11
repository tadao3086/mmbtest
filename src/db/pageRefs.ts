// ページごとの作画用の参考画像（図解・資料など）。端末の中だけに保存し、バックアップに入る（AIとの直接連携には送らない）
import { db, newId, now } from './db';
import { MAX_IMAGE_BYTES } from './manga';
import type { Episode, PageRef } from './types';
import { toStoredImage } from '../lib/storedImage';

/** 1ページに登録できる参考画像の数 */
export const MAX_PAGE_REFS = 10;

export async function listPageRefs(episodeId: string, page: number): Promise<PageRef[]> {
  const all = (await (await db()).getAllFromIndex('pageRefs', 'episodeId', episodeId)) as PageRef[];
  return all.filter((r) => r.page === page).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function addPageRef(episodeId: string, page: number, image: Blob, memo = ''): Promise<PageRef> {
  const d = await db();
  const ep = (await d.get('episodes', episodeId)) as Episode | undefined;
  if (!ep) throw new Error('話が見つかりません。');
  if (!image.type.startsWith('image/')) throw new Error('画像のファイルを選んでください。');
  if (image.size > MAX_IMAGE_BYTES) throw new Error('画像が大きすぎます（20MBまで）。');
  const cur = await listPageRefs(episodeId, page);
  if (cur.length >= MAX_PAGE_REFS) throw new Error(`参考画像は1ページ${MAX_PAGE_REFS}枚までです。いらない画像を削除してください。`);
  // 並び順（参考1・参考2…）が入れた順になるよう、同じ時刻なら1ミリ秒ずらす
  let at = now();
  const last = cur[cur.length - 1]?.createdAt;
  if (last && at <= last) at = new Date(new Date(last).getTime() + 1).toISOString();
  const r: PageRef = { id: newId('pref'), workId: ep.workId, episodeId, page, image: await toStoredImage(image), memo: memo.trim(), createdAt: at };
  await d.put('pageRefs', r);
  return r;
}

export async function updatePageRefMemo(id: string, memo: string): Promise<void> {
  const d = await db();
  const r = (await d.get('pageRefs', id)) as PageRef | undefined;
  if (!r) throw new Error('参考画像が見つかりません。');
  await d.put('pageRefs', { ...r, memo: memo.trim() });
}

export async function deletePageRef(id: string): Promise<void> {
  await (await db()).delete('pageRefs', id);
}

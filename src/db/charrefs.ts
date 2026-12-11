// キャラクター参照（作品・話 → CHARACTER BASE のキャラID）
import { db, newId, now } from './db';
import type { CharRef, Episode, TrashItem, Work } from './types';
import type { CbSnapshot } from './charbase';

export async function listCharRefs(workId: string): Promise<CharRef[]> {
  const all = (await (await db()).getAllFromIndex('charRefs', 'workId', workId)) as CharRef[];
  return all.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export interface NewCharRef {
  characterId: string;
  variantId?: string | null;
  worldId?: string | null;
  role?: string;
  note?: string;
}

/** 結ぶ。同じ作品（話）に、同じキャラ・同じ派生・同じ世界線は1つだけ */
export async function addCharRef(workId: string, episodeId: string | null, snap: CbSnapshot, input: NewCharRef): Promise<CharRef> {
  const c = snap.characters.find((x) => x.id === input.characterId);
  if (!c) throw new Error('そのキャラは CHARACTER BASE の写しにありません。');
  const variantId = input.variantId || null;
  const worldId = input.worldId || null;
  if (variantId && !snap.variants.some((v) => v.id === variantId && v.characterId === c.id)) throw new Error('その派生デザインはこのキャラのものではありません。');
  if (worldId && !snap.worlds.some((w) => w.id === worldId)) throw new Error('その世界線は見つかりません。');
  const d = await db();
  const tx = d.transaction(['works', 'episodes', 'charRefs'], 'readwrite');
  if (!((await tx.objectStore('works').get(workId)) as Work | undefined)) throw new Error('作品が見つかりません。');
  if (episodeId) {
    const ep = (await tx.objectStore('episodes').get(episodeId)) as Episode | undefined;
    if (!ep || ep.workId !== workId) throw new Error('話が見つかりません。');
  }
  const same = ((await tx.objectStore('charRefs').index('workId').getAll(workId)) as CharRef[]).find(
    (r) => r.episodeId === episodeId && r.characterId === c.id && r.variantId === variantId && r.worldId === worldId,
  );
  if (same) throw new Error(`${c.name}はすでに入っています。`);
  const ref: CharRef = {
    id: newId('cref'),
    workId,
    episodeId,
    characterId: c.id,
    variantId,
    worldId,
    role: (input.role ?? '').trim(),
    note: (input.note ?? '').trim(),
    nameAtLink: c.name,
    snapshotExportedAt: snap.exportedAt,
    createdAt: now(),
    updatedAt: now(),
  };
  await tx.objectStore('charRefs').add(ref);
  await tx.done;
  return ref;
}

export async function updateCharRef(id: string, patch: Partial<Pick<CharRef, 'role' | 'note'>>): Promise<CharRef> {
  const d = await db();
  const cur = (await d.get('charRefs', id)) as CharRef | undefined;
  if (!cur) throw new Error('見つかりません。');
  const next = { ...cur, ...patch, updatedAt: now() };
  await d.put('charRefs', next);
  return next;
}

/** 外す（一時保管へ）。CHARACTER BASE のキャラそのものには何もしない */
export async function trashCharRef(id: string, label: string): Promise<void> {
  const d = await db();
  const tx = d.transaction(['charRefs', 'trash'], 'readwrite');
  const r = (await tx.objectStore('charRefs').get(id)) as CharRef | undefined;
  if (!r) throw new Error('見つかりません。');
  const item: TrashItem = { id: r.id, store: 'charRefs', label: `登場キャラ「${label}」`, deletedAt: now(), record: r };
  await tx.objectStore('trash').put(item);
  await tx.objectStore('charRefs').delete(id);
  await tx.done;
}

export type RefState = 'ok' | 'cbTrash' | 'missing' | 'noSnapshot';
export interface ResolvedRef {
  ref: CharRef;
  name: string;
  variantName: string | null;
  worldName: string | null;
  state: RefState;
}

/** IDから、いまの写しでの名前と状態を引く。見つからなくても結んだときの名前で表示する */
export function resolveRef(ref: CharRef, snap: CbSnapshot | null): ResolvedRef {
  if (!snap) return { ref, name: ref.nameAtLink, variantName: null, worldName: null, state: 'noSnapshot' };
  const c = snap.characters.find((x) => x.id === ref.characterId);
  const v = ref.variantId ? snap.variants.find((x) => x.id === ref.variantId) : null;
  const w = ref.worldId ? snap.worlds.find((x) => x.id === ref.worldId) : null;
  return {
    ref,
    name: c?.name ?? ref.nameAtLink,
    variantName: ref.variantId ? v?.name || '（見つからない派生）' : null,
    worldName: ref.worldId ? w?.name || '（見つからない世界線）' : null,
    state: !c ? 'missing' : c.deletedAt ? 'cbTrash' : 'ok',
  };
}

/** CHARACTER BASE の作品に登録された登場キャラを、まとめてこの作品に結ぶ（すでにいるキャラは飛ばす） */
export async function importCastFromCbWork(workId: string, snap: CbSnapshot, cbWorkId: string): Promise<{ added: number; skipped: number }> {
  const cast = snap.workCharacters.filter((x) => x.workId === cbWorkId);
  let added = 0;
  let skipped = 0;
  for (const wc of cast) {
    try {
      await addCharRef(workId, null, snap, { characterId: wc.characterId, role: wc.role });
      added++;
    } catch {
      skipped++;
    }
  }
  return { added, skipped };
}

/** そのキャラ参照で使う設定（基本設定に、世界線・派生の設定を上書き）。空の値は除く */
export function refSettings(ref: Pick<CharRef, 'characterId' | 'variantId' | 'worldId'>, snap: CbSnapshot | null) {
  if (!snap) return [];
  const all = snap.settings.filter((s) => s.characterId === ref.characterId && s.value.trim());
  const pick = new Map<string, (typeof all)[number]>();
  for (const s of all.filter((s) => !s.variantId && !s.worldId)) pick.set(s.fieldKey, s);
  for (const s of all.filter((s) => s.worldId && s.worldId === ref.worldId && !s.variantId)) pick.set(s.fieldKey, s);
  for (const s of all.filter((s) => s.variantId && s.variantId === ref.variantId)) pick.set(s.fieldKey, s);
  return [...pick.values()];
}

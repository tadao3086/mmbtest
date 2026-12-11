// 起動時に1回：前の形式（Blob のまま）で保存した案の画像を、元のデータ（StoredImage）に移し替える。
// iPhone ではすでに読めなくなっている Blob もあるので、読めなかったものは画像を外し「読めなくなっていた」印を付ける
// （案の文章・メモ・採用はそのまま残る）。
import { db, now } from './db';
import { toStoredImage } from '../lib/storedImage';
import type { Proposal, TrashItem } from './types';

export async function migrateStoredImages(): Promise<{ moved: number; lost: number }> {
  const d = await db();
  const [cands, trash] = await Promise.all([d.getAll('candidates') as Promise<Proposal[]>, d.getAll('trash') as Promise<TrashItem[]>]);
  let moved = 0;
  let lost = 0;
  const fix = async <T extends { image?: unknown; imageLost?: boolean }>(p: T): Promise<T | null> => {
    if (!(p.image instanceof Blob)) return null;
    try {
      const img = await toStoredImage(p.image);
      if (img.size === 0) throw new Error('empty');
      moved++;
      return { ...p, image: img };
    } catch {
      lost++;
      const { image: _drop, ...rest } = p;
      return { ...(rest as T), imageLost: true };
    }
  };
  const putC: Proposal[] = [];
  for (const p of cands) {
    const f = await fix(p);
    if (f) putC.push({ ...f, updatedAt: f.updatedAt ?? now() });
  }
  const putT: TrashItem[] = [];
  for (const t of trash) {
    const rec = t.record as { image?: unknown };
    if (!rec || !(rec.image instanceof Blob)) continue;
    const f = await fix(rec);
    if (f) putT.push({ ...t, record: f } as TrashItem);
  }
  if (putC.length || putT.length) {
    const tx = d.transaction(['candidates', 'trash'], 'readwrite');
    for (const p of putC) await tx.objectStore('candidates').put(p);
    for (const t of putT) await tx.objectStore('trash').put(t);
    await tx.done;
  }
  return { moved, lost };
}

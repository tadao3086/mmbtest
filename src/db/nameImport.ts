// MANGA BLOCKINGから取り込む：各ページの画像ネームに「検討中の案」として入れる（採用は本人が1ページずつ）
import { addProposal, getEpisode, listProposals } from './manga';
import type { ReturnFile } from '../lib/nameReturn';

export const NAMETOOL_AI = 'MANGA BLOCKING';
/** 改名前（0.35 まで）に取り込んだ案に入っている名前。二重取り込みの確認では同じものとして扱う */
export const NAMETOOL_AI_OLD = '漫画制作支援ツール';

export interface ImportPlanRow {
  page: number;
  action: 'add' | 'skip-out' | 'skip-same';
}

/** 取り込む前の確認：この話にないページ・同じものが入っているページは入れない */
export async function planNameImport(episodeId: string, f: ReturnFile): Promise<ImportPlanRow[]> {
  const ep = await getEpisode(episodeId);
  if (!ep) throw new Error('この話が見つかりません。');
  const existing = (await listProposals(episodeId)).filter((p) => p.kind === 'imagename' && (p.ai === NAMETOOL_AI || p.ai === NAMETOOL_AI_OLD));
  return f.pages.map((p) => {
    if (p.page > ep.pageCount) return { page: p.page, action: 'skip-out' };
    const same = existing.some((x) => x.page === p.page && x.content === p.text && x.image?.size === p.image.size);
    return { page: p.page, action: same ? 'skip-same' : 'add' };
  });
}

export async function importNameReturn(episodeId: string, f: ReturnFile): Promise<{ added: number; skipped: number }> {
  const plan = await planNameImport(episodeId, f);
  let added = 0;
  for (const row of plan) {
    if (row.action !== 'add') continue;
    const p = f.pages.find((x) => x.page === row.page)!;
    await addProposal(episodeId, {
      kind: 'imagename',
      page: p.page,
      ai: NAMETOOL_AI,
      content: p.text,
      image: p.image,
      memo: f.projectName ? `MANGA BLOCKINGから取り込み（${f.projectName}）` : 'MANGA BLOCKINGから取り込み',
    });
    added++;
  }
  return { added, skipped: plan.length - added };
}

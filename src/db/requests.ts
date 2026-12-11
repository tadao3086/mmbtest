// 制作依頼：引き継ぎ資料を組み立て、送った（コピー・保存した）文と参照した版を残す
import { db, newId, now } from './db';
import { buildHandoff, type HandoffData } from '../lib/handoff';
import { composeHandoff } from '../lib/bundle';
import { buildBundle } from './bundle';
import { CHECK_INSTRUCTION } from './check';
import { KIND_LABEL, type Episode, type InboxItem, type Manuscript, type ProductionRequest, type Proposal, type ProposalKind, type RequestPurpose, type TrashItem, type Work } from './types';

const DEFAULT_INSTRUCTION: Record<RequestPurpose, (ep: number | null, page: number | null) => string> = {
  story: (ep) => `第${ep}話のストーリー（あらすじと場面の流れ）を考えてください。`,
  textname: (ep, page) => `第${ep}話 ${page}ページのテキストネーム（コマ割り・セリフ・ト書き）を考えてください。`,
  imagename: (ep, page) => `第${ep}話 ${page}ページの画像ネームを作るための、画像生成のプロンプトを書いてください。`,
  free: () => '',
  check: () => CHECK_INSTRUCTION,
  namedraft: (ep) => `第${ep}話の全ページの正式版テキストネームから、MANGA BLOCKINGで読み込める画像ネームの下書き（設計メモ）を作ってください。`,
};

export async function listRequests(): Promise<ProductionRequest[]> {
  const all = (await (await db()).getAll('requests')) as ProductionRequest[];
  return all.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getRequest(id: string): Promise<ProductionRequest | undefined> {
  return (await (await db()).get('requests', id)) as ProductionRequest | undefined;
}

export interface NewRequest {
  workId: string;
  episodeId?: string | null;
  page?: number | null;
  purpose: RequestPurpose;
  ai?: string;
  instruction?: string;
}

async function checkTarget(i: { workId: string; episodeId?: string | null; page?: number | null; purpose: RequestPurpose }) {
  const d = await db();
  if (!(await d.get('works', i.workId))) throw new Error('作品を選んでください。');
  let ep: Episode | undefined;
  if (i.episodeId) {
    ep = (await d.get('episodes', i.episodeId)) as Episode | undefined;
    if (!ep || ep.workId !== i.workId) throw new Error('この作品の話ではありません。');
  }
  const loose = i.purpose === 'free' || i.purpose === 'check'; // 作品全体でも頼める
  if (!loose && !ep) throw new Error('どの話の依頼か選んでください。');
  const needPage = i.purpose === 'textname' || i.purpose === 'imagename';
  if (needPage && !i.page) throw new Error('どのページの依頼か選んでください。');
  if (i.page && ep && (i.page < 1 || i.page > ep.pageCount)) throw new Error(`ページは1〜${ep.pageCount}で選んでください。`);
  return { ep, page: needPage || (i.purpose === 'free' && ep) ? (i.page ?? null) : null };
}

export async function createRequest(i: NewRequest): Promise<ProductionRequest> {
  const { ep, page } = await checkTarget(i);
  const t = now();
  const r: ProductionRequest = {
    id: newId('req'),
    workId: i.workId,
    episodeId: ep?.id ?? null,
    page,
    purpose: i.purpose,
    ai: i.ai?.trim() ?? '',
    instruction: i.instruction?.trim() || DEFAULT_INSTRUCTION[i.purpose](ep?.number ?? null, page),
    sections: {},
    ruleChoice: {},
    editedText: null,
    status: 'draft',
    sentAt: null,
    sentText: null,
    refVersions: [],
    createdAt: t,
    updatedAt: t,
  };
  await (await db()).add('requests', r);
  return r;
}

export async function updateRequest(id: string, patch: Partial<Pick<ProductionRequest, 'ai' | 'instruction' | 'sections' | 'ruleChoice' | 'editedText'>>): Promise<ProductionRequest> {
  const d = await db();
  const cur = (await d.get('requests', id)) as ProductionRequest | undefined;
  if (!cur) throw new Error('依頼が見つかりません。');
  const next: ProductionRequest = { ...cur, ...patch, updatedAt: now() };
  await d.put('requests', next);
  return next;
}

/** 送った（コピー・保存した）ことを記録する。何度送っても、最後に送った文と参照版を残す */
export async function markSent(id: string, text: string, refVersions: ProductionRequest['refVersions']): Promise<ProductionRequest> {
  const d = await db();
  const cur = (await d.get('requests', id)) as ProductionRequest | undefined;
  if (!cur) throw new Error('依頼が見つかりません。');
  const t = now();
  const next: ProductionRequest = { ...cur, status: 'sent', sentAt: t, sentText: text, refVersions, updatedAt: t };
  await d.put('requests', next);
  return next;
}

export async function trashRequest(id: string): Promise<void> {
  const d = await db();
  const tx = d.transaction(['requests', 'trash'], 'readwrite');
  const cur = (await tx.objectStore('requests').get(id)) as ProductionRequest | undefined;
  if (!cur) throw new Error('依頼が見つかりません。');
  const item: TrashItem = { id, store: 'requests', label: `AIへの制作依頼「${cur.instruction.slice(0, 20)}」`, deletedAt: now(), record: cur };
  await tx.objectStore('trash').put(item);
  await tx.objectStore('requests').delete(id);
  await tx.done;
}

/** 引き継ぎ資料の材料を集める（いまの正式版・キャラの写し・ルール・伏線など） */
export async function gatherHandoff(r: ProductionRequest): Promise<HandoffData> {
  return composeHandoff(await buildBundle(r.workId), r, 'template');
}

/** いま送る全文（手で直していればそれ、なければ組み立てたもの） */
export function currentText(r: ProductionRequest, data: HandoffData): string {
  return r.editedText ?? buildHandoff(data, r.sections);
}

export function refVersionsOf(data: HandoffData): ProductionRequest['refVersions'] {
  return data.officials.map((o) => ({ slot: o.slot, id: o.id, no: o.no }));
}

export function requestTitle(r: ProductionRequest, work?: Work, ep?: Episode | null): string {
  const kind = r.purpose === 'free' ? 'そのほか' : r.purpose === 'check' ? '整合性の確認' : r.purpose === 'namedraft' ? '画像ネームの下書き' : KIND_LABEL[r.purpose];
  return [work?.title ?? '作品？', ep ? `第${ep.number}話` : '', r.page ? `${r.page}p` : '', kind].filter(Boolean).join(' / ');
}

export interface RequestOutcome {
  proposals: Proposal[]; // この依頼への返事として登録した案
  pending: InboxItem[]; // 届いたが、まだ受信箱で確認待ち
  partialIds: Set<string>; // いまの正式版で「一部採用」になっている案
}

/** 依頼ごとの、届いた案と採用状況 */
export async function requestOutcomes(): Promise<Map<string, RequestOutcome>> {
  const d = await db();
  const [ps, srcs, eps, mss] = await Promise.all([
    d.getAll('candidates') as Promise<Proposal[]>,
    d.getAll('sources') as Promise<InboxItem[]>,
    d.getAll('episodes') as Promise<Episode[]>,
    d.getAll('manuscripts') as Promise<Manuscript[]>,
  ]);
  const msById = new Map(mss.map((m) => [m.id, m]));
  const partialIds = new Set<string>();
  for (const e of eps) for (const id of Object.values(e.official ?? {})) for (const p of msById.get(id)?.partialProposalIds ?? []) partialIds.add(p);
  const out = new Map<string, RequestOutcome>();
  const get = (id: string) => {
    if (!out.has(id)) out.set(id, { proposals: [], pending: [], partialIds });
    return out.get(id)!;
  };
  for (const p of ps) if (p.requestId) get(p.requestId).proposals.push(p);
  for (const s of srcs) if (s.origin === 'inbox' && s.status === 'pending' && s.declared?.requestId) get(s.declared.requestId).pending.push(s);
  return out;
}

/** 送ったときの参照版と、いまの正式版を比べる（送ったあとに正式版が変わったか） */
export async function refStatus(r: ProductionRequest): Promise<{ slot: string; no: number; label: string; currentNo: number | null; changed: boolean }[]> {
  const d = await db();
  const out = [];
  for (const v of r.refVersions) {
    const m = (await d.get('manuscripts', v.id)) as Manuscript | undefined;
    const ep = m ? ((await d.get('episodes', m.episodeId)) as Episode | undefined) : undefined;
    const curId = ep?.official?.[v.slot];
    const cur = curId ? ((await d.get('manuscripts', curId)) as Manuscript | undefined) : undefined;
    const [kind, pg] = v.slot.split('|');
    const label = `${ep ? `第${ep.number}話 ` : ''}${pg !== 'story' ? `${pg}ページの` : ''}${KIND_LABEL[kind as ProposalKind] ?? kind}`;
    out.push({ slot: v.slot, no: v.no, label, currentNo: cur?.no ?? null, changed: curId !== v.id });
  }
  return out;
}

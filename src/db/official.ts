// 正式版と版管理
// ・正式版の印（話の official）と、原稿の履歴（manuscripts）は分けて持つ
// ・採用すると、その案の中身を写した新しい版ができる（出典＝案のID・AI名）
// ・手直しは自動保存。続けて直しているあいだ（30分以内・公開前）は同じ版にまとめ、版が増えすぎないようにする
// ・前の版に戻すときは、その中身を写した新しい版を足す（履歴は消えない）
// ・公開済みにすると、その時点の版は固定。公開後の手直しは「改稿」として新しい版になる
import type { IDBPTransaction } from 'idb';
import { db, newId, now } from './db';
import { hasTextVersions, type Episode, type Manuscript, type ManuscriptReason, type MergedFrom, type Proposal, type ProposalKind } from './types';

export const slot = (kind: ProposalKind, page: number | null) => `${kind}|${page ?? 'story'}`;
const MERGE_MS = 30 * 60 * 1000;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Tx = IDBPTransaction<any, any, 'readwrite'>;

/** 版を1つ足して、正式版の印をその版に付け替える（呼び出し側のトランザクションの中で使う） */
export async function addVersionInTx(
  tx: Tx,
  ep: Episode,
  kind: ProposalKind,
  page: number | null,
  content: string,
  reason: ManuscriptReason,
  source: { proposalId: string | null; ai: string | null },
  extra: Partial<Manuscript> = {},
): Promise<{ ms: Manuscript; ep: Episode }> {
  const all = (await tx.objectStore('manuscripts').index('episodeId').getAll(ep.id)) as Manuscript[];
  const no = all.filter((m) => m.kind === kind && m.page === page).reduce((n, m) => Math.max(n, m.no), 0) + 1;
  const t = now();
  const ms: Manuscript = {
    id: newId('ms'),
    workId: ep.workId,
    episodeId: ep.id,
    kind,
    page,
    no,
    content,
    reason,
    sourceProposalId: source.proposalId,
    sourceAi: source.ai,
    createdAt: t,
    updatedAt: t,
    ...extra,
  };
  await tx.objectStore('manuscripts').add(ms);
  const next: Episode = { ...ep, official: { ...(ep.official ?? {}), [slot(kind, page)]: ms.id }, updatedAt: t };
  await tx.objectStore('episodes').put(next);
  return { ms, ep: next };
}

export interface OfficialView {
  current: Manuscript | null;
  versions: Manuscript[]; // 新しい順
  publishedVersion: Manuscript | null; // 公開した時点の版
  isPublished: boolean;
}

export async function getOfficial(episodeId: string, kind: ProposalKind, page: number | null): Promise<OfficialView> {
  const d = await db();
  const ep = (await d.get('episodes', episodeId)) as Episode | undefined;
  if (!ep) throw new Error('話が見つかりません。');
  const all = ((await d.getAllFromIndex('manuscripts', 'episodeId', episodeId)) as Manuscript[]).filter((m) => m.kind === kind && m.page === page);
  const versions = all.sort((a, b) => b.no - a.no);
  const key = slot(kind, page);
  const curId = ep.official?.[key];
  const pubId = ep.published?.versions?.[key];
  return {
    current: versions.find((m) => m.id === curId) ?? null,
    versions,
    publishedVersion: versions.find((m) => m.id === pubId) ?? null,
    isPublished: !!ep.published,
  };
}

export async function listEpisodeManuscripts(episodeId: string): Promise<Manuscript[]> {
  return (await (await db()).getAllFromIndex('manuscripts', 'episodeId', episodeId)) as Manuscript[];
}

/** 正式版を手直しする（自動保存から呼ぶ）。中身が同じなら何もしない */
export async function saveOfficialEdit(
  episodeId: string,
  kind: ProposalKind,
  page: number | null,
  content: string,
  baseId?: string | null,
): Promise<Manuscript & { conflict?: boolean }> {
  const d = await db();
  const tx = d.transaction(['episodes', 'manuscripts'], 'readwrite');
  const ep = (await tx.objectStore('episodes').get(episodeId)) as Episode | undefined;
  if (!ep) throw new Error('話が見つかりません。');
  if (page !== null && (page < 1 || page > ep.pageCount)) throw new Error('このページはありません。');
  const key = slot(kind, page);
  const cur = ep.official?.[key] ? ((await tx.objectStore('manuscripts').get(ep.official[key])) as Manuscript | undefined) : undefined;
  if (cur && cur.content === content) {
    await tx.done;
    return cur;
  }
  // 書き始めたあとに、別の画面で正式版が変わっていた：上書きでまとめず、新しい版として残す（両方とも履歴に残る）
  if (baseId !== undefined && (cur?.id ?? null) !== baseId) {
    const reason: ManuscriptReason = ep.published ? 'revise' : 'edit';
    const { ms } = await addVersionInTx(tx, ep, kind, page, content, reason, { proposalId: null, ai: '自分' });
    await tx.done;
    return { ...ms, conflict: true };
  }
  const locked = !!cur && !!ep.published && ep.published.versions[key] === cur.id;
  const recent = !!cur && Date.now() - new Date(cur.updatedAt).getTime() < MERGE_MS;
  if (cur && (cur.reason === 'edit' || cur.reason === 'revise') && !locked && recent) {
    const next = { ...cur, content, updatedAt: now() };
    await tx.objectStore('manuscripts').put(next);
    await tx.done;
    return next;
  }
  const reason: ManuscriptReason = ep.published ? 'revise' : 'edit';
  const { ms } = await addVersionInTx(
    tx,
    ep,
    kind,
    page,
    content,
    reason,
    { proposalId: cur?.sourceProposalId ?? null, ai: cur?.sourceAi ?? '自分' },
    cur?.partialProposalIds?.length ? { partialProposalIds: cur.partialProposalIds } : {},
  );
  await tx.done;
  return ms;
}

/**
 * 部分採用（まとめ直し）：まとめた文を新しい版にして正式版にする。
 * 「採用」だった案は「検討中」に戻し、一部を使った案は、この版が正式版のあいだ「一部採用」と表示する。
 */
export async function saveMerged(
  episodeId: string,
  kind: ProposalKind,
  page: number | null,
  content: string,
  opts: { baseManuscriptId: string | null; baseProposalId: string | null; mergedFrom: MergedFrom[] },
): Promise<Manuscript & { conflict?: boolean }> {
  if (!content.trim()) throw new Error('本文が空です。');
  const d = await db();
  const tx = d.transaction(['episodes', 'manuscripts', 'candidates'], 'readwrite');
  const ep = (await tx.objectStore('episodes').get(episodeId)) as Episode | undefined;
  if (!ep) throw new Error('話が見つかりません。');
  if (page !== null && (page < 1 || page > ep.pageCount)) throw new Error('このページはありません。');
  const siblings = ((await tx.objectStore('candidates').index('episodeId').getAll(ep.id)) as Proposal[]).filter((p) => p.kind === kind && p.page === page);
  const ids = new Set(siblings.map((p) => p.id));
  const mergedFrom = opts.mergedFrom
    .map((m) => ({ ...m, lines: m.lines.filter((l) => l.trim()) }))
    .filter((m) => m.lines.length > 0);
  for (const m of mergedFrom) if (!ids.has(m.proposalId)) throw new Error('使った案が見つからないか、このページの案ではありません（別の画面で削除された可能性があります）。');
  const conflict = !!opts.baseManuscriptId && ep.official?.[slot(kind, page)] !== opts.baseManuscriptId;
  let baseManuscriptId = opts.baseManuscriptId;
  let base: Manuscript | undefined;
  if (baseManuscriptId) {
    base = (await tx.objectStore('manuscripts').get(baseManuscriptId)) as Manuscript | undefined;
    if (!base || base.episodeId !== ep.id || base.kind !== kind || base.page !== page) baseManuscriptId = null;
  }
  const partial = new Set<string>(mergedFrom.map((m) => m.proposalId));
  if (opts.baseProposalId && ids.has(opts.baseProposalId)) partial.add(opts.baseProposalId);
  if (base?.sourceProposalId && ids.has(base.sourceProposalId)) partial.add(base.sourceProposalId);
  for (const id of base?.partialProposalIds ?? []) if (ids.has(id)) partial.add(id);
  const ais = [...new Set(siblings.filter((p) => partial.has(p.id)).map((p) => p.ai))];
  const { ms } = await addVersionInTx(
    tx,
    ep,
    kind,
    page,
    content,
    'merge',
    { proposalId: null, ai: ais.length ? `${ais.join('・')}の一部` : '自分' },
    { baseManuscriptId, mergedFrom, partialProposalIds: [...partial] },
  );
  for (const p of siblings) if (p.status === 'adopted') await tx.objectStore('candidates').put({ ...p, status: 'considering', adoptedAt: undefined, updatedAt: now() });
  await tx.done;
  return conflict ? { ...ms, conflict } : ms;
}

/** この正式版のあいだ「一部採用」と表示する案か */
export function isPartial(p: Proposal, current: Manuscript | null | undefined): boolean {
  return p.status === 'considering' && !!current?.partialProposalIds?.includes(p.id);
}

/**
 * 比べた2つから、選んだ行だけを足した文を作る。
 * 基準（a）の行はそのまま残し、相手（b）にだけある行は選んだものだけを、その位置に入れる。
 */
export function mergeLines(a: string, b: string, picked: Set<number>): { text: string; used: string[] } {
  const lines = diffLines(a, b);
  const out: string[] = [];
  const used: string[] = [];
  lines.forEach((l, i) => {
    if (l.type === 'same' || l.type === 'del') out.push(l.text);
    else if (picked.has(i)) {
      out.push(l.text);
      used.push(l.text);
    }
  });
  return { text: out.join('\n'), used };
}

/** 前の版に戻す：その版の中身を写した新しい版を足す。元になった案があれば、その案を「採用」にそろえる */
export async function restoreVersion(manuscriptId: string): Promise<Manuscript> {
  const d = await db();
  const tx = d.transaction(['episodes', 'manuscripts', 'candidates'], 'readwrite');
  const old = (await tx.objectStore('manuscripts').get(manuscriptId)) as Manuscript | undefined;
  if (!old) throw new Error('版が見つかりません。');
  const ep = (await tx.objectStore('episodes').get(old.episodeId)) as Episode | undefined;
  if (!ep) throw new Error('話が見つかりません。');
  const reason: ManuscriptReason = 'restore';
  const { ms } = await addVersionInTx(tx, ep, old.kind, old.page, old.content, reason, { proposalId: old.sourceProposalId, ai: old.sourceAi }, {
    restoredFromNo: old.no,
    ...(old.partialProposalIds?.length ? { partialProposalIds: old.partialProposalIds, mergedFrom: old.mergedFrom, baseManuscriptId: old.baseManuscriptId ?? null } : {}),
  });
  // 案の「採用」の印を、戻した版の元の案にそろえる
  const siblings = ((await tx.objectStore('candidates').index('episodeId').getAll(ep.id)) as Proposal[]).filter((p) => p.kind === old.kind && p.page === old.page);
  for (const p of siblings) {
    const want = p.id === old.sourceProposalId ? 'adopted' : p.status === 'adopted' ? 'considering' : p.status;
    if (want !== p.status) await tx.objectStore('candidates').put({ ...p, status: want, adoptedAt: want === 'adopted' ? now() : undefined, updatedAt: now() });
  }
  await tx.done;
  return ms;
}

/** 公開済みにする：その時点の正式版を固定して記録する */
export async function publishEpisode(episodeId: string): Promise<Episode> {
  const d = await db();
  const ep = (await d.get('episodes', episodeId)) as Episode | undefined;
  if (!ep) throw new Error('話が見つかりません。');
  if (!ep.official || Object.keys(ep.official).length === 0) throw new Error('正式版がまだ1つもありません。先に案を採用してください。');
  const next: Episode = { ...ep, published: { at: now(), versions: { ...ep.official } }, updatedAt: now() };
  await d.put('episodes', next);
  return next;
}

/** 公開済みの印を外す（版の履歴は消えない） */
export async function unpublishEpisode(episodeId: string): Promise<Episode> {
  const d = await db();
  const ep = (await d.get('episodes', episodeId)) as Episode | undefined;
  if (!ep) throw new Error('話が見つかりません。');
  const next: Episode = { ...ep, published: null, updatedAt: now() };
  await d.put('episodes', next);
  return next;
}

/** 公開後に変わった枠（改稿あり）の数 */
export function revisedSlots(ep: Episode): string[] {
  if (!ep.published) return [];
  const keys = new Set([...Object.keys(ep.official ?? {}), ...Object.keys(ep.published.versions)]);
  return [...keys].filter((k) => (ep.official ?? {})[k] !== ep.published!.versions[k]);
}

/**
 * 正式版の仕組みができる前（0.5.0以前）に「採用」した案から、正式版の第1版を作る。
 * 何度呼んでも同じ（すでに正式版がある枠は触らない）。アプリの起動時と、バックアップの復元後に呼ぶ。
 */
export async function ensureOfficialFromAdopted(): Promise<number> {
  const d = await db();
  const tx = d.transaction(['episodes', 'manuscripts', 'candidates'], 'readwrite');
  const adopted = ((await tx.objectStore('candidates').getAll()) as Proposal[]).filter((p) => p.status === 'adopted' && hasTextVersions(p.kind));
  let made = 0;
  for (const p of adopted) {
    const ep = (await tx.objectStore('episodes').get(p.episodeId)) as Episode | undefined;
    if (!ep || ep.official?.[slot(p.kind, p.page)]) continue;
    await addVersionInTx(tx, ep, p.kind, p.page, p.content, 'adopt', { proposalId: p.id, ai: p.ai }, { createdAt: p.adoptedAt ?? p.updatedAt });
    made++;
  }
  await tx.done;
  return made;
}

// ---------- 2つの版の違い（行ごと） ----------
export interface DiffLine {
  type: 'same' | 'add' | 'del';
  text: string;
}

/** 行ごとの違い（最長共通部分）。長すぎる文は比べずに全部入れ替えとして表示 */
export function diffLines(a: string, b: string): DiffLine[] {
  const x = a.split('\n');
  const y = b.split('\n');
  if (x.length * y.length > 400_000) return [...x.map((text) => ({ type: 'del' as const, text })), ...y.map((text) => ({ type: 'add' as const, text }))];
  const n = x.length;
  const m = y.length;
  const L: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (x[i] === y[j]) {
      out.push({ type: 'same', text: x[i] });
      i++;
      j++;
    } else if (L[i + 1][j] >= L[i][j + 1]) out.push({ type: 'del', text: x[i++] });
    else out.push({ type: 'add', text: y[j++] });
  }
  while (i < n) out.push({ type: 'del', text: x[i++] });
  while (j < m) out.push({ type: 'add', text: y[j++] });
  return out;
}

// 受信箱：届いたAIの出力を原文のまま保存し、振り分け先を決めて「検討中の案」として登録する。
// 自動で採用することはない（正式版は変わらない）。分からないもの・食い違うものは「確認待ち」のまま。
import { db, newId, now } from './db';
import type { Episode, InboxItem, InboxKind, ProductionRequest, Proposal, TrashItem, Work } from './types';
import { looksLikeRequestText, parseIncoming, resolveTarget, type Target } from '../lib/intake';
import { checkDraft } from '../lib/nameDraft';

/** 画像ネームの下書き（設計メモ）は、中身の形もここで確かめておく */
function draftProblems(kind: InboxKind | null, body: string): string[] {
  if (kind !== 'namedraft' || !body.trim()) return [];
  return checkDraft(body).problems.map((x) => `設計メモ：${x}`);
}

async function targets() {
  const d = await db();
  const [works, episodes] = await Promise.all([d.getAll('works') as Promise<Work[]>, d.getAll('episodes') as Promise<Episode[]>]);
  return { works, episodes };
}

/** 制作依頼から、振り分け先の見出しの形（workId・episodeId・page・kind）を作る */
function requestTarget(r: ProductionRequest): Record<string, string> {
  const kind = r.purpose === 'free' || r.purpose === 'check' ? 'other' : r.purpose;
  const out: Record<string, string> = { workId: r.workId, kind, work: '', episode: '' };
  if (r.episodeId) out.episodeId = r.episodeId;
  out.page = kind === 'textname' || kind === 'imagename' ? String(r.page ?? '') : '';
  return out;
}

/** 取り込む（何件でも）。原文はそのまま残す */
export async function ingest(text: string, opts: { fileName?: string | null; ai?: string } = {}): Promise<InboxItem[]> {
  if (looksLikeRequestText(text))
    throw new Error('これはAIに送る「依頼文」です（「AIへの制作依頼」の「プロンプトをコピー」でコピーしたもの）。AIに貼って送り、返ってきた答えをコピーしてから取り込んでください。');
  const parsed = parseIncoming(text, opts.fileName);
  if (parsed.length === 0) throw new Error('中身が空です。');
  const { works, episodes } = await targets();
  const requests = (await (await db()).getAll('requests')) as ProductionRequest[];
  const items: InboxItem[] = parsed.map((p) => {
    // 制作依頼への返事（依頼IDつき）は、AIが書いた種類・話・ページより「依頼したときの中身」を正しいものとして振り分ける
    const req = p.declared.requestId ? requests.find((r) => r.id === p.declared.requestId) : undefined;
    const fromReq = req ? requestTarget(req) : null;
    const t = resolveTarget(fromReq ? { ...p.declared, ...fromReq } : p.declared, works, episodes);
    const firstLine = p.body.split('\n').find((l) => l.trim())?.trim().replace(/^#+\s*/, '') ?? '';
    return {
      id: newId('inbox'),
      origin: 'inbox',
      raw: p.raw,
      body: p.body,
      fileName: opts.fileName ?? null,
      sourceAi: p.declared.ai && !/^（/.test(p.declared.ai) ? p.declared.ai : opts.ai?.trim() || '不明',
      title: p.declared.title || firstLine.slice(0, 40) || '（本文なし）',
      ...(t.workId ? { workId: t.workId } : {}),
      ...(t.episodeId ? { episodeId: t.episodeId } : {}),
      page: t.page,
      kind: t.kind,
      how: t.how,
      problems: [...t.problems, ...(p.body.trim() ? [] : ['本文がありません']), ...draftProblems(t.kind, p.body)],
      declared: p.declared,
      decisions: p.decisions,
      openQuestions: p.openQuestions,
      nextActions: p.nextActions,
      rejectedList: p.rejected,
      status: 'pending',
      filedProposalId: null,
      createdAt: now(),
      updatedAt: now(),
    };
  });
  const d = await db();
  const tx = d.transaction('sources', 'readwrite');
  for (const it of items) await tx.store.add(it);
  await tx.done;
  return items;
}

/** 自分の操作が必要な確認待ちか（決定事項まで登録し終えたメモは数えない） */
export function needsAction(x: { origin?: string; status?: string; kind?: string | null; decisionsFiledAt?: string | null }): boolean {
  return x.origin === 'inbox' && x.status === 'pending' && !(x.kind === 'other' && x.decisionsFiledAt);
}

export async function listInbox(): Promise<InboxItem[]> {
  const all = ((await (await db()).getAll('sources')) as InboxItem[]).filter((s) => s.origin === 'inbox');
  return all.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function pendingInboxCount(): Promise<number> {
  return (await listInbox()).filter((s) => s.status === 'pending').length;
}

/** 振り分け先を手で決める。決めた内容でもう一度確かめ直す */
export async function setInboxTarget(id: string, t: { workId?: string; episodeId?: string; page: number | null; kind: InboxKind | null; ai?: string }): Promise<InboxItem> {
  const { works, episodes } = await targets();
  const declared: Record<string, string> = {};
  if (t.workId) declared.workId = t.workId;
  if (t.episodeId) declared.episodeId = t.episodeId;
  if (t.page) declared.page = String(t.page);
  if (t.kind) declared.kind = t.kind;
  const r: Target = resolveTarget(declared, works, episodes);
  const d = await db();
  const cur = (await d.get('sources', id)) as InboxItem | undefined;
  if (!cur) throw new Error('見つかりません。');
  const next: InboxItem = {
    ...cur,
    workId: r.workId,
    episodeId: r.episodeId,
    page: r.page,
    kind: r.kind,
    how: 'manual',
    problems: [...r.problems, ...(cur.body.trim() ? [] : ['本文がありません']), ...draftProblems(r.kind, cur.body)],
    sourceAi: t.ai?.trim() || cur.sourceAi,
    updatedAt: now(),
  };
  if (!next.workId) delete next.workId;
  if (!next.episodeId) delete next.episodeId;
  await d.put('sources', next);
  return next;
}

/** 案として登録（検討中）。確認待ちの点が残っていれば登録しない */
export async function fileInboxItem(id: string): Promise<InboxItem> {
  const d = await db();
  const pre = (await d.get('sources', id)) as InboxItem | undefined;
  if (!pre) throw new Error('見つかりません。');
  if (pre.problems.length) throw new Error('確認が必要な点が残っています。振り分け先を決めてから登録してください。');
  if (!pre.episodeId || !pre.kind || pre.kind === 'other') throw new Error('振り分け先が決まっていません。');
  if (pre.kind === 'namedraft') throw new Error('画像ネームの下書きは案にはしません。受信箱の「MANGA BLOCKINGへ送る」（または「ファイルで保存」）から使ってください。');
  const kind = pre.kind;
  const page = kind === 'story' ? null : pre.page;
  if (kind !== 'story' && page === null) throw new Error('ページが決まっていません。');
  if (kind !== 'imagename' && !pre.body.trim()) throw new Error('本文がありません。');
  // 案の追加と「登録済み」の印は1回の処理で書く（途中で失敗したら両方とも残らない＝二重登録しない）
  const tx = d.transaction(['sources', 'works', 'episodes', 'candidates', 'requests', 'manuscripts'], 'readwrite');
  const cur = (await tx.objectStore('sources').get(id)) as InboxItem | undefined;
  const fail = async (msg: string): Promise<never> => {
    tx.abort();
    await tx.done.catch(() => {});
    throw new Error(msg);
  };
  if (!cur || cur.status !== 'pending') return fail('すでに片付いています。');
  const ep = (await tx.objectStore('episodes').get(pre.episodeId)) as Episode | undefined;
  if (!ep) return fail('振り分け先の話が見つかりません（削除された可能性があります）。振り分け先を決め直してください。');
  if (pre.workId && ep.workId !== pre.workId) return fail('振り分け先の作品と話が食い違っています。振り分け先を決め直してください。');
  if (!(await tx.objectStore('works').get(ep.workId))) return fail('振り分け先の作品が見つかりません（削除された可能性があります）。');
  if (page !== null && (page < 1 || page > ep.pageCount)) return fail(`${page}ページは、この話（全${ep.pageCount}ページ）にありません。`);
  // どの依頼への返事か・どの版を見て書いたか（このアプリにある正しいものだけ記録する）
  const reqId = cur.declared.requestId;
  const req = reqId ? ((await tx.objectStore('requests').get(reqId)) as { workId: string } | undefined) : undefined;
  const baseId = cur.declared.baseVersionId;
  const base = baseId ? ((await tx.objectStore('manuscripts').get(baseId)) as { episodeId: string } | undefined) : undefined;
  const t = now();
  const p: Proposal = {
    ...(req && req.workId === ep.workId ? { requestId: reqId } : {}),
    ...(base && base.episodeId === ep.id ? { baseVersionId: baseId } : {}),
    id: newId('prop'),
    workId: ep.workId,
    episodeId: ep.id,
    kind,
    page,
    ai: cur.sourceAi.trim() || '不明',
    content: cur.body,
    memo: `受信箱から登録（${cur.fileName ?? '貼り付け'}）`,
    status: 'considering',
    createdAt: t,
    updatedAt: t,
  };
  await tx.objectStore('candidates').add(p);
  const next: InboxItem = { ...cur, status: 'filed', filedProposalId: p.id, updatedAt: t };
  await tx.objectStore('sources').put(next);
  await tx.done;
  return next;
}

/** 確認待ちの点がないものを、まとめて登録 */
export async function fileAllReady(): Promise<{ filed: number; left: number }> {
  const items = (await listInbox()).filter((s) => s.status === 'pending');
  let filed = 0;
  for (const it of items) {
    if (it.problems.length || !it.episodeId || !it.kind || it.kind === 'other' || it.kind === 'namedraft') continue;
    try {
      await fileInboxItem(it.id);
      filed++;
    } catch {
      // 登録できなかったもの（話が削除された等）は確認待ちのまま残す
    }
  }
  return { filed, left: items.length - filed };
}

export async function setInboxStatus(id: string, status: 'pending' | 'archived' | 'dismissed'): Promise<void> {
  const d = await db();
  const cur = (await d.get('sources', id)) as InboxItem | undefined;
  if (!cur) throw new Error('見つかりません。');
  if (cur.status === 'filed') throw new Error('案として登録済みです。');
  await d.put('sources', { ...cur, status, updatedAt: now() });
}

export async function trashInboxItem(id: string): Promise<void> {
  const d = await db();
  const tx = d.transaction(['sources', 'trash'], 'readwrite');
  const cur = (await tx.objectStore('sources').get(id)) as InboxItem | undefined;
  if (!cur) throw new Error('見つかりません。');
  const item: TrashItem = { id, store: 'sources', label: `受信箱「${cur.title}」`, deletedAt: now(), record: cur };
  await tx.objectStore('trash').put(item);
  await tx.objectStore('sources').delete(id);
  await tx.done;
}

// 整合性チェック（アプリが機械的に調べる）。見つけたことを並べるだけで、自動では直さない。
import { db } from './db';
import { latestSnapshot } from './charbase';
import { resolveRef } from './charrefs';
import { slot } from './official';
import { foreshadowWarnings } from './story';
import { slotHref } from './searchIndex';
import {
  KIND_LABEL,
  hasTextVersions,
  type Chapter,
  type CharRef,
  type Decision,
  type Episode,
  type Foreshadow,
  type InboxItem,
  type Manuscript,
  type Memory,
  type ProductionRequest,
  type Proposal,
  type ProposalKind,
  type TimelineEvent,
} from './types';

export interface Issue {
  level: 'warn' | 'info'; // warn＝要確認、info＝お知らせ
  area: string; // 話・正式版・案・伏線…
  message: string;
  href: string | null;
}

const PENDING_DAYS = 14;

export async function checkWork(workId: string): Promise<Issue[]> {
  const d = await db();
  const get = <T>(s: Parameters<typeof d.getAllFromIndex>[0]) => d.getAllFromIndex(s, 'workId', workId) as Promise<T[]>;
  const [episodes, chapters, ps, mss, fs, tl, refs, decs, mems, snap, sources, reqs] = await Promise.all([
    get<Episode>('episodes'),
    get<Chapter>('chapters'),
    get<Proposal>('candidates'),
    get<Manuscript>('manuscripts'),
    get<Foreshadow>('foreshadows'),
    get<TimelineEvent>('timeline'),
    get<CharRef>('charRefs'),
    get<Decision>('decisions'),
    get<Memory>('memories'),
    latestSnapshot(),
    d.getAll('sources') as Promise<InboxItem[]>,
    d.getAll('requests') as Promise<ProductionRequest[]>,
  ]);
  const out: Issue[] = [];
  const add = (level: Issue['level'], area: string, message: string, href: string | null) => out.push({ level, area, message, href });
  const epById = new Map(episodes.map((e) => [e.id, e]));
  const msById = new Map(mss.map((m) => [m.id, m]));
  const chIds = new Set(chapters.map((c) => c.id));
  const epName = (e: Episode) => `第${e.number}話`;
  const where = (e: Episode, kind: ProposalKind, page: number | null) => `${epName(e)}${page ? ` ${page}ページ` : ''}の${KIND_LABEL[kind]}`;

  // 話
  const byNo = new Map<number, Episode[]>();
  for (const e of episodes) byNo.set(e.number, [...(byNo.get(e.number) ?? []), e]);
  for (const [n, es] of byNo) if (es.length > 1) add('warn', '話', `第${n}話が${es.length}つあります（話数が重なっています）`, `/works/${workId}`);
  for (const e of episodes) if (e.chapterId && !chIds.has(e.chapterId)) add('info', '話', `${epName(e)}の章が見つかりません（「章なし」に並んでいます）`, `/episodes/${e.id}`);

  // 正式版の印・公開の記録
  for (const e of episodes) {
    for (const [key, id] of Object.entries(e.official ?? {})) {
      const m = msById.get(id);
      const [kind, pg] = key.split('|');
      const page = pg === 'story' ? null : Number(pg);
      const href = slotHref(e.id, kind as ProposalKind, page);
      if (!m) add('warn', '正式版', `${where(e, kind as ProposalKind, page)}：正式版の印の先の版が見つかりません`, href);
      else if (m.episodeId !== e.id || slot(m.kind, m.page) !== key) add('warn', '正式版', `${where(e, kind as ProposalKind, page)}：正式版の印が、別の場所の版を指しています`, href);
      if (page !== null && page > e.pageCount) add('warn', '正式版', `${where(e, kind as ProposalKind, page)}：ページ数（全${e.pageCount}ページ）より後ろに正式版があります`, `/episodes/${e.id}`);
    }
    for (const [key, id] of Object.entries(e.published?.versions ?? {}))
      if (!msById.has(id)) add('warn', '公開', `${epName(e)}：公開した版（${key}）が見つかりません`, `/episodes/${e.id}`);
  }

  // 案
  const bySlot = new Map<string, Proposal[]>();
  for (const p of ps) {
    const e = epById.get(p.episodeId);
    if (!e) {
      add('info', '案', `話が見つからない案があります（${p.ai}の${KIND_LABEL[p.kind]}。話を一時保管から戻すと見えます）`, '/settings');
      continue;
    }
    const k = `${p.episodeId}|${slot(p.kind, p.page)}`;
    bySlot.set(k, [...(bySlot.get(k) ?? []), p]);
    if (p.page !== null && p.page > e.pageCount) add('warn', '案', `${where(e, p.kind, p.page)}：ページ数（全${e.pageCount}ページ）より後ろの案です`, `/episodes/${e.id}`);
  }
  for (const [k, list] of bySlot) {
    const [epId] = k.split('|');
    const e = epById.get(epId)!;
    const p0 = list[0];
    const adopted = list.filter((p) => p.status === 'adopted');
    if (adopted.length > 1) add('warn', '案', `${where(e, p0.kind, p0.page)}：「採用」の案が${adopted.length}つあります`, slotHref(e.id, p0.kind, p0.page));
    if (adopted.length === 1 && hasTextVersions(p0.kind) && !e.official?.[slot(p0.kind, p0.page)])
      add('info', '案', `${where(e, p0.kind, p0.page)}：採用の案はありますが正式版の印がありません（アプリを開き直すと作られます）`, slotHref(e.id, p0.kind, p0.page));
    const seen = new Map<string, Proposal>();
    for (const p of list) {
      const body = p.content.trim();
      if (!body) continue;
      if (seen.has(body)) add('info', '案', `${where(e, p.kind, p.page)}：同じ中身の案が2つあります（${seen.get(body)!.ai}・${p.ai}。二重に登録したかもしれません）`, slotHref(e.id, p.kind, p.page));
      else seen.set(body, p);
    }
  }

  // 伏線・時系列
  for (const f of fs) for (const w of foreshadowWarnings(f, episodes)) add('warn', '伏線', `「${f.title}」：${w}`, `/works/${workId}/foreshadows`);
  for (const t of tl) {
    const missing = t.episodeIds.filter((id) => !epById.has(id)).length;
    if (missing) add('warn', '時系列', `「${t.title}」：描く話のうち${missing}つが見つかりません`, `/works/${workId}/timeline`);
  }

  // キャラ参照
  if (refs.length && !snap) add('info', 'キャラ', 'CHARACTER BASE の写しが読み込まれていないので、キャラの名前と設定を確かめられません', '/settings');
  for (const r of refs) {
    const v = resolveRef(r, snap);
    const at = r.episodeId ? epById.get(r.episodeId) : null;
    const href = r.episodeId ? `/episodes/${r.episodeId}` : `/works/${workId}`;
    if (r.episodeId && !at) add('warn', 'キャラ', `「${v.name}」：登場する話が見つかりません`, `/works/${workId}`);
    if (v.state === 'missing') add('warn', 'キャラ', `「${v.name}」：いまの CHARACTER BASE の写しにいません（消えたか、別の写しです）`, href);
    if (v.state === 'cbTrash') add('warn', 'キャラ', `「${v.name}」：CHARACTER BASE 側で削除（ゴミ箱）されています`, href);
    if (v.variantName === '（見つからない派生）') add('warn', 'キャラ', `「${v.name}」：選んだ派生デザインが見つかりません`, href);
    if (v.worldName === '（見つからない世界線）') add('warn', 'キャラ', `「${v.name}」：選んだ世界線が見つかりません`, href);
  }

  // 決定事項・制作記憶・依頼の話
  for (const x of decs) if (x.episodeId && !epById.has(x.episodeId)) add('info', '決定事項', `「${x.text.slice(0, 20)}」：関係する話が見つかりません`, `/works/${workId}/decisions`);
  for (const m of mems) if (m.episodeId && !epById.has(m.episodeId)) add('info', '制作記憶', `「${m.title}」：関係する話が見つかりません`, `/works/${workId}/memory`);
  for (const r of reqs) if (r.workId === workId && r.episodeId && !epById.has(r.episodeId)) add('info', 'AIへの制作依頼', '依頼先の話が見つからない依頼があります', `/requests/${r.id}`);
  const waiting = mems.filter((m) => !m.approved).length;
  if (waiting) add('info', '制作記憶', `承認待ちの制作記憶が${waiting}件あります（承認するまで引き継ぎに使いません）`, `/works/${workId}/memory`);

  // 受信箱
  const old = sources.filter((s) => s.origin === 'inbox' && s.status === 'pending' && s.workId === workId && Date.now() - new Date(s.createdAt).getTime() > PENDING_DAYS * 86400000).length;
  if (old) add('info', '受信箱', `${PENDING_DAYS}日以上、確認待ちのままのものが${old}件あります`, '/inbox');

  return out.sort((a, b) => (a.level === b.level ? 0 : a.level === 'warn' ? -1 : 1));
}

/** AIに頼む整合性の確認の、最初の文 */
export const CHECK_INSTRUCTION =
  '下の資料について、人物（性格・口調・設定・呼び方）・伏線・物語の流れ（時系列や前の話とのつながり）に食い違いがないか確認してください。\n見つかった点は、返し方の見出しのあとに「## 未決」の箇条書きで、1行に1件「どこで・何と何が食い違うか（理由：直し方の案）」の形で書いてください。直した本文は書かないでください。食い違いが無ければ「食い違いは見つかりませんでした」とだけ書いてください。';

// 検索の材料を集める（一時保管＝削除したものは入れない。片付けた受信箱も含める）
import { db } from './db';
import { latestSnapshot } from './charbase';
import { resolveRef } from './charrefs';
import { DECISION_LABEL, RULE_PURPOSE_LABEL, type Decision, type Memory, type Rule, KIND_LABEL, FORESHADOW_STATUS_LABEL, PSTATUS_LABEL, INBOX_STATUS_LABEL, type CharRef, type Episode, type Foreshadow, type InboxItem, type Manuscript, type Proposal, type TimelineEvent, type Work, type ProposalKind } from './types';
import type { SearchDoc } from '../lib/search';

export function slotHref(episodeId: string, kind: ProposalKind, page: number | null): string {
  return kind === 'story' ? `/episodes/${episodeId}/story` : `/episodes/${episodeId}/p/${page}/${kind}`;
}

export async function buildSearchDocs(): Promise<SearchDoc[]> {
  const d = await db();
  const [works, episodes, proposals, manuscripts, sources, foreshadows, timeline, charRefs, snap, decisions, memories, rules] = await Promise.all([
    d.getAll('works') as Promise<Work[]>,
    d.getAll('episodes') as Promise<Episode[]>,
    d.getAll('candidates') as Promise<Proposal[]>,
    d.getAll('manuscripts') as Promise<Manuscript[]>,
    d.getAll('sources') as Promise<InboxItem[]>,
    d.getAll('foreshadows') as Promise<Foreshadow[]>,
    d.getAll('timeline') as Promise<TimelineEvent[]>,
    d.getAll('charRefs') as Promise<CharRef[]>,
    latestSnapshot(),
    d.getAll('decisions') as Promise<Decision[]>,
    d.getAll('memories') as Promise<Memory[]>,
    d.getAll('rules') as Promise<Rule[]>,
  ]);
  const wName = new Map(works.map((w) => [w.id, w.title]));
  const epById = new Map(episodes.map((e) => [e.id, e]));
  const epLabel = (id: string | null | undefined) => {
    const e = id ? epById.get(id) : undefined;
    return e ? `第${e.number}話${e.title ? ` ${e.title}` : ''}` : '';
  };
  const slotWhere = (workId: string, episodeId: string, kind: ProposalKind, page: number | null) =>
    [wName.get(workId) ?? '作品？', epLabel(episodeId) || '話？', page ? `${page}ページ` : '', KIND_LABEL[kind]].filter(Boolean).join(' / ');
  const docs: SearchDoc[] = [];

  for (const w of works)
    docs.push({ id: w.id, type: 'work', title: w.title, where: '作品', text: [w.nextAction, w.theme, w.direction, w.longPlan, w.drawingGuide].filter(Boolean).join('\n'), href: `/works/${w.id}`, workId: w.id, updatedAt: w.updatedAt });
  for (const e of episodes)
    docs.push({ id: e.id, type: 'episode', title: epLabel(e.id), where: wName.get(e.workId) ?? '作品？', text: e.title, href: `/episodes/${e.id}`, workId: e.workId, updatedAt: e.updatedAt });

  // 正式版は「いまの正式版」だけ（古い版は各画面の履歴で見る）
  const current = new Set(episodes.flatMap((e) => Object.values(e.official ?? {})));
  for (const m of manuscripts) {
    if (!current.has(m.id)) continue;
    docs.push({ id: m.id, type: 'official', title: `${KIND_LABEL[m.kind]} 正式版（第${m.no}版）`, where: slotWhere(m.workId, m.episodeId, m.kind, m.page), text: m.content, href: slotHref(m.episodeId, m.kind, m.page), workId: m.workId, updatedAt: m.updatedAt });
  }
  for (const p of proposals)
    docs.push({
      id: p.id,
      type: 'proposal',
      title: `${p.ai}の案（${PSTATUS_LABEL[p.status]}）`,
      where: slotWhere(p.workId, p.episodeId, p.kind, p.page),
      text: [p.content, p.memo].filter(Boolean).join('\n'),
      href: slotHref(p.episodeId, p.kind, p.page),
      workId: p.workId,
      updatedAt: p.updatedAt,
    });
  for (const s of sources) {
    if (s.origin !== 'inbox') continue;
    const material = s.status === 'archived';
    docs.push({
      id: s.id,
      type: material ? 'material' : 'inbox',
      title: s.title,
      where: [s.workId ? wName.get(s.workId) ?? '作品？' : '作品未定', s.sourceAi !== '不明' ? s.sourceAi : '', material ? (s.organized ? '整理済み' : '未整理') : INBOX_STATUS_LABEL[s.status]].filter(Boolean).join(' / '),
      text: [s.body || s.raw, s.memo].filter(Boolean).join('\n'),
      href: null,
      workId: s.workId ?? null,
      updatedAt: s.updatedAt,
    });
  }
  for (const x of decisions)
    docs.push({
      id: x.id,
      type: 'decision',
      title: x.text.split('\n')[0].slice(0, 60),
      where: [wName.get(x.workId) ?? '作品？', `決定事項（${DECISION_LABEL[x.status]}）`, epLabel(x.episodeId)].filter(Boolean).join(' / '),
      text: [x.text, x.reason ? `理由：${x.reason}` : ''].filter(Boolean).join('\n'),
      href: `/works/${x.workId}/decisions`,
      workId: x.workId,
      updatedAt: x.updatedAt,
    });
  for (const m of memories)
    docs.push({ id: m.id, type: 'memory', title: m.title, where: `${wName.get(m.workId) ?? '作品？'} / 制作記憶（${m.approved ? '承認済み' : '承認待ち'}）`, text: m.text, href: `/works/${m.workId}/memory`, workId: m.workId, updatedAt: m.updatedAt });
  for (const r of rules)
    docs.push({
      id: r.id,
      type: 'rule',
      title: r.title,
      where: `${r.workId ? wName.get(r.workId) ?? '作品？' : '共通'} / 制作ルール（${RULE_PURPOSE_LABEL[r.purpose]}${r.enabled ? '' : '・使っていない'}）`,
      text: r.text,
      href: r.workId ? `/works/${r.workId}/rules` : '/rules',
      workId: r.workId,
      updatedAt: r.updatedAt,
    });
  for (const f of foreshadows)
    docs.push({ id: f.id, type: 'foreshadow', title: f.title, where: `${wName.get(f.workId) ?? '作品？'} / 伏線（${FORESHADOW_STATUS_LABEL[f.status]}）`, text: f.detail, href: `/works/${f.workId}/foreshadows`, workId: f.workId, updatedAt: f.updatedAt });
  for (const t of timeline)
    docs.push({ id: t.id, type: 'timeline', title: t.title, where: `${wName.get(t.workId) ?? '作品？'} / 時系列${t.when ? `（${t.when}）` : ''}`, text: [t.when, t.detail].filter(Boolean).join('\n'), href: `/works/${t.workId}/timeline`, workId: t.workId, updatedAt: t.updatedAt });
  for (const r of charRefs) {
    const v = resolveRef(r, snap);
    docs.push({
      id: r.id,
      type: 'charref',
      title: v.name,
      where: [wName.get(r.workId) ?? '作品？', r.episodeId ? epLabel(r.episodeId) : '登場キャラ'].filter(Boolean).join(' / '),
      text: [v.variantName, v.worldName, r.role, r.note].filter(Boolean).join('\n'),
      href: r.episodeId ? `/episodes/${r.episodeId}` : `/works/${r.workId}`,
      workId: r.workId,
      updatedAt: r.updatedAt,
    });
  }
  // 作品を削除（一時保管）すると、その作品の話・案なども検索に出さない。資料・受信箱は残す
  return docs.filter((x) => x.type === 'material' || x.type === 'inbox' || (x.type === 'rule' && x.workId === null) || (x.workId !== null && wName.has(x.workId)));
}

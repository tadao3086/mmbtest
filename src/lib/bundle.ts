// 作品の「写し（バンドル）」と、そこから引き継ぎ資料の材料を作る処理（画面にもデータベースにも依らない）。
// アプリ（端末の中のデータ）と、AIとの直接連携のサーバー（Cloudflare に置いた写し）の両方で同じものを使う。
import { FORESHADOW_STATUS_LABEL, type ForeshadowStatus, type ProposalKind, type RequestPurpose, type Rule, type DecisionStatus } from '../db/types';
import type { HandoffData } from './handoff';
import { makeTemplate, stripReplyHeaders } from './intake';
import { draftGuide } from './nameDraft';
import { normalize } from './search';

export const BUNDLE_VERSION = 1;
export const slotKey = (kind: ProposalKind, page: number | null) => `${kind}|${page ?? 'story'}`;

export interface BundleEpisode {
  id: string;
  number: number;
  title: string;
  pageCount: number;
  official: Record<string, { id: string; no: number; content: string }>; // 枠 → いまの正式版
}
export interface BundleCast {
  episodeId: string | null;
  key: string; // キャラID|派生|世界線（同じ組み合わせは1つ）
  name: string;
  role: string;
  note: string;
  variantName: string | null;
  worldName: string | null;
  settings: { label: string; value: string; draft: boolean }[];
}
export interface WorkBundle {
  bundleVersion: number;
  exportedAt: string;
  work: { id: string; title: string; theme: string; direction: string; longPlan: string };
  episodes: BundleEpisode[];
  cast: BundleCast[];
  castSnapshotAt: string | null;
  rules: Rule[]; // 使っているルール（共通＋この作品）
  foreshadows: { title: string; detail: string; status: ForeshadowStatus; plantedEpisodeId: string | null; plantedPage: number | null; resolveEpisodeId: string | null; resolvePage: number | null }[];
  timeline: { order: number; when: string; title: string; detail: string; episodeIds: string[] }[];
  memories: { title: string; text: string; episodeId: string | null; createdAt: string }[]; // 承認済みだけ
  decisions: { status: DecisionStatus; text: string; reason: string; episodeId: string | null }[];
}

/**
 * 作品情報の「中身の指紋」。作った日時（exportedAt）は除くので、中身が同じなら同じ値になる。
 * アプリ（いまの端末のデータ）とサーバー（Claude に見せている作品情報）で比べて、古くなったかを知るのに使う。
 */
export async function bundleFingerprint(b: WorkBundle): Promise<string> {
  const text = JSON.stringify({ ...b, exportedAt: '' });
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return [...h].map((x) => x.toString(16).padStart(2, '0')).join('');
}

export interface AppliedRules {
  rules: Rule[];
  conflicts: { key: string; title: string; rules: Rule[] }[];
}

export const ruleKey = (title: string) => normalize(title).replace(/\s+/g, '');

/** 当てはまるルール。同じ項目名が重なったら conflicts に入れ、選ぶまで使わない */
export function applyRules(all: Rule[], workId: string, purpose: ProposalKind | 'all'): AppliedRules {
  const list = all.filter((r) => r.enabled && (r.workId === null || r.workId === workId) && (r.purpose === 'all' || purpose === 'all' || r.purpose === purpose));
  const groups = new Map<string, Rule[]>();
  for (const r of list) {
    const k = ruleKey(r.title);
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const rules: Rule[] = [];
  const conflicts: AppliedRules['conflicts'] = [];
  for (const [k, g] of groups) {
    if (g.length === 1) rules.push(g[0]);
    else conflicts.push({ key: k, title: g[0].title, rules: g });
  }
  return { rules, conflicts };
}

export interface HandoffRequest {
  id: string;
  purpose: RequestPurpose;
  episodeId: string | null;
  page: number | null;
  instruction: string;
  ruleChoice: Record<string, string>;
}

/** 写しと依頼から、引き継ぎ資料の材料を作る。reply は返し方（アプリ＝見出しを付けて返す／直接連携＝ツールで返す） */
export function composeHandoff(b: WorkBundle, r: HandoffRequest, reply: 'template' | 'mcp' = 'template'): HandoffData {
  const episodes = [...b.episodes].sort((a, c) => a.number - c.number);
  const ep = r.episodeId ? episodes.find((e) => e.id === r.episodeId) ?? null : null;
  if (r.episodeId && !ep) throw new Error('依頼先の話が見つかりません（削除された可能性があります）。');
  const page = r.page;
  const epById = new Map(episodes.map((e) => [e.id, e]));
  const officialOf = (e: BundleEpisode | null | undefined, kind: ProposalKind, p: number | null) => {
    const o = e?.official[slotKey(kind, p)];
    return o ? { ...o, slot: slotKey(kind, p) } : undefined;
  };
  const officials: HandoffData['officials'] = [];
  // 正式版に返事の見出しがまぎれていたら、依頼文に入れる前に取り除く（貼り戻したときに振り分けを間違えないように）
  const push = (label: string, m: ReturnType<typeof officialOf>) => m && officials.push({ label, slot: m.slot, id: m.id, no: m.no, content: stripReplyHeaders(m.content) });
  const prevEp = ep ? episodes.filter((e) => e.number < ep.number).pop() : undefined;
  if (r.purpose === 'story') {
    if (prevEp) push(`前の話（第${prevEp.number}話）のストーリー`, officialOf(prevEp, 'story', null));
    push(`第${ep!.number}話のストーリー（いまの正式版）`, officialOf(ep, 'story', null));
  } else if (r.purpose === 'textname') {
    push(`第${ep!.number}話のストーリー`, officialOf(ep, 'story', null));
    if (page && page > 1) push(`${page - 1}ページ（前のページ）のテキストネーム`, officialOf(ep, 'textname', page - 1));
    push(`${page}ページのテキストネーム（いまの正式版）`, officialOf(ep, 'textname', page));
  } else if (r.purpose === 'imagename') {
    push(`${page}ページのテキストネーム`, officialOf(ep, 'textname', page));
    push(`${page}ページの画像ネームのプロンプト（いまの正式版）`, officialOf(ep, 'imagename', page));
  } else if (r.purpose === 'namedraft') {
    push(`第${ep!.number}話のストーリー`, officialOf(ep, 'story', null));
    for (let p = 1; p <= ep!.pageCount; p++) push(`${p}ページのテキストネーム`, officialOf(ep, 'textname', p));
  } else if (r.purpose === 'check') {
    for (const e of episodes) push(`第${e.number}話${e.title ? `「${e.title}」` : ''}のストーリー`, officialOf(e, 'story', null));
    if (ep) for (let p = 1; p <= ep.pageCount; p++) push(`第${ep.number}話 ${p}ページのテキストネーム`, officialOf(ep, 'textname', p));
  } else if (ep) {
    push(`第${ep.number}話のストーリー`, officialOf(ep, 'story', null));
    if (page) push(`${page}ページのテキストネーム`, officialOf(ep, 'textname', page));
  }
  const whole = r.purpose === 'check';
  const targetKind: ProposalKind | null = r.purpose === 'free' || r.purpose === 'check' || r.purpose === 'namedraft' ? null : r.purpose;
  const base = targetKind ? officialOf(ep, targetKind, targetKind === 'story' ? null : page) : undefined;

  const seen = new Set<string>();
  const cast: HandoffData['cast'] = [];
  for (const c of b.cast) {
    if (!(whole || c.episodeId === null || c.episodeId === r.episodeId) || seen.has(c.key)) continue;
    seen.add(c.key);
    cast.push({ name: c.name, role: c.role, note: c.note, variantName: c.variantName, worldName: c.worldName, settings: c.settings });
  }

  const applied = applyRules(b.rules, b.work.id, r.purpose === 'free' || r.purpose === 'check' ? 'all' : r.purpose === 'namedraft' ? 'imagename' : r.purpose);
  const rules = [...applied.rules];
  for (const c of applied.conflicts) {
    const pick = c.rules.find((x) => x.id === r.ruleChoice[c.key]);
    if (pick) rules.push(pick);
  }

  const epLabel = (id: string | null, p: number | null) => {
    const e = id ? epById.get(id) : undefined;
    return e ? `第${e.number}話${p ? `${p}p` : ''}` : '';
  };
  const foreshadows = b.foreshadows
    .filter((f) => whole || (ep && (f.plantedEpisodeId === ep.id || f.resolveEpisodeId === ep.id)) || f.status === 'planned' || f.status === 'planted')
    .map((f) => ({
      title: f.title,
      detail: f.detail,
      status: FORESHADOW_STATUS_LABEL[f.status],
      where: [epLabel(f.plantedEpisodeId, f.plantedPage) && `${epLabel(f.plantedEpisodeId, f.plantedPage)}で張る`, epLabel(f.resolveEpisodeId, f.resolvePage) && `${epLabel(f.resolveEpisodeId, f.resolvePage)}で回収`].filter(Boolean).join('→'),
    }));
  const timeline = [...b.timeline]
    .sort((a, c) => a.order - c.order)
    .filter((t) => whole || !ep || t.episodeIds.includes(ep.id))
    .map((t) => ({ when: t.when, title: t.title, detail: t.detail }));
  const memories = b.memories
    .filter((m) => whole || !m.episodeId || m.episodeId === r.episodeId)
    .sort((a, c) => a.createdAt.localeCompare(c.createdAt))
    .map((m) => ({ title: m.title, text: m.text }));
  const decs = b.decisions.filter((x) => whole || !x.episodeId || x.episodeId === r.episodeId);
  const pick = (s: DecisionStatus) => decs.filter((x) => x.status === s).map((x) => ({ text: x.text, reason: x.reason }));

  const kind = r.purpose === 'free' || r.purpose === 'check' ? 'other' : r.purpose;
  const missing = r.purpose === 'namedraft' && ep ? Array.from({ length: ep.pageCount }, (_, i) => i + 1).filter((p) => !officialOf(ep, 'textname', p)) : [];
  const pg = kind === 'textname' || kind === 'imagename' ? page : null;
  const replyTemplate =
    reply === 'template'
      ? makeTemplate({ workId: b.work.id, workTitle: b.work.title, episodeId: ep?.id, episodeNumber: ep?.number, page: pg, kind, requestId: r.id, baseVersionId: base?.id ?? null })
      : [
          '答えは、文章で返すのではなく、ツール submit_proposal で送ってください（本人のアプリの受信箱に届き、採用は本人が決めます）。',
          `- workId: ${b.work.id}`,
          ep ? `- episodeNumber: ${ep.number}` : '- episodeNumber: （ストーリー・ネームのときは話の番号）',
          pg ? `- page: ${pg}` : '',
          `- kind: ${kind}`,
          base ? `- baseVersionId: ${base.id}` : '',
          kind === 'other' ? '- 決まったこと・未決・やめた案・次の作業は、本文に「## 決定事項」「## 未決」「## 不採用」「## 次の作業」の箇条書きで入れてください。' : '',
          kind === 'namedraft' ? '- content には設計メモの JSON だけを入れてください（説明の文は入れない）。形が正しくないと、直すところが返ってくるので、直して出し直してください。' : '',
        ]
          .filter(Boolean)
          .join('\n');

  return {
    requestId: r.id,
    workId: b.work.id,
    workTitle: b.work.title,
    episodeId: ep?.id ?? null,
    episodeNumber: ep?.number ?? null,
    episodeTitle: ep?.title ?? '',
    page,
    purpose: r.purpose,
    instruction: r.instruction,
    design: { theme: b.work.theme, direction: b.work.direction, longPlan: b.work.longPlan },
    officials,
    baseVersionId: base?.id ?? null,
    cast,
    castSnapshotAt: b.castSnapshotAt,
    rules,
    conflicts: applied.conflicts,
    foreshadows,
    timeline,
    memories,
    decisions: { decided: pick('decided'), open: pick('open'), rejected: pick('rejected') },
    replyTemplate,
    ...(r.purpose === 'namedraft'
      ? {
          extra: [
            draftGuide(),
            '- 各ページの正式版テキストネームに書かれたコマ割り・人物・セリフ（話者）に合わせ、全ページ分を1つの設計メモにまとめる。page はテキストネームのページ番号。',
            '- characters の id は A・B…（登場キャラごとに1つ）。name は登場キャラの名前、look は見た目の目印（分かれば）。',
            missing.length ? `- 注意：${missing.join('・')}ページは正式版のテキストネームがありません。そのページは作らず、作れなかったことを本人に伝えてください。` : '',
          ]
            .filter(Boolean)
            .join('\n'),
        }
      : {}),
  };
}

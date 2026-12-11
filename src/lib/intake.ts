// AIの出力の読み取り（共通形式）。画面やデータベースに依存しない、純粋な処理だけ。
//
// 共通形式（仕様書「AI連携と共通形式」）：先頭に --- で囲んだ見出しを付ける。1つの文に何件でも続けて書ける。
//   ---
//   schemaVersion: 1
//   workId: work_xxx        （または 作品: 作品名）
//   episodeId: ep_xxx       （または 話: 3）
//   page: 5                 （テキストネーム・画像ネームのとき）
//   kind: textname          （story / textname / imagename / other。日本語でも可）
//   sourceAI: Claude
//   ---
//   本文…
// JSON の場合は {…} か [{…}, …] で、同じ名前の項目と content（本文）を入れる。
import type { InboxKind } from '../db/types';

export interface ParsedItem {
  raw: string;
  body: string;
  declared: Record<string, string>;
  decisions: string[];
  openQuestions: string[];
  nextActions: string[];
  rejected: string[];
}

/** 見出しの名前をそろえる（日本語・別名も受け付ける） */
const KEY_ALIAS: Record<string, string> = {
  schemaversion: 'schemaVersion',
  workid: 'workId',
  作品id: 'workId',
  work: 'work',
  worktitle: 'work',
  作品: 'work',
  作品名: 'work',
  episodeid: 'episodeId',
  話id: 'episodeId',
  episode: 'episode',
  episodenumber: 'episode',
  話: 'episode',
  話数: 'episode',
  page: 'page',
  ページ: 'page',
  kind: 'kind',
  種類: 'kind',
  sourceai: 'ai',
  ai: 'ai',
  依頼先: 'ai',
  title: 'title',
  タイトル: 'title',
  baseversionid: 'baseVersionId',
  参照版: 'baseVersionId',
  createdat: 'createdAt',
  requestid: 'requestId',
  依頼id: 'requestId',
};

export function normKey(k: string): string | null {
  return KEY_ALIAS[k.trim().toLowerCase().replace(/[\s_-]/g, '')] ?? null;
}

const KIND_ALIAS: [RegExp, InboxKind][] = [
  [/^(story|ストーリー|脚本|プロット|あらすじ)$/i, 'story'],
  [/^(textname|text[\s_-]?name|テキストネーム|ネーム)$/i, 'textname'],
  [/^(imagename|image[\s_-]?name|画像ネーム|画像生成|プロンプト|画像プロンプト)$/i, 'imagename'],
  [/^(other|memo|メモ|議論|資料|その他)$/i, 'other'],
  [/^(namedraft|name[\s_-]?draft|画像ネームの下書き|ネームの下書き|下書き)$/i, 'namedraft'],
];

export function normKind(v: string | undefined): InboxKind | null {
  if (!v) return null;
  const t = v.trim();
  for (const [re, k] of KIND_ALIAS) if (re.test(t)) return k;
  return null;
}

/** 「第3話」「3」「３」→ 3。数でなければ null */
export function toNumber(v: string | undefined): number | null {
  if (v === undefined) return null;
  const h = v.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/^第|[話pPページ\s]/g, '');
  return /^\d+$/.test(h) ? Number(h) : null;
}

/** 話の数を読む。「1」「第1話」に加えて、「第1話テスト」「第1話 はじまり」のように話のタイトルが続く書き方も、先頭の「第1話」から読む */
export function episodeNumber(v: string | undefined): number | null {
  const n = toNumber(v);
  if (n !== null || v === undefined) return n;
  const h = v.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).trim();
  const m = h.match(/^第?\s*(\d+)\s*話/);
  return m ? Number(m[1]) : null;
}

/** 本文の中の「## 決定事項」「## 未決」「## 次の作業」の箇条書きを拾う（本文はそのまま残す） */
function pickLists(body: string) {
  const out = { decisions: [] as string[], openQuestions: [] as string[], nextActions: [] as string[], rejected: [] as string[] };
  let cur: keyof typeof out | null = null;
  for (const line of body.split('\n')) {
    const h = line.match(/^#{1,4}\s*(.+?)\s*$/);
    if (h) {
      const t = h[1];
      cur = /不採用|やめた|却下/.test(t) ? 'rejected' : /決定/.test(t) ? 'decisions' : /未決|論点|疑問|確認/.test(t) ? 'openQuestions' : /次の(作業|一手|アクション)|TODO|やること/i.test(t) ? 'nextActions' : null;
      continue;
    }
    const li = line.match(/^\s*(?:[-*・]|\d+[.)])\s+(.+)$/);
    if (cur && li) out[cur].push(li[1].trim());
  }
  return out;
}

const HEADER_LINE = /^\s*([^:：\n]{1,30})\s*[:：]\s*(.*)$/;

/** 文（またはファイル）から、届いたものを1件以上取り出す */
export function parseIncoming(text: string, fileName?: string | null): ParsedItem[] {
  const src = text.replace(/\r\n?/g, '\n').replace(/^﻿/, '');
  const trimmed = src.trim();
  if (!trimmed) return [];
  if ((fileName && /\.json$/i.test(fileName)) || /^[[{]/.test(trimmed)) {
    const json = tryJson(trimmed);
    if (json) return json;
  }
  // 見出し（--- で囲む）ごとに分ける
  const lines = src.split('\n');
  const starts: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim() !== '---') continue;
    // 閉じの --- までがすべて「項目: 値」で、1つ以上が分かる項目なら見出し
    let j = i + 1;
    let known = 0;
    let okBlock = true;
    while (j < lines.length && lines[j].trim() !== '---') {
      const m = lines[j].match(HEADER_LINE);
      if (lines[j].trim() === '') {
        j++;
        continue;
      }
      if (!m) {
        okBlock = false;
        break;
      }
      if (normKey(m[1])) known++;
      j++;
    }
    if (okBlock && j < lines.length && known > 0) {
      starts.push(i);
      i = j;
    }
  }
  if (starts.length === 0) return [makeItem(trimmed, trimmed, {})];
  const items: ParsedItem[] = [];
  // 最初の見出しより前に文があれば、それも1件（振り分け先なし）として残す
  const before = lines.slice(0, starts[0]).join('\n').trim();
  if (before) items.push(makeItem(before, before, {}));
  for (let k = 0; k < starts.length; k++) {
    const s = starts[k];
    let e = s + 1;
    while (lines[e].trim() !== '---') e++;
    const declared: Record<string, string> = {};
    for (const l of lines.slice(s + 1, e)) {
      const m = l.match(HEADER_LINE);
      const key = m && normKey(m[1]);
      if (key && m![2].trim()) declared[key] = m![2].trim();
    }
    const end = k + 1 < starts.length ? starts[k + 1] : lines.length;
    const raw = lines.slice(s, end).join('\n').trim();
    const body = lines
      .slice(e + 1, end)
      .join('\n')
      .trim();
    items.push(makeItem(raw, body, declared));
  }
  return items;
}

function makeItem(raw: string, body: string, declared: Record<string, string>): ParsedItem {
  return { raw, body, declared, ...pickLists(body) };
}

function tryJson(text: string): ParsedItem[] | null {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  const list = Array.isArray(v) ? v : v && typeof v === 'object' && Array.isArray((v as { items?: unknown }).items) ? (v as { items: unknown[] }).items : [v];
  const out: ParsedItem[] = [];
  for (const o of list) {
    if (!o || typeof o !== 'object') continue;
    const r = o as Record<string, unknown>;
    const declared: Record<string, string> = {};
    for (const [k, val] of Object.entries(r)) {
      const key = normKey(k);
      if (key && (typeof val === 'string' || typeof val === 'number') && String(val).trim()) declared[key] = String(val).trim();
    }
    const body = String(r.content ?? r.body ?? r.text ?? r.本文 ?? '').trim();
    const arr = (x: unknown) => (Array.isArray(x) ? x.map((y) => String(y).trim()).filter(Boolean) : []);
    const lists = pickLists(body);
    out.push({
      raw: JSON.stringify(o, null, 2),
      body,
      declared,
      decisions: arr(r.decisions).length ? arr(r.decisions) : lists.decisions,
      openQuestions: arr(r.openQuestions).length ? arr(r.openQuestions) : lists.openQuestions,
      nextActions: arr(r.nextActions).length ? arr(r.nextActions) : lists.nextActions,
      rejected: arr(r.rejected).length ? arr(r.rejected) : lists.rejected,
    });
  }
  return out.length ? out : null;
}

// ---------- 振り分け先を決める ----------
export interface TargetWork {
  id: string;
  title: string;
}
export interface TargetEpisode {
  id: string;
  workId: string;
  number: number;
  pageCount: number;
}
export interface Target {
  workId?: string;
  episodeId?: string;
  page: number | null;
  kind: InboxKind | null;
  how: 'id' | 'name' | 'manual' | 'none';
  problems: string[];
}

/** 書かれていた見出しから振り分け先を決める。分からない・食い違うときは problems に入れ、決めつけない */
export function resolveTarget(declared: Record<string, string>, works: TargetWork[], episodes: TargetEpisode[]): Target {
  const problems: string[] = [];
  const kind = normKind(declared.kind);
  if (declared.kind && !kind) problems.push(`種類「${declared.kind}」が分かりません`);
  const anything = ['workId', 'work', 'episodeId', 'episode', 'page', 'kind'].some((k) => declared[k]);
  if (!anything) return { page: null, kind: null, how: 'none', problems: ['振り分け先（作品・話・ページ・種類）が書かれていません'] };
  if (kind === 'other') {
    // メモ・議論：作品が分かれば結んでおく（決定事項の登録先になる）。分からなくても問題にはしない
    const byId = declared.workId ? works.find((w) => w.id === declared.workId) : undefined;
    const byName = !byId && declared.work ? works.filter((w) => w.title.trim() === declared.work.trim()) : [];
    const w = byId ?? (byName.length === 1 ? byName[0] : undefined);
    return { ...(w ? { workId: w.id } : {}), page: null, kind, how: byId ? 'id' : w ? 'name' : 'none', problems: [] };
  }

  let how: Target['how'] = 'id';
  let work: TargetWork | undefined;
  let ep: TargetEpisode | undefined;
  if (declared.workId) {
    work = works.find((w) => w.id === declared.workId);
    if (!work) problems.push(`作品ID「${declared.workId}」がこのアプリにありません`);
  }
  if (declared.work) {
    const byName = works.filter((w) => w.title.trim() === declared.work.trim());
    if (work && byName.length && !byName.includes(work)) problems.push(`作品IDと作品名「${declared.work}」が食い違っています`);
    else if (!work && !declared.workId) {
      if (byName.length === 1) {
        work = byName[0];
        how = 'name';
      } else if (byName.length > 1) problems.push(`同じ名前の作品「${declared.work}」が複数あります`);
      else problems.push(`作品「${declared.work}」が見つかりません`);
    }
  }
  if (declared.episodeId) {
    ep = episodes.find((e) => e.id === declared.episodeId);
    if (!ep) problems.push(`話ID「${declared.episodeId}」がこのアプリにありません`);
    else if (work && ep.workId !== work.id) {
      problems.push('話IDが、別の作品の話になっています');
      ep = undefined;
    } else if (!work && !declared.workId && !declared.work) work = works.find((w) => w.id === ep!.workId);
  }
  const num = episodeNumber(declared.episode);
  // 話IDで話が決まっているときは、話の書き方が読めなくても振り分けは正しいので、警告しない
  if (declared.episode && num === null && !ep) problems.push(`話「${declared.episode}」が数として読めません`);
  if (num !== null) {
    if (ep && ep.number !== num) problems.push(`話IDと話数（第${num}話）が食い違っています`);
    else if (!ep && !declared.episodeId && work) {
      ep = episodes.find((e) => e.workId === work!.id && e.number === num);
      if (ep) how = how === 'id' && !declared.workId ? 'name' : how;
      else problems.push(`第${num}話がまだありません`);
    }
  }
  if (!work && !problems.length) problems.push('作品が書かれていません');
  if (work && !ep && !problems.some((p) => p.includes('話'))) problems.push('話が書かれていません');
  if (!kind && !declared.kind) problems.push('種類（ストーリー／テキストネーム／画像ネーム）が書かれていません');

  let page: number | null = null;
  if (kind === 'textname' || kind === 'imagename') {
    page = toNumber(declared.page);
    if (page === null) problems.push(declared.page ? `ページ「${declared.page}」が数として読めません` : 'ページが書かれていません');
    else if (ep && (page < 1 || page > ep.pageCount)) problems.push(`${page}ページは、この話（全${ep.pageCount}ページ）にありません`);
  }
  return { workId: work?.id, episodeId: ep?.id, page, kind, how, problems };
}

/** AIに渡すテンプレート（この見出しを付けて返してもらうと、振り分けが自動で決まる） */
export function makeTemplate(t: {
  workId: string;
  workTitle: string;
  episodeId?: string;
  episodeNumber?: number;
  page?: number | null;
  kind: InboxKind;
  requestId?: string;
  baseVersionId?: string | null;
}): string {
  const lines = ['---', 'schemaVersion: 1'];
  if (t.requestId) lines.push(`requestId: ${t.requestId}`);
  lines.push(`workId: ${t.workId}`, `作品: ${t.workTitle}`);
  if (t.episodeId) lines.push(`episodeId: ${t.episodeId}`, `話: ${t.episodeNumber}`);
  if (t.page) lines.push(`page: ${t.page}`);
  lines.push(`kind: ${t.kind}`);
  if (t.baseVersionId) lines.push(`baseVersionId: ${t.baseVersionId}`);
  lines.push('sourceAI: （あなたのAIの名前。例：ChatGPT）', '---', '（ここに本文）');
  return [
    t.kind === 'namedraft'
      ? '【返し方のお願い】回答の先頭に、次の --- から --- までの見出しをそのまま付けてください（sourceAI だけあなたの名前に書き換えてください）。本文には、全ページ分をまとめた設計メモの JSON だけを入れてください。'
      : '【返し方のお願い】回答の先頭に、次の --- から --- までの見出しをそのまま付けてください（sourceAI だけあなたの名前に書き換えてください）。複数ページ分を返すときは、ページごとに見出しを付けて続けてください。',
    '',
    ...lines,
  ].join('\n');
}

/** 「〜（理由：…）」「〜 理由：…」の形なら、本文と理由に分ける */
export function splitReason(line: string): { text: string; reason: string } {
  const m = line.match(/^(.*?)\s*[（(]\s*理由\s*[:：]\s*(.+?)\s*[)）]\s*$/) ?? line.match(/^(.*?)\s*[／/｜|]?\s*理由\s*[:：]\s*(.+)$/);
  if (m && m[1].trim()) return { text: m[1].trim(), reason: m[2].trim() };
  return { text: line.trim(), reason: '' };
}

/** AIに「決定・未決・不採用・理由・次の作業」を書き出してもらう依頼文 */
export function makeDecisionRequest(t: { workId: string; workTitle: string }): string {
  return [
    '【お願い】この会話で話し合った内容を、次の形式で書き出してください。先頭の --- から --- までの見出しはそのまま付け、sourceAI だけあなたの名前に書き換えてください。各項目は箇条書き（- ）で1行1件、理由がある場合は行の最後に（理由：〜）と付けてください。該当がない見出しは消して構いません。',
    '',
    '---',
    'schemaVersion: 1',
    `workId: ${t.workId}`,
    `作品: ${t.workTitle}`,
    'kind: other',
    'sourceAI: （あなたのAIの名前。例：ChatGPT）',
    '---',
    '## 決定事項',
    '- 決まったこと（理由：なぜそう決めたか）',
    '## 未決',
    '- まだ決まっていないこと・次に話し合う論点',
    '## 不採用',
    '- やめた案（理由：なぜやめたか）',
    '## 次の作業',
    '- 次にやること',
  ].join('\n');
}

/** アプリが作った「制作依頼（AIに送る依頼文）」そのものか。AIの返事ではないので、受信箱には入れない */
export function looksLikeRequestText(text: string): boolean {
  const head = text.replace(/^\uFEFF/, '').trimStart().slice(0, 400);
  return /^#\s*制作依頼[:：]/.test(head) || head.includes('これは漫画制作の引き継ぎ資料です');
}

/** 本文にまぎれた振り分けの見出し（--- schemaVersion / workId / kind … ---）を取り除く。
 * AIの返事を見出しごと貼ったときに、正式版や依頼文に見出しが混ざらないようにする */
export function stripReplyHeaders(text: string): string {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim() === '---') {
      let j = i + 1;
      let ok = true;
      let known = 0;
      while (j < lines.length && lines[j].trim() !== '---') {
        const m = lines[j].match(HEADER_LINE);
        if (lines[j].trim() && !m) {
          ok = false;
          break;
        }
        if (m && normKey(m[1])) known++;
        j++;
      }
      if (ok && j < lines.length && known >= 2) {
        i = j;
        continue;
      }
    }
    // 1行につぶれた見出し（「— schemaVersion: 1 requestId: … kind: textname sourceAI: ChatGPT —」）
    if (/^\s*[-—–]{1,3}\s*schemaVersion\s*[:：].*(workId|kind)\s*[:：]/.test(lines[i])) continue;
    out.push(lines[i]);
  }
  return out.join('\n').replace(/^\n+/, '');
}

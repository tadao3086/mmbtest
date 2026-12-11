// MANGA BLOCKING との連携：アプリ（本人）からサーバーの受け渡し箱への操作
import { parseReturnFile, type ReturnFile } from '../lib/nameReturn';
export interface LinkItem {
  id: string;
  title: string;
  meta: { kind: string; workId?: string; workTitle?: string; episodeId?: string; episodeNumber?: number; page?: number; pageCount?: number; batch?: string; projectName?: string };
  size: number;
  createdAt: string;
}
export interface LinkStatus {
  ready: boolean;
  error?: string;
  keepDays: number;
  codes: { id: string; name: string; app?: 'blocking' | 'cb'; createdAt: string; revokedAt: string | null; lastUsedAt: string | null; uses: number }[];
  waiting: LinkItem[];
  arrived: LinkItem[];
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  let r: Response;
  try {
    r = await fetch(path, { ...init, headers: { 'Content-Type': 'application/json', 'X-MMB-Req': '1', ...(init.headers ?? {}) }, credentials: 'same-origin' });
  } catch {
    throw new Error('つながりませんでした（電波を確かめてください）。');
  }
  const body = (await r.json().catch(() => null)) as (T & { ok?: boolean; error?: string }) | null;
  if (r.status === 401) throw new Error('ログインが切れています。開き直してログインしてください。');
  if (!r.ok || !body || body.ok === false) throw new Error(body?.error ?? `うまくいきませんでした（${r.status}）。`);
  return body;
}

export async function linkStatus(): Promise<LinkStatus> {
  let r: Response;
  try {
    r = await fetch('/api/link/status', { credentials: 'same-origin' });
  } catch {
    throw new Error('つながりませんでした（電波を確かめてください）。');
  }
  if (r.status === 401) throw new Error('ログインが切れています。開き直してログインしてください。');
  const b = (await r.json().catch(() => null)) as Partial<LinkStatus> | null;
  if (!b) throw new Error('サーバーの答えを読めませんでした。');
  return { ready: !!b.ready, error: b.error, keepDays: b.keepDays ?? 7, codes: b.codes ?? [], waiting: b.waiting ?? [], arrived: b.arrived ?? [] };
}
export const createLinkCode = (name: string, app: 'blocking' | 'cb' = 'blocking') => call<{ id: string; code: string; paste: string }>('/api/link/codes', { method: 'POST', body: JSON.stringify({ name, app }) });
export const revokeLinkCode = (id: string) => call(`/api/link/codes/${encodeURIComponent(id)}/revoke`, { method: 'POST' });
export const removeLinkItem = (id: string) => call(`/api/link/items/${encodeURIComponent(id)}`, { method: 'DELETE' });

/** 画像ネームの下書き（MANGA BLOCKING の作品ファイル）を受け渡し箱に入れる */
export async function sendToBlocking(title: string, meta: LinkItem['meta'], file: string): Promise<void> {
  await call('/api/link/send', { method: 'POST', body: JSON.stringify({ title, meta, body: file }) });
}

// ---------------- MANGA BLOCKING から届いた画像ネーム ----------------

/** まとめて送られたページを1つにまとめたもの */
export interface ArrivedGroup {
  key: string; // まとめの目印（batch。無ければ1件のID）
  ids: string[];
  projectName: string;
  episodeId?: string; // 送り先の話（MANGA MASTER BASE から送った下書きなら分かる）
  episodeNumber?: number;
  workTitle?: string;
  pages: number[];
  pageCount?: number;
  createdAt: string;
}

export function groupArrived(items: LinkItem[]): ArrivedGroup[] {
  const map = new Map<string, ArrivedGroup>();
  for (const it of items.filter((x) => x.meta.kind === 'name-return')) {
    const key = it.meta.batch ?? it.id;
    const g = map.get(key) ?? { key, ids: [], projectName: it.meta.projectName ?? it.title, episodeId: it.meta.episodeId, episodeNumber: it.meta.episodeNumber, workTitle: it.meta.workTitle, pages: [], pageCount: it.meta.pageCount, createdAt: it.createdAt };
    g.ids.push(it.id);
    if (it.meta.page) g.pages.push(it.meta.page);
    map.set(key, g);
  }
  return [...map.values()].map((g) => ({ ...g, pages: g.pages.sort((a, b) => a - b) })).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

// 送り先が分からないもの（MANGA BLOCKING で作った作品）を、本人が選んだ話に結びつける（この端末だけ）
const ASSIGN = 'mmb-arrival-episode';
function assigned(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(ASSIGN) ?? '{}') as Record<string, string>;
  } catch {
    return {};
  }
}
export function assignArrival(key: string, episodeId: string) {
  try {
    localStorage.setItem(ASSIGN, JSON.stringify({ ...assigned(), [key]: episodeId }));
  } catch {
    /* 無視 */
  }
}
/** 届いたもののうち、この話あてのもの */
export function targetOf(g: ArrivedGroup): string | undefined {
  return assigned()[g.key] ?? g.episodeId;
}

/** 届いたものをまとめて読む（ページごとのファイルを1つにする） */
export async function loadArrived(g: ArrivedGroup): Promise<ReturnFile> {
  const files: ReturnFile[] = [];
  for (const id of g.ids) {
    const { item } = await call<{ item: LinkItem & { body: string } }>(`/api/link/items/${encodeURIComponent(id)}`, { method: 'GET', headers: {} });
    files.push(parseReturnFile(item.body));
  }
  const pages = files.flatMap((f) => f.pages);
  const seen = new Set<number>();
  return { projectName: files[0]?.projectName ?? g.projectName, appVersion: files[0]?.appVersion ?? '', pages: pages.filter((p) => !seen.has(p.page) && seen.add(p.page)).sort((a, b) => a.page - b.page) };
}
/** 取り込み終えた（または要らない）ものを箱から消す */
export async function clearArrived(g: ArrivedGroup) {
  for (const id of g.ids) await removeLinkItem(id).catch(() => undefined);
  try {
    const a = assigned();
    delete a[g.key];
    localStorage.setItem(ASSIGN, JSON.stringify(a));
  } catch {
    /* 無視 */
  }
}

// AIとの直接連携：アプリ（本人）からサーバーへの操作。作品の写しを置くのは、本人が選んだ作品だけ
import { buildBundle } from './bundle';
import { bundleFingerprint } from '../lib/bundle';
import { ingest } from './inbox';
import { serverItemToText, type ServerInboxItem } from '../lib/aiInbox';

export interface AiStatus {
  ok: boolean;
  ready: boolean;
  error?: string;
  bundles: { work_id: string; title: string; updated_at: string; size: number; fingerprint?: string | null }[];
  tokens: { id: string; name: string; ai: string; workIds: string[]; createdAt: string; revokedAt: string | null; lastUsedAt: string | null; uses: number }[];
  inbox: number;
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

export async function aiStatus(): Promise<AiStatus> {
  let r: Response;
  try {
    r = await fetch('/api/ai/status', { credentials: 'same-origin' });
  } catch {
    throw new Error('つながりませんでした（電波を確かめてください）。');
  }
  if (r.status === 401) throw new Error('ログインが切れています。開き直してログインしてください。');
  const body = (await r.json().catch(() => null)) as Partial<AiStatus> | null;
  if (!body) throw new Error('サーバーの答えを読めませんでした。');
  return { ok: !!body.ok, ready: !!body.ready, error: body.error, bundles: body.bundles ?? [], tokens: body.tokens ?? [], inbox: body.inbox ?? 0 };
}

/** 作品の写しを置く（または置き直す）。いまの正式版・キャラ設定・ルール・承認済みの記憶・決定事項など */
export async function shareWork(workId: string): Promise<void> {
  const b = await buildBundle(workId);
  await call(`/api/ai/bundles/${encodeURIComponent(workId)}`, { method: 'PUT', body: JSON.stringify(b) });
}

export type AiFreshness =
  | { state: 'unknown' } // サーバーにつながらない・準備中など（何も出さない）
  | { state: 'unshared' } // この作品は Claude に見せていない
  | { state: 'fresh' | 'stale'; updatedAt: string };

/** この作品の Claude の作品情報が、端末のいまのデータと同じか（古くなっていないか）を調べる */
export async function aiFreshness(workId: string): Promise<AiFreshness> {
  let st: AiStatus;
  try {
    st = await aiStatus();
  } catch {
    return { state: 'unknown' };
  }
  if (!st.ready) return { state: 'unknown' };
  const b = st.bundles.find((x) => x.work_id === workId);
  if (!b) return { state: 'unshared' };
  const mine = await bundleFingerprint(await buildBundle(workId));
  return { state: b.fingerprint && b.fingerprint === mine ? 'fresh' : 'stale', updatedAt: b.updated_at };
}

/** 見せるのをやめる（サーバーの写しを消す。端末のデータは消えない） */
export async function unshareWork(workId: string): Promise<void> {
  await call(`/api/ai/bundles/${encodeURIComponent(workId)}`, { method: 'DELETE' });
}

export async function createAiToken(name: string, ai: string, workIds: string[]): Promise<{ id: string; token: string; url: string }> {
  return call('/api/ai/tokens', { method: 'POST', body: JSON.stringify({ name, ai, workIds }) });
}

/** つないだ住所で読める作品に、1作品を足す・外す（住所はそのまま） */
export async function setTokenWork(tokenId: string, workId: string, on: boolean): Promise<void> {
  await call(`/api/ai/tokens/${encodeURIComponent(tokenId)}/works`, { method: 'POST', body: JSON.stringify({ workId, on }) });
}

/** この作品を、あるAI（Claude・ChatGPT など）に見せているか。作品情報が置いてあり、そのAIの住所で読めるとき */
export function isShownTo(st: AiStatus, workId: string, ai: string): boolean {
  if (!st.bundles.some((b) => b.work_id === workId)) return false;
  return st.tokens.some((t) => !t.revokedAt && t.ai === ai && t.workIds.includes(workId));
}

/** 作品の画面のチェック。オン：作品情報を置き、そのAIの住所すべてで読めるようにする。オフ：そのAIの住所から外し、ほかのAIにも見せていなければ作品情報も消す */
export async function setShownTo(st: AiStatus, workId: string, ai: string, on: boolean): Promise<void> {
  const mine = st.tokens.filter((t) => !t.revokedAt && t.ai === ai);
  if (on) {
    await shareWork(workId);
    for (const t of mine) await setTokenWork(t.id, workId, true);
    return;
  }
  for (const t of mine) if (t.workIds.includes(workId)) await setTokenWork(t.id, workId, false);
  const others = st.tokens.some((t) => !t.revokedAt && t.ai !== ai && t.workIds.includes(workId));
  if (!others) await unshareWork(workId);
}

export async function revokeAiToken(id: string): Promise<void> {
  await call(`/api/ai/tokens/${encodeURIComponent(id)}/revoke`, { method: 'POST' });
}

/** AIから直接届いたものを、アプリの受信箱に入れる（入れられたものだけサーバーから消す） */
export async function pullAiInbox(): Promise<{ got: number; failed: number }> {
  const { items } = await call<{ items: ServerInboxItem[] }>('/api/ai/inbox', { method: 'GET', headers: {} });
  const done: string[] = [];
  let failed = 0;
  for (const x of items) {
    try {
      await ingest(serverItemToText(x), { fileName: `AIから直接（${x.ai}）` });
      done.push(x.id);
    } catch {
      failed++;
    }
  }
  if (done.length) await call('/api/ai/inbox/ack', { method: 'POST', body: JSON.stringify({ ids: done }) });
  return { got: done.length, failed };
}

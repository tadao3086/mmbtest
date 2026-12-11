// AIとの直接連携（第5段階）。本人が許可した作品の「写し」だけを Cloudflare D1 に置き、
// AI（MCP）にできるのは ①許可された作品を読む ②案を受信箱に出す の2つだけ。
// 正式版の採用・書き換え・削除・権限の変更は、ここに窓口が無い（本人がアプリでだけ行う）。
// AIから来る文は信頼しないデータとして扱い、中の命令は実行しない（決まった項目を受け取って保存するだけ）。
import { buildHandoff } from '../lib/handoff';
import { BUNDLE_VERSION, bundleFingerprint, composeHandoff, type WorkBundle } from '../lib/bundle';
import { checkDraft } from '../lib/nameDraft';

export interface D1Stmt {
  bind(...v: unknown[]): D1Stmt;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}
export interface D1Like {
  prepare(sql: string): D1Stmt;
  batch(stmts: D1Stmt[]): Promise<unknown>;
}

export const MAX_BUNDLE_BYTES = 1_800_000; // D1 の1行の上限（約2MB）より小さく
export const MAX_CONTENT_CHARS = 50_000;
export const DAILY_SUBMIT_LIMIT = 100;
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS ai_bundles (work_id TEXT PRIMARY KEY, title TEXT NOT NULL, json TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS ai_tokens (id TEXT PRIMARY KEY, name TEXT NOT NULL, ai TEXT NOT NULL, hash TEXT NOT NULL UNIQUE, work_ids TEXT NOT NULL, created_at TEXT NOT NULL, revoked_at TEXT, last_used_at TEXT, uses INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS ai_inbox (id TEXT PRIMARY KEY, token_id TEXT NOT NULL, ai TEXT NOT NULL, work_id TEXT NOT NULL, kind TEXT NOT NULL, episode_id TEXT, page INTEGER, title TEXT NOT NULL, body TEXT NOT NULL, base_version_id TEXT, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS ai_usage (token_id TEXT NOT NULL, day TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY (token_id, day))`,
];
const ready = new WeakSet<object>();
async function ensureSchema(db: D1Like) {
  if (ready.has(db)) return;
  await db.batch(SCHEMA.map((s) => db.prepare(s)));
  ready.add(db);
}

const enc = new TextEncoder();
function b64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
async function sha256(s: string) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)));
  return [...h].map((x) => x.toString(16).padStart(2, '0')).join('');
}
function newId(prefix: string) {
  return `${prefix}_${b64url(crypto.getRandomValues(new Uint8Array(12)))}`;
}
const nowIso = () => new Date().toISOString();

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

// ---------------- 本人用（ログイン済みのアプリから） ----------------
interface TokenRow {
  id: string;
  name: string;
  ai: string;
  hash: string;
  work_ids: string;
  created_at: string;
  revoked_at: string | null;
  last_used_at: string | null;
  uses: number;
}

/** /api/ai/ 以下。呼ぶ前に、ログイン済みであることを Worker が確かめている */
export async function handleOwnerApi(req: Request, db: D1Like | undefined, path: string, origin: string): Promise<Response> {
  if (!db) return json({ ok: false, ready: false, error: 'データベース（D1）がまだつながっていません。' }, 200);
  // 別のサイトから勝手に操作されないよう、書き込みには専用の見出しを求める
  if (req.method !== 'GET' && req.headers.get('X-MMB-Req') !== '1') return json({ ok: false, error: 'bad request' }, 400);
  await ensureSchema(db);
  const m = (re: RegExp) => path.match(re);

  if (path === '/api/ai/status' && req.method === 'GET') {
    const rows = (await db.prepare('SELECT work_id, title, updated_at, json FROM ai_bundles ORDER BY title').all<{ work_id: string; title: string; updated_at: string; json: string }>()).results;
    // 中身の指紋も返す（アプリ側で、端末のいまのデータと比べて古くなったかを知るため）
    const bundles = await Promise.all(
      rows.map(async (r) => {
        let fingerprint: string | null = null;
        try {
          fingerprint = await bundleFingerprint(JSON.parse(r.json) as WorkBundle);
        } catch {
          fingerprint = null;
        }
        return { work_id: r.work_id, title: r.title, updated_at: r.updated_at, size: enc.encode(r.json).length, fingerprint };
      }),
    );
    const tokens = (await db.prepare('SELECT id, name, ai, work_ids, created_at, revoked_at, last_used_at, uses FROM ai_tokens ORDER BY created_at DESC').all<TokenRow>()).results.map((t) => ({
      id: t.id,
      name: t.name,
      ai: t.ai,
      workIds: JSON.parse(t.work_ids) as string[],
      createdAt: t.created_at,
      revokedAt: t.revoked_at,
      lastUsedAt: t.last_used_at,
      uses: t.uses,
    }));
    const inbox = (await db.prepare('SELECT COUNT(*) AS n FROM ai_inbox').first<{ n: number }>())?.n ?? 0;
    return json({ ok: true, ready: true, bundles, tokens, inbox });
  }

  let mm = m(/^\/api\/ai\/bundles\/([\w-]{1,80})$/);
  if (mm && req.method === 'PUT') {
    const text = await req.text();
    if (enc.encode(text).length > MAX_BUNDLE_BYTES) return json({ ok: false, error: 'この作品は大きすぎて置けません（約1.8MBまで）。' }, 413);
    let b: WorkBundle;
    try {
      b = JSON.parse(text);
    } catch {
      return json({ ok: false, error: '作品情報の形が正しくありません。' }, 400);
    }
    if (b?.bundleVersion !== BUNDLE_VERSION || b.work?.id !== mm[1] || !Array.isArray(b.episodes)) return json({ ok: false, error: '作品情報の形が正しくありません。' }, 400);
    await db
      .prepare('INSERT INTO ai_bundles (work_id, title, json, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(work_id) DO UPDATE SET title = excluded.title, json = excluded.json, updated_at = excluded.updated_at')
      .bind(b.work.id, String(b.work.title).slice(0, 200), text, nowIso())
      .run();
    return json({ ok: true });
  }
  if (mm && req.method === 'DELETE') {
    await db.prepare('DELETE FROM ai_bundles WHERE work_id = ?').bind(mm[1]).run();
    return json({ ok: true });
  }

  if (path === '/api/ai/tokens' && req.method === 'POST') {
    const body = (await req.json().catch(() => null)) as { name?: string; ai?: string; workIds?: string[] } | null;
    const name = String(body?.name ?? '').trim().slice(0, 60);
    const ai = String(body?.ai ?? '').trim().slice(0, 40);
    const workIds = Array.isArray(body?.workIds) ? body!.workIds.filter((x) => typeof x === 'string' && /^[\w-]{1,80}$/.test(x)).slice(0, 200) : [];
    // 見せる作品は、つないだあとに作品の画面のチェックで選ぶ（0件でつないでもよい）
    if (!name || !ai) return json({ ok: false, error: '名前とAIを選んでください。' }, 400);
    const token = `mmb_${b64url(crypto.getRandomValues(new Uint8Array(32)))}`;
    const id = newId('tok');
    await db.prepare('INSERT INTO ai_tokens (id, name, ai, hash, work_ids, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(id, name, ai, await sha256(token), JSON.stringify(workIds), nowIso()).run();
    // 合言葉そのものは保存しない（このとき1回だけ返す）
    return json({ ok: true, id, token, url: `${origin}/mcp/${token}` });
  }
  // 作品の画面のチェック：この住所で読める作品に足す・外す（取り消した住所は変えない）
  mm = m(/^\/api\/ai\/tokens\/([\w-]{1,80})\/works$/);
  if (mm && req.method === 'POST') {
    const body = (await req.json().catch(() => null)) as { workId?: string; on?: boolean } | null;
    const workId = String(body?.workId ?? '');
    if (!/^[\w-]{1,80}$/.test(workId) || typeof body?.on !== 'boolean') return json({ ok: false, error: '作品とオン・オフを指定してください。' }, 400);
    const row = await db.prepare('SELECT work_ids FROM ai_tokens WHERE id = ? AND revoked_at IS NULL').bind(mm[1]).first<{ work_ids: string }>();
    if (!row) return json({ ok: false, error: 'このつなぎ方は見つからないか、取り消されています。' }, 404);
    const ids = (JSON.parse(row.work_ids) as string[]).filter((x) => x !== workId);
    if (body.on) ids.push(workId);
    if (ids.length > 200) return json({ ok: false, error: '見せられる作品は200作品までです。' }, 400);
    await db.prepare('UPDATE ai_tokens SET work_ids = ? WHERE id = ? AND revoked_at IS NULL').bind(JSON.stringify(ids), mm[1]).run();
    return json({ ok: true, workIds: ids });
  }
  mm = m(/^\/api\/ai\/tokens\/([\w-]{1,80})\/revoke$/);
  if (mm && req.method === 'POST') {
    await db.prepare('UPDATE ai_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').bind(nowIso(), mm[1]).run();
    return json({ ok: true });
  }

  if (path === '/api/ai/inbox' && req.method === 'GET') {
    const items = (await db.prepare('SELECT * FROM ai_inbox ORDER BY created_at LIMIT 200').all()).results;
    return json({ ok: true, items });
  }
  if (path === '/api/ai/inbox/ack' && req.method === 'POST') {
    const body = (await req.json().catch(() => null)) as { ids?: string[] } | null;
    const ids = (body?.ids ?? []).filter((x) => typeof x === 'string').slice(0, 200);
    if (ids.length) await db.batch(ids.map((id) => db.prepare('DELETE FROM ai_inbox WHERE id = ?').bind(id)));
    return json({ ok: true, removed: ids.length });
  }
  return json({ ok: false, error: 'not found' }, 404);
}

// ---------------- AI用（MCP） ----------------
const TOOLS = [
  {
    name: 'list_works',
    title: '見せてもらえる作品の一覧',
    description: '本人が見せることを許可した漫画作品の一覧（作品ID・題名・話とページ数・正式版のある場所）を返します。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 'get_handoff',
    title: '引き継ぎ資料を読む',
    description:
      '作品の引き継ぎ資料（正式版・キャラ設定・制作ルール・伏線・時系列・制作記憶・決定事項）を返します。purpose は story（ストーリー）／textname（テキストネーム）／imagename（画像ネームのプロンプト）／namedraft（画像ネームの下書き＝MANGA BLOCKINGで読み込める設計メモ、1話分）／free（相談）／check（整合性の確認）。story・textname・imagename・namedraft では episodeNumber が、textname・imagename では page が必要です。',
    inputSchema: {
      type: 'object',
      properties: {
        workId: { type: 'string' },
        purpose: { type: 'string', enum: ['story', 'textname', 'imagename', 'namedraft', 'free', 'check'] },
        episodeNumber: { type: 'integer', minimum: 1 },
        page: { type: 'integer', minimum: 1 },
        instruction: { type: 'string', description: '頼まれていること（任意）' },
      },
      required: ['workId', 'purpose'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 'submit_proposal',
    title: '案を受信箱に出す',
    description:
      '考えた案を本人の受信箱に出します（候補の登録だけ。正式版は変わりません。採用は本人がアプリで決めます）。kind は story／textname／imagename（画像生成のプロンプト）／namedraft（画像ネームの下書きの設計メモ JSON、1話分。episodeNumber が必要。形が正しくないと直すところが返る）／other（相談・確認の結果。決定事項・未決・不採用・次の作業は「## 未決」などの見出しつき箇条書きで）。',
    inputSchema: {
      type: 'object',
      properties: {
        workId: { type: 'string' },
        kind: { type: 'string', enum: ['story', 'textname', 'imagename', 'namedraft', 'other'] },
        episodeNumber: { type: 'integer', minimum: 1 },
        page: { type: 'integer', minimum: 1 },
        title: { type: 'string', maxLength: 100 },
        content: { type: 'string', maxLength: MAX_CONTENT_CHARS },
        baseVersionId: { type: 'string', description: '見て書いた正式版のID（資料に書かれていれば）' },
      },
      required: ['workId', 'kind', 'content'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
];

interface Caller {
  tokenId: string;
  ai: string;
  workIds: string[];
}

async function authenticate(db: D1Like, token: string | null): Promise<Caller | null> {
  if (!token || !/^mmb_[\w-]{20,100}$/.test(token)) return null;
  const row = await db.prepare('SELECT id, ai, work_ids, revoked_at FROM ai_tokens WHERE hash = ?').bind(await sha256(token)).first<TokenRow>();
  if (!row || row.revoked_at) return null;
  await db.prepare('UPDATE ai_tokens SET last_used_at = ?, uses = uses + 1 WHERE id = ?').bind(nowIso(), row.id).run();
  return { tokenId: row.id, ai: row.ai, workIds: JSON.parse(row.work_ids) };
}

class ToolError extends Error {}

async function loadBundle(db: D1Like, c: Caller, workId: unknown): Promise<WorkBundle> {
  // 許可していない作品は、あるかどうかも教えない
  if (typeof workId !== 'string' || !c.workIds.includes(workId)) throw new ToolError('その作品は見られません（許可されていないか、ありません）。list_works で見られる作品を確かめてください。');
  const row = await db.prepare('SELECT json FROM ai_bundles WHERE work_id = ?').bind(workId).first<{ json: string }>();
  if (!row) throw new ToolError('その作品は見られません（許可されていないか、ありません）。list_works で見られる作品を確かめてください。');
  return JSON.parse(row.json) as WorkBundle;
}

const KIND_JA: Record<string, string> = { story: 'ストーリー', textname: 'テキストネーム', imagename: '画像ネーム', namedraft: '画像ネームの下書き' };

async function callTool(db: D1Like, c: Caller, name: string, args: Record<string, unknown>): Promise<string> {
  if (name === 'list_works') {
    const out: string[] = [];
    for (const id of c.workIds) {
      const row = await db.prepare('SELECT json, updated_at FROM ai_bundles WHERE work_id = ?').bind(id).first<{ json: string; updated_at: string }>();
      if (!row) continue;
      const b = JSON.parse(row.json) as WorkBundle;
      out.push(`## ${b.work.title}（workId: ${b.work.id}・作品情報の更新：${row.updated_at.slice(0, 16).replace('T', ' ')}）`);
      for (const e of b.episodes) {
        const has = Object.keys(e.official).map((k) => {
          const [kind, pg] = k.split('|');
          return pg === 'story' ? KIND_JA[kind] : `${pg}p${KIND_JA[kind]}`;
        });
        out.push(`- 第${e.number}話${e.title ? `「${e.title}」` : ''}（全${e.pageCount}ページ）正式版：${has.length ? has.join('、') : 'まだなし'}`);
      }
    }
    return out.length ? out.join('\n') : '見られる作品はまだありません（本人がアプリで「AIに見せる」を選ぶと見られます）。';
  }
  if (name === 'get_handoff') {
    const b = await loadBundle(db, c, args.workId);
    const purpose = String(args.purpose ?? '');
    if (!['story', 'textname', 'imagename', 'namedraft', 'free', 'check'].includes(purpose)) throw new ToolError('purpose が正しくありません。');
    const ep = typeof args.episodeNumber === 'number' ? b.episodes.find((e) => e.number === args.episodeNumber) : undefined;
    if (args.episodeNumber !== undefined && !ep) throw new ToolError(`第${String(args.episodeNumber)}話はありません。`);
    if (['story', 'textname', 'imagename', 'namedraft'].includes(purpose) && !ep) throw new ToolError('episodeNumber（第何話か）を指定してください。');
    const needPage = purpose === 'textname' || purpose === 'imagename';
    const page = typeof args.page === 'number' ? args.page : null;
    if (needPage && !page) throw new ToolError('page（何ページか）を指定してください。');
    if (page && ep && (page < 1 || page > ep.pageCount)) throw new ToolError(`ページは1〜${ep.pageCount}です。`);
    const data = composeHandoff(
      b,
      { id: `mcp_${c.tokenId}`, purpose: purpose as 'story', episodeId: ep?.id ?? null, page: needPage || purpose === 'free' ? page : null, instruction: String(args.instruction ?? '').slice(0, 2000) || '（会話の中で頼まれていること）', ruleChoice: {} },
      'mcp',
    );
    const note = data.conflicts.length ? `\n\n（注意：同じ項目のルールが重なっているため入れていません：${data.conflicts.map((x) => x.title).join('、')}）` : '';
    return buildHandoff(data, {}) + note;
  }
  if (name === 'submit_proposal') {
    const b = await loadBundle(db, c, args.workId);
    const kind = String(args.kind ?? '');
    if (!['story', 'textname', 'imagename', 'namedraft', 'other'].includes(kind)) throw new ToolError('kind が正しくありません。');
    const content = typeof args.content === 'string' ? args.content : '';
    if (!content.trim()) throw new ToolError('content（本文）が空です。');
    if (content.length > MAX_CONTENT_CHARS) throw new ToolError(`本文が長すぎます（${MAX_CONTENT_CHARS}文字まで）。`);
    const ep = typeof args.episodeNumber === 'number' ? b.episodes.find((e) => e.number === args.episodeNumber) : undefined;
    if (args.episodeNumber !== undefined && !ep) throw new ToolError(`第${String(args.episodeNumber)}話はありません。`);
    if (kind !== 'other' && !ep) throw new ToolError('episodeNumber（第何話か）を指定してください。');
    const page = typeof args.page === 'number' ? args.page : null;
    if ((kind === 'textname' || kind === 'imagename') && !page) throw new ToolError('page（何ページか）を指定してください。');
    if (page && ep && (page < 1 || page > ep.pageCount)) throw new ToolError(`ページは1〜${ep.pageCount}です。`);
    if (kind === 'namedraft') {
      // 設計メモは受け取る前に形を確かめ、直すところを返す（受信箱に壊れたものを入れない）
      const { draft, problems } = checkDraft(content);
      if (problems.length) throw new ToolError(`設計メモに直すところがあります。直して出し直してください：\n${problems.map((x) => `・${x}`).join('\n')}`);
      const over = draft.pages.filter((p) => p.page > ep!.pageCount).map((p) => p.page);
      if (over.length) throw new ToolError(`第${ep!.number}話は全${ep!.pageCount}ページです。${over.join('・')}ページ目は入れないでください。`);
    }
    const day = nowIso().slice(0, 10);
    const used = (await db.prepare('SELECT count FROM ai_usage WHERE token_id = ? AND day = ?').bind(c.tokenId, day).first<{ count: number }>())?.count ?? 0;
    if (used >= DAILY_SUBMIT_LIMIT) throw new ToolError(`今日はこれ以上出せません（1日${DAILY_SUBMIT_LIMIT}件まで）。`);
    const id = newId('aiin');
    const base = typeof args.baseVersionId === 'string' && /^[\w-]{1,80}$/.test(args.baseVersionId) ? args.baseVersionId : null;
    await db.batch([
      db
        .prepare('INSERT INTO ai_inbox (id, token_id, ai, work_id, kind, episode_id, page, title, body, base_version_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(id, c.tokenId, c.ai, b.work.id, kind, kind === 'other' ? (ep?.id ?? null) : ep!.id, kind === 'textname' || kind === 'imagename' ? page : null, String(args.title ?? '').slice(0, 100), content, base, nowIso()),
      db.prepare('INSERT INTO ai_usage (token_id, day, count) VALUES (?, ?, 1) ON CONFLICT(token_id, day) DO UPDATE SET count = count + 1').bind(c.tokenId, day),
    ]);
    return `本人の受信箱に届けました（${b.work.title}${ep ? ` 第${ep.number}話` : ''}${page ? ` ${page}ページ` : ''}・${KIND_JA[kind] ?? '相談・確認'}）。正式版は変わっていません。採用するかは本人がアプリで決めます。`;
  }
  throw new ToolError('そのツールはありません。');
}

interface RpcReq {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

async function rpc(db: D1Like, c: Caller, m: RpcReq): Promise<unknown | null> {
  const isNote = m.id === undefined || m.id === null;
  const ok = (result: unknown) => ({ jsonrpc: '2.0', id: m.id, result });
  const err = (code: number, message: string) => ({ jsonrpc: '2.0', id: m.id ?? null, error: { code, message } });
  if (m.jsonrpc !== '2.0' || typeof m.method !== 'string') return err(-32600, 'Invalid Request');
  switch (m.method) {
    case 'initialize': {
      const want = String((m.params as { protocolVersion?: string } | undefined)?.protocolVersion ?? '');
      return ok({
        protocolVersion: PROTOCOLS.includes(want) ? want : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'manga-master-base', version: '1' },
        instructions:
          '漫画制作の母艦アプリです。list_works で見られる作品を確かめ、get_handoff で引き継ぎ資料を読んでから作業し、できた案は submit_proposal で受信箱に出してください。正式版の採用・書き換え・削除はできません（本人だけが行います）。',
      });
    }
    case 'notifications/initialized':
    case 'notifications/cancelled':
      return null;
    case 'ping':
      return ok({});
    case 'tools/list':
      return ok({ tools: TOOLS });
    case 'tools/call': {
      const p = (m.params ?? {}) as { name?: string; arguments?: Record<string, unknown> };
      try {
        const text = await callTool(db, c, String(p.name ?? ''), p.arguments ?? {});
        return ok({ content: [{ type: 'text', text }] });
      } catch (e) {
        if (e instanceof ToolError) return ok({ content: [{ type: 'text', text: e.message }], isError: true });
        return ok({ content: [{ type: 'text', text: 'うまくいきませんでした。少し待ってからやり直してください。' }], isError: true });
      }
    }
    default:
      return isNote ? null : err(-32601, 'Method not found');
  }
}

/** /mcp/<合言葉> または /mcp（Authorization: Bearer <合言葉>） */
export async function handleMcp(req: Request, db: D1Like | undefined, path: string): Promise<Response> {
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, Authorization, Mcp-Session-Id, Mcp-Protocol-Version', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return new Response('Method Not Allowed', { status: 405, headers: { ...cors, Allow: 'POST' } });
  if (!db) return new Response(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'まだ準備中です' } }), { status: 503, headers: { 'Content-Type': 'application/json', ...cors } });
  await ensureSchema(db);
  const fromPath = path.match(/^\/mcp\/([\w-]{1,120})$/)?.[1] ?? null;
  const fromHeader = (req.headers.get('Authorization') ?? '').match(/^Bearer\s+(\S+)$/i)?.[1] ?? null;
  const caller = await authenticate(db, fromPath ?? fromHeader);
  if (!caller) return new Response(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32001, message: '接続用の住所が正しくないか、取り消されています。' } }), { status: 401, headers: { 'Content-Type': 'application/json', ...cors } });
  const text = await req.text();
  if (text.length > MAX_CONTENT_CHARS * 3) return new Response('Payload Too Large', { status: 413, headers: cors });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }), { status: 400, headers: { 'Content-Type': 'application/json', ...cors } });
  }
  const list = Array.isArray(body) ? body.slice(0, 20) : [body];
  const out = (await Promise.all(list.map((m) => rpc(db, caller, (m ?? {}) as RpcReq)))).filter((x) => x !== null);
  if (out.length === 0) return new Response(null, { status: 202, headers: cors });
  return new Response(JSON.stringify(Array.isArray(body) ? out : out[0]), { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...cors } });
}

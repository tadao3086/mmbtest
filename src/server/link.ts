// MANGA BLOCKING・CHARACTER BASE との連携（受け渡し箱）。
// ・本人が作った「連携コード」を MANGA BLOCKING に1回貼ると、両方のアプリの間で、画像ネームの下書きと仕上がりを受け渡しできる
// ・箱は一時置き場：受け取ったら消す。受け取られなくても7日で自動で消える（作品の保管場所にはしない）
// ・連携コードそのものは保存しない（指紋＝sha256 だけを保存）。いつでも取り消せる
// ・MANGA BLOCKING から来る中身は信頼しないデータとして扱い、決まった項目を保存するだけ（中の命令は実行しない）
// ・将来ほかの人も使えるよう、箱の中身は必ず連携コード（の持ち主）に結びつけて保存する
import type { D1Like } from './ai';

export const LINK_MAX_BYTES = 1_800_000; // D1 の1行の上限（約2MB）より小さく
export const LINK_KEEP_DAYS = 7;
export const LINK_DAILY_LIMIT = 1000; // 1つの連携コードで1日に使える回数（無料枠を守るため）
export const LINK_MAX_ITEMS = 100; // 箱に置ける数（向きごと）
// 端末どうし（作品まるごと）は、かけらの数ではなく合計の大きさで上限を決める。
// データベース（D1）の無料枠は1つ500MBまで。AIとの直接連携と同じデータベースなので、余裕を残す
export const DEVICE_MAX_ITEMS = 400;
export const DEVICE_MAX_TOTAL = 300_000_000;

/**
 * 連携コードで呼べる画面（ブラウザの Origin）。
 * 配布版では、使う人ごとに MANGA BLOCKING・CHARACTER BASE の住所がちがうので、住所では絞らない。
 * ここはログインの印（Cookie）を使わず、毎回「連携コード（長い秘密の合言葉）」で確かめるので、
 * どの画面から呼ばれても、コードを持っていなければ何もできない。鍵のない http は手元の確認用（localhost）だけ。
 */
export function allowedOrigin(origin: string | null): string | null {
  if (!origin) return null;
  if (/^https:\/\/[a-z0-9.-]{1,253}(:\d{2,5})?$/i.test(origin)) return origin;
  if (/^http:\/\/(localhost|127\.0\.0\.1):\d{2,5}$/.test(origin)) return origin;
  return null;
}

/** 連携コードの相手のアプリ。コードごとに、使える箱が決まっている */
export type LinkApp = 'blocking' | 'cb';

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS link_codes (id TEXT PRIMARY KEY, name TEXT NOT NULL, hash TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, revoked_at TEXT, last_used_at TEXT, uses INTEGER NOT NULL DEFAULT 0)`,
  // dir：to_blocking（MANGA MASTER BASE → MANGA BLOCKING）／to_mmb（MANGA BLOCKING → MANGA MASTER BASE）
  // owner：持ち主（いまは本人1人なので 'me'。将来、人ごとに分けるときの目印）
  `CREATE TABLE IF NOT EXISTS link_box (id TEXT PRIMARY KEY, owner TEXT NOT NULL, dir TEXT NOT NULL, title TEXT NOT NULL, meta TEXT NOT NULL, body TEXT NOT NULL, size INTEGER NOT NULL, from_code TEXT, created_at TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS link_box_by_owner ON link_box (owner, dir, created_at)`,
  `CREATE TABLE IF NOT EXISTS link_usage (code_id TEXT NOT NULL, day TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY (code_id, day))`,
];
// あとから足した列：連携コードの相手（blocking＝MANGA BLOCKING／cb＝CHARACTER BASE）。前からあるコードは MANGA BLOCKING
const ADD_APP_COLUMN = `ALTER TABLE link_codes ADD COLUMN app TEXT NOT NULL DEFAULT 'blocking'`;
const OWNER = 'me';
const ready = new WeakSet<object>();
async function ensureSchema(db: D1Like) {
  if (ready.has(db)) return;
  await db.batch(SCHEMA.map((s) => db.prepare(s)));
  // 列がすでにあるときは失敗するので、そのまま進む
  await db.batch([db.prepare(ADD_APP_COLUMN)]).catch(() => {});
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
const newId = (p: string) => `${p}_${b64url(crypto.getRandomValues(new Uint8Array(12)))}`;
const nowIso = () => new Date().toISOString();

function json(data: unknown, status = 200, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra } });
}

/** 7日を過ぎたものを消す（呼ばれるたびに。数が少ないので軽い） */
async function sweep(db: D1Like) {
  const limit = new Date(Date.now() - LINK_KEEP_DAYS * 86400_000).toISOString();
  await db.prepare('DELETE FROM link_box WHERE created_at < ?').bind(limit).run();
}

interface Meta {
  kind: string; // 'name-project'（画像ネームの作品ファイル）／'name-return'（MANGA BLOCKING の仕上がり）
  workId?: string;
  workTitle?: string;
  episodeId?: string;
  episodeNumber?: number;
  page?: number;
  pageCount?: number; // まとめて送ったときの全ページ数
  batch?: string; // まとめて送ったときの目印（同じ目印のものを1つにまとめて取り込む）
  projectName?: string; // MANGA BLOCKING の作品名
  part?: number; // 端末間の送り：何番目のかけらか（大きい作品は分けて送る）
  parts?: number; // 端末間の送り：かけらの数
  device?: string; // 端末間の送り：送った端末の目印（自分が送ったものは自分の一覧に出さない）
  deviceName?: string; // 端末間の送り：送った端末の呼び名（iPhone・Mac など）
}
function cleanMeta(raw: unknown): Meta | null {
  const m = (raw ?? {}) as Record<string, unknown>;
  const kind = String(m.kind ?? '');
  if (!/^[\w-]{1,40}$/.test(kind)) return null;
  const s = (v: unknown, n: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : undefined);
  const id = (v: unknown) => (typeof v === 'string' && /^[\w-]{1,80}$/.test(v) ? v : undefined);
  const num = (v: unknown) => (Number.isInteger(v) && (v as number) > 0 && (v as number) < 10000 ? (v as number) : undefined);
  return {
    kind,
    workId: id(m.workId),
    workTitle: s(m.workTitle, 200),
    episodeId: id(m.episodeId),
    episodeNumber: num(m.episodeNumber),
    page: num(m.page),
    pageCount: num(m.pageCount),
    batch: id(m.batch),
    projectName: s(m.projectName, 200),
    part: num(m.part),
    parts: num(m.parts),
    device: id(m.device),
    deviceName: s(m.deviceName, 40),
  };
}

interface BoxRow {
  id: string;
  dir: string;
  title: string;
  meta: string;
  body?: string;
  size: number;
  created_at: string;
}
const listItem = (r: BoxRow) => ({ id: r.id, title: r.title, meta: JSON.parse(r.meta) as Meta, size: r.size, createdAt: r.created_at });

/**
 * 箱の向き。
 * to_blocking／to_mmb：MANGA MASTER BASE と MANGA BLOCKING の間
 * mmb_device：MANGA MASTER BASE の端末どうし（iPhone ⇄ Mac。本人のログインが必要）
 * blocking_device：MANGA BLOCKING の端末どうし（iPhone ⇄ Mac。連携コードが必要）
 * cb_device：CHARACTER BASE の端末どうし（iPhone ⇄ PC。CHARACTER BASE 用の連携コードが必要）
 */
type BoxDir = 'to_blocking' | 'to_mmb' | 'mmb_device' | 'blocking_device' | 'cb_device';

async function putItem(db: D1Like, dir: BoxDir, input: unknown, fromCode: string | null): Promise<Response | { id: string }> {
  const b = (input ?? {}) as { title?: unknown; meta?: unknown; body?: unknown };
  const title = String(b.title ?? '').trim().slice(0, 200);
  const meta = cleanMeta(b.meta);
  const body = typeof b.body === 'string' ? b.body : '';
  if (!title || !meta || !body) return json({ ok: false, error: '送るものの形が正しくありません。' }, 400);
  const size = enc.encode(body).length;
  if (size > LINK_MAX_BYTES) return json({ ok: false, error: '大きすぎて送れません（約1.8MBまで）。ページを分けて送ってください。' }, 413);
  const st = (await db.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(size), 0) AS total FROM link_box WHERE owner = ? AND dir = ?').bind(OWNER, dir).first<{ n: number; total: number }>()) ?? { n: 0, total: 0 };
  const device = dir === 'mmb_device' || dir === 'blocking_device' || dir === 'cb_device';
  if (st.n >= (device ? DEVICE_MAX_ITEMS : LINK_MAX_ITEMS)) return json({ ok: false, error: '受け渡し箱がいっぱいです。先に受け取ってください。' }, 409);
  if (device && st.total + size > DEVICE_MAX_TOTAL)
    return json({ ok: false, error: '受け渡し箱がいっぱいです（大きな作品が受け取られずに残っています）。先にもう一方の端末で受け取るか、送ったものを取り消してください。' }, 409);
  const id = newId('box');
  await db
    .prepare('INSERT INTO link_box (id, owner, dir, title, meta, body, size, from_code, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, OWNER, dir, title, JSON.stringify(meta), body, size, fromCode, nowIso())
    .run();
  return { id };
}

// ---------------- 本人用（ログイン済みの MANGA MASTER BASE から。/api/link/ 以下） ----------------
export async function handleLinkOwner(req: Request, db: D1Like | undefined, path: string, origin: string): Promise<Response> {
  if (!db) return json({ ok: false, ready: false, error: 'データベース（D1）がまだつながっていません。' }, 200);
  if (req.method !== 'GET' && req.headers.get('X-MMB-Req') !== '1') return json({ ok: false, error: 'bad request' }, 400);
  await ensureSchema(db);
  await sweep(db);
  let mm: RegExpMatchArray | null;

  if (path === '/api/link/status' && req.method === 'GET') {
    const codes = (await db.prepare('SELECT id, name, app, created_at, revoked_at, last_used_at, uses FROM link_codes ORDER BY created_at DESC').all<Record<string, unknown>>()).results.map((c) => ({
      id: c.id,
      name: c.name,
      app: c.app === 'cb' ? 'cb' : 'blocking',
      createdAt: c.created_at,
      revokedAt: c.revoked_at,
      lastUsedAt: c.last_used_at,
      uses: c.uses,
    }));
    const rows = (await db.prepare('SELECT id, dir, title, meta, size, created_at FROM link_box WHERE owner = ? ORDER BY created_at').bind(OWNER).all<BoxRow>()).results;
    return json({
      ok: true,
      ready: true,
      keepDays: LINK_KEEP_DAYS,
      codes,
      waiting: rows.filter((r) => r.dir === 'to_blocking').map(listItem), // MANGA BLOCKING がまだ受け取っていないもの
      arrived: rows.filter((r) => r.dir === 'to_mmb').map(listItem), // MANGA BLOCKING から届いたもの
    });
  }
  if (path === '/api/link/codes' && req.method === 'POST') {
    const body = (await req.json().catch(() => null)) as { name?: string; app?: string } | null;
    const app: LinkApp = body?.app === 'cb' ? 'cb' : 'blocking';
    const name = String(body?.name ?? '').trim().slice(0, 60) || (app === 'cb' ? 'CHARACTER BASE' : 'MANGA BLOCKING');
    const active = (await db.prepare('SELECT COUNT(*) AS n FROM link_codes WHERE revoked_at IS NULL').first<{ n: number }>())?.n ?? 0;
    if (active >= 20) return json({ ok: false, error: '連携コードは20個までです。使っていないものを取り消してください。' }, 400);
    const code = `mmbl_${b64url(crypto.getRandomValues(new Uint8Array(32)))}`;
    const id = newId('lnk');
    await db.prepare('INSERT INTO link_codes (id, name, hash, created_at, app) VALUES (?, ?, ?, ?, ?)').bind(id, name, await sha256(code), nowIso(), app).run();
    // コードそのものは保存しない（このとき1回だけ返す）。貼る文は「住所＋コード」の1つにまとめる
    return json({ ok: true, id, code, paste: `${origin}/link/${code}` });
  }
  if ((mm = path.match(/^\/api\/link\/codes\/([\w-]{1,80})\/revoke$/)) && req.method === 'POST') {
    await db.prepare('UPDATE link_codes SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').bind(nowIso(), mm[1]).run();
    return json({ ok: true });
  }
  // MANGA BLOCKING へ送る
  if (path === '/api/link/send' && req.method === 'POST') {
    const r = await putItem(db, 'to_blocking', await req.json().catch(() => null), null);
    return r instanceof Response ? r : json({ ok: true, id: r.id });
  }
  // ---- 端末どうしの送り・受け取り（iPhone ⇄ Mac）。作品はかけらに分けて入れる ----
  if (path === '/api/link/device/send' && req.method === 'POST') {
    const r = await putItem(db, 'mmb_device', await req.json().catch(() => null), null);
    return r instanceof Response ? r : json({ ok: true, id: r.id });
  }
  if (path === '/api/link/device/items' && req.method === 'GET') {
    const rows = (await db.prepare('SELECT id, dir, title, meta, size, created_at FROM link_box WHERE owner = ? AND dir = ? ORDER BY created_at').bind(OWNER, 'mmb_device').all<BoxRow>()).results;
    return json({ ok: true, keepDays: LINK_KEEP_DAYS, items: rows.map(listItem) });
  }
  // 届いたものの中身を読む／受け取り終えたら消す／送ったものを取り消す（どれも本人の箱の中だけ）
  if ((mm = path.match(/^\/api\/link\/items\/([\w-]{1,80})$/))) {
    if (req.method === 'GET') {
      const r = await db.prepare('SELECT id, dir, title, meta, body, size, created_at FROM link_box WHERE id = ? AND owner = ?').bind(mm[1], OWNER).first<BoxRow>();
      if (!r) return json({ ok: false, error: '見つかりません（受け取り済みか、7日たって消えました）。' }, 404);
      return json({ ok: true, item: { ...listItem(r), dir: r.dir, body: r.body } });
    }
    if (req.method === 'DELETE') {
      await db.prepare('DELETE FROM link_box WHERE id = ? AND owner = ?').bind(mm[1], OWNER).run();
      return json({ ok: true });
    }
  }
  return json({ ok: false, error: 'not found' }, 404);
}

// ---------------- MANGA BLOCKING 用（連携コードで確かめる。/link/v1/ 以下） ----------------
async function authCode(db: D1Like, req: Request): Promise<{ id: string; app: LinkApp } | null> {
  const h = req.headers.get('Authorization') ?? '';
  const code = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  if (!/^mmbl_[\w-]{20,100}$/.test(code)) return null;
  const row = await db.prepare('SELECT id, app FROM link_codes WHERE hash = ? AND revoked_at IS NULL').bind(await sha256(code)).first<{ id: string; app?: string }>();
  return row ? { id: row.id, app: row.app === 'cb' ? 'cb' : 'blocking' } : null;
}

export async function handleLinkPublic(req: Request, db: D1Like | undefined, path: string): Promise<Response> {
  const origin = allowedOrigin(req.headers.get('Origin'));
  const cors: Record<string, string> = origin
    ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Max-Age': '600', Vary: 'Origin' }
    : { Vary: 'Origin' };
  const out = (data: unknown, status = 200) => json(data, status, cors);
  if (req.method === 'OPTIONS') return new Response(null, { status: origin ? 204 : 403, headers: cors });
  // ブラウザから呼ぶときは、https の画面（または手元の確認用）からだけ受け付ける
  if (req.headers.get('Origin') && !origin) return out({ ok: false, error: 'この画面からは使えません。' }, 403);
  if (!db) return out({ ok: false, error: 'MANGA MASTER BASE の受け渡し箱がまだ準備できていません。' }, 503);
  await ensureSchema(db);
  const c = await authCode(db, req);
  if (!c) {
    await new Promise((r) => setTimeout(r, 300));
    return out({ ok: false, error: '連携コードが違うか、取り消されています。MANGA MASTER BASE で作り直して貼り直してください。' }, 401);
  }
  // 使った回数（1日の上限）
  const day = nowIso().slice(0, 10);
  const used = (await db.prepare('SELECT count FROM link_usage WHERE code_id = ? AND day = ?').bind(c.id, day).first<{ count: number }>())?.count ?? 0;
  if (used >= LINK_DAILY_LIMIT) return out({ ok: false, error: '今日はこれ以上使えません（1日の上限）。明日また試してください。' }, 429);
  await db.batch([
    db.prepare('INSERT INTO link_usage (code_id, day, count) VALUES (?, ?, 1) ON CONFLICT(code_id, day) DO UPDATE SET count = count + 1').bind(c.id, day),
    db.prepare('UPDATE link_codes SET last_used_at = ?, uses = uses + 1 WHERE id = ?').bind(nowIso(), c.id),
  ]);
  await sweep(db);
  let mm: RegExpMatchArray | null;

  // ---- CHARACTER BASE 用のコード：CHARACTER BASE の端末どうしの箱だけを使える ----
  if (c.app === 'cb') {
    if (path === '/link/v1/hello' && req.method === 'GET') return out({ ok: true, app: 'manga-master-base', name: 'MANGA MASTER BASE', for: 'cb', keepDays: LINK_KEEP_DAYS });
    if (path === '/link/v1/cb/items' && req.method === 'GET') {
      const rows = (await db.prepare('SELECT id, dir, title, meta, size, created_at FROM link_box WHERE owner = ? AND dir = ? ORDER BY created_at').bind(OWNER, 'cb_device').all<BoxRow>()).results;
      return out({ ok: true, keepDays: LINK_KEEP_DAYS, items: rows.map(listItem) });
    }
    if (path === '/link/v1/cb/items' && req.method === 'POST') {
      const r = await putItem(db, 'cb_device', await req.json().catch(() => null), c.id);
      return r instanceof Response ? new Response(r.body, { status: r.status, headers: { ...Object.fromEntries(r.headers), ...cors } }) : out({ ok: true, id: r.id });
    }
    if ((mm = path.match(/^\/link\/v1\/cb\/items\/([\w-]{1,80})$/)) && req.method === 'GET') {
      const r = await db.prepare('SELECT id, dir, title, meta, body, size, created_at FROM link_box WHERE id = ? AND owner = ? AND dir = ?').bind(mm[1], OWNER, 'cb_device').first<BoxRow>();
      if (!r) return out({ ok: false, error: '見つかりません（受け取り済みか、7日たって消えました）。' }, 404);
      return out({ ok: true, item: { ...listItem(r), body: r.body } });
    }
    if ((mm = path.match(/^\/link\/v1\/cb\/items\/([\w-]{1,80})\/done$/)) && req.method === 'POST') {
      await db.prepare('DELETE FROM link_box WHERE id = ? AND owner = ? AND dir = ?').bind(mm[1], OWNER, 'cb_device').run();
      return out({ ok: true });
    }
    return out({ ok: false, error: 'この連携コードでは使えません（CHARACTER BASE 用のコードです）。' }, 403);
  }
  // MANGA BLOCKING 用のコードでは、CHARACTER BASE の箱は使えない
  if (path.startsWith('/link/v1/cb/')) return out({ ok: false, error: 'この連携コードでは使えません（MANGA BLOCKING 用のコードです）。' }, 403);

  if (path === '/link/v1/hello' && req.method === 'GET') {
    const n = (await db.prepare('SELECT COUNT(*) AS n FROM link_box WHERE owner = ? AND dir = ?').bind(OWNER, 'to_blocking').first<{ n: number }>())?.n ?? 0;
    return out({ ok: true, app: 'manga-master-base', name: 'MANGA MASTER BASE', waiting: n, keepDays: LINK_KEEP_DAYS });
  }
  if (path === '/link/v1/items' && req.method === 'GET') {
    const rows = (await db.prepare('SELECT id, dir, title, meta, size, created_at FROM link_box WHERE owner = ? AND dir = ? ORDER BY created_at').bind(OWNER, 'to_blocking').all<BoxRow>()).results;
    return out({ ok: true, items: rows.map(listItem) });
  }
  if ((mm = path.match(/^\/link\/v1\/items\/([\w-]{1,80})$/)) && req.method === 'GET') {
    const r = await db.prepare('SELECT id, dir, title, meta, body, size, created_at FROM link_box WHERE id = ? AND owner = ? AND dir = ?').bind(mm[1], OWNER, 'to_blocking').first<BoxRow>();
    if (!r) return out({ ok: false, error: '見つかりません（受け取り済みか、7日たって消えました）。' }, 404);
    return out({ ok: true, item: { ...listItem(r), body: r.body } });
  }
  // 受け取り終えた（読み込めた）ら消す。読み込みに失敗したときは呼ばない＝箱に残る
  if ((mm = path.match(/^\/link\/v1\/items\/([\w-]{1,80})\/done$/)) && req.method === 'POST') {
    await db.prepare('DELETE FROM link_box WHERE id = ? AND owner = ? AND dir = ?').bind(mm[1], OWNER, 'to_blocking').run();
    return out({ ok: true });
  }
  // ---- MANGA BLOCKING の端末どうし（iPhone ⇄ Mac）。作品はかけらに分けて入れる ----
  if (path === '/link/v1/device/items' && req.method === 'GET') {
    const rows = (await db.prepare('SELECT id, dir, title, meta, size, created_at FROM link_box WHERE owner = ? AND dir = ? ORDER BY created_at').bind(OWNER, 'blocking_device').all<BoxRow>()).results;
    return out({ ok: true, keepDays: LINK_KEEP_DAYS, items: rows.map(listItem) });
  }
  if (path === '/link/v1/device/items' && req.method === 'POST') {
    const r = await putItem(db, 'blocking_device', await req.json().catch(() => null), c.id);
    return r instanceof Response ? new Response(r.body, { status: r.status, headers: { ...Object.fromEntries(r.headers), ...cors } }) : out({ ok: true, id: r.id });
  }
  if ((mm = path.match(/^\/link\/v1\/device\/items\/([\w-]{1,80})$/)) && req.method === 'GET') {
    const r = await db.prepare('SELECT id, dir, title, meta, body, size, created_at FROM link_box WHERE id = ? AND owner = ? AND dir = ?').bind(mm[1], OWNER, 'blocking_device').first<BoxRow>();
    if (!r) return out({ ok: false, error: '見つかりません（受け取り済みか、7日たって消えました）。' }, 404);
    return out({ ok: true, item: { ...listItem(r), body: r.body } });
  }
  // 受け取り終えた・送るのを取り消したら消す
  if ((mm = path.match(/^\/link\/v1\/device\/items\/([\w-]{1,80})\/done$/)) && req.method === 'POST') {
    await db.prepare('DELETE FROM link_box WHERE id = ? AND owner = ? AND dir = ?').bind(mm[1], OWNER, 'blocking_device').run();
    return out({ ok: true });
  }
  // MANGA BLOCKING から MANGA MASTER BASE へ送る
  if (path === '/link/v1/items' && req.method === 'POST') {
    const r = await putItem(db, 'to_mmb', await req.json().catch(() => null), c.id);
    return r instanceof Response ? new Response(r.body, { status: r.status, headers: { ...Object.fromEntries(r.headers), ...cors } }) : out({ ok: true, id: r.id });
  }
  return out({ ok: false, error: 'not found' }, 404);
}

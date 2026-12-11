// Cloudflare Worker：ログイン（本人認証）。画面・ファイルを返す前に、必ずここでログインを確かめる。
// パスワードは Cloudflare の Secret「APP_PASSWORD」（「Deploy to Cloudflare」の準備画面で入力）。コードには書かない。
// パスワードを変えると、全端末のログインが無効になる（ログインの印をパスワードで署名しているため）。
import { handleMcp, handleOwnerApi, type D1Like } from './server/ai';
import { handleLinkOwner, handleLinkPublic } from './server/link';
import { clearFails, lockedMinutes, recordFail } from './server/loginGuard';

interface Fetcher {
  fetch(req: Request): Promise<Response>;
}
export interface Env {
  ASSETS: Fetcher;
  APP_PASSWORD?: string;
  AI_DB?: D1Like; // AIとの直接連携・受け渡し箱の置き場（D1。配布版はボタンで自動で作られる）
}

const COOKIE = 'mmb_session';
const MAX_AGE = 30 * 24 * 60 * 60; // 30日
/**
 * ログインしていなくても返してよいもの。どれもアプリの部品で、作品データは入っていない
 * （作品データは端末の中にだけある）。画面の控え（サービスワーカー）を新しい版に入れ替えるために、
 * ログイン前でも受け取れる必要がある。画面そのもの（HTML）と /api/ はログインが必要。
 */
const PUBLIC = new Set(['/login', '/api/login', '/api/logout', '/version.json', '/manifest.webmanifest', '/favicon.png', '/apple-touch-icon-v2.png', '/icon-192.png', '/icon-512-v2.png', '/icon-maskable-512.png', '/sw.js', '/registerSW.js']);
export function isPublic(path: string): boolean {
  return PUBLIC.has(path) || path.startsWith('/assets/') || /^\/workbox-[\w-]+\.js$/.test(path);
}
/** ログイン済みの画面（HTML）につける印。サービスワーカーはこの印がある画面だけを控えに保存する（ログイン画面を控えにしない） */
const APP_MARK = 'X-MMB-App'; // export しない（Worker では関数以外を export すると起動しない）

const SECURITY_HEADERS: Record<string, string> = {
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
};

function withHeaders(res: Response, extra: Record<string, string> = {}): Response {
  const r = new Response(res.body, res);
  for (const [k, v] of Object.entries({ ...SECURITY_HEADERS, ...extra })) r.headers.set(k, v);
  return r;
}

const enc = new TextEncoder();

async function hmac(key: string, msg: string): Promise<string> {
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', k, enc.encode(msg));
  return btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** 長さに関係なく同じ時間で比べる */
function safeEqual(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

export async function makeToken(password: string, nowSec = Math.floor(Date.now() / 1000)): Promise<string> {
  const exp = nowSec + MAX_AGE;
  return `v1.${exp}.${await hmac(password, `mmb-session|v1|${exp}`)}`;
}

export async function verifyToken(password: string, token: string | null, nowSec = Math.floor(Date.now() / 1000)): Promise<boolean> {
  if (!token) return false;
  const m = token.match(/^v1\.(\d{1,12})\.([\w-]{20,})$/);
  if (!m) return false;
  const exp = Number(m[1]);
  if (exp < nowSec || exp > nowSec + MAX_AGE + 60) return false;
  return safeEqual(m[2], await hmac(password, `mmb-session|v1|${exp}`));
}

function getCookie(req: Request, name: string): string | null {
  const c = req.headers.get('Cookie') ?? '';
  for (const part of c.split(/;\s*/)) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i) === name) return part.slice(i + 1);
  }
  return null;
}

function safeNext(v: string | null): string {
  return v && v.startsWith('/') && !v.startsWith('//') && !v.startsWith('/login') && !v.startsWith('/api/') ? v : '/';
}

function esc(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export function loginPage(opts: { next: string; error?: string; notSet?: boolean }): Response {
  const body = opts.notSet
    ? `<p class="err">パスワードがまだ決まっていません。Cloudflare の、このアプリ（Worker）の「設定」→「変数とシークレット」に、名前「APP_PASSWORD」の Secret としてパスワードを登録してください（手順は配布ページの説明にあります）。</p>`
    : `<form method="post" action="/api/login">
  <input type="hidden" name="next" value="${esc(opts.next)}">
  <label for="pw">パスワード</label>
  <input id="pw" name="password" type="password" autocomplete="current-password" required autofocus>
  ${opts.error ? `<p class="err" role="alert">${esc(opts.error)}</p>` : ''}
  <button type="submit">ログイン</button>
</form>`;
  const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex,nofollow"><meta name="theme-color" content="#FBFAF6">
<link rel="icon" type="image/png" href="/favicon.png"><link rel="apple-touch-icon" href="/apple-touch-icon-v2.png"><link rel="manifest" href="/manifest.webmanifest">
<title>ログイン｜MANGA MASTER BASE</title>
<style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#FBFAF6;color:#1F1E1B;font-family:-apple-system,BlinkMacSystemFont,"Hiragino Sans","Noto Sans JP",sans-serif;padding:20px}
main{width:100%;max-width:380px;background:#fff;border:2px solid #1F1E1B;border-radius:14px;padding:22px 18px}
h1{font-size:17px;letter-spacing:.06em;margin:0 0 16px}label{display:block;font-weight:700;font-size:14px;margin-bottom:6px}
input[type=password]{width:100%;min-height:48px;font-size:16px;padding:10px 12px;border:2px solid #1F1E1B;border-radius:10px}
button{width:100%;min-height:48px;margin-top:14px;font-size:16px;font-weight:700;color:#fff;background:#1F1E1B;border:0;border-radius:10px}
.err{color:#c0392b;font-size:14px;margin:10px 0 0}
</style></head><body><main><h1>MANGA MASTER BASE</h1>${body}</main></body></html>`;
  return withHeaders(new Response(html, { status: opts.notSet ? 503 : 200, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } }));
}

function linkNotice(): Response {
  const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>連携コード｜MANGA MASTER BASE</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#FBFAF6;color:#1F1E1B;font-family:-apple-system,"Hiragino Sans","Noto Sans JP",sans-serif;padding:20px}main{max-width:380px;background:#fff;border:2px solid #1F1E1B;border-radius:14px;padding:22px 18px;line-height:1.7}</style></head>
<body><main><h1 style="font-size:17px">これは連携コードです</h1><p>この文は開くものではなく、MANGA BLOCKING・CHARACTER BASE の「MANGA MASTER BASE とつなぐ」に貼るものです。人に見せないでください。</p></main></body></html>`;
  return withHeaders(new Response(html, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } }));
}

function json(data: unknown, status = 200): Response {
  return withHeaders(new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }));
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;
    const pw = env.APP_PASSWORD ?? '';
    const secure = url.protocol === 'https:' ? '; Secure' : '';

    if (path === '/api/login' && req.method === 'POST') {
      const form = await req.formData().catch(() => null);
      const next = safeNext((form?.get('next') as string | null) ?? null);
      if (!pw) return loginPage({ next, notSet: true });
      // 何回もまちがえた場所からは、しばらく受け付けない（パスワードが合っていても確かめない）
      const locked = await lockedMinutes(env.AI_DB, req).catch(() => 0);
      if (locked) {
        const r = loginPage({ next, error: `パスワードを何回もまちがえたため、ロック中です。${locked}分ほど待ってから、もう一度試してください。` });
        return new Response(r.body, { status: 429, headers: r.headers });
      }
      const given = String(form?.get('password') ?? '');
      // 同じ時間で比べる（パスワードそのものではなく、署名どうしを比べる）
      const ok = safeEqual(await hmac(pw, 'login-check'), await hmac(given, 'login-check'));
      if (!ok) {
        await new Promise((r) => setTimeout(r, 800)); // 総当たり対策で少し待たせる
        const nowLocked = await recordFail(env.AI_DB, req).catch(() => 0);
        const r = loginPage({
          next,
          error: nowLocked ? `パスワードを何回もまちがえたため、${nowLocked}分ほどロックします。時間をおいてから、もう一度試してください。` : 'パスワードが違います。',
        });
        return new Response(r.body, { status: 401, headers: r.headers });
      }
      await clearFails(env.AI_DB, req).catch(() => {});
      const token = await makeToken(pw);
      return withHeaders(
        new Response(null, {
          status: 303,
          headers: { Location: next, 'Set-Cookie': `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE}${secure}`, 'Cache-Control': 'no-store' },
        }),
      );
    }

    if (path === '/api/logout' && req.method === 'POST') {
      return withHeaders(
        new Response(null, { status: 303, headers: { Location: '/login', 'Set-Cookie': `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`, 'Cache-Control': 'no-store' } }),
      );
    }

    if (path === '/login') {
      if (!pw) return loginPage({ next: '/', notSet: true });
      if (await verifyToken(pw, getCookie(req, COOKIE))) return Response.redirect(new URL(safeNext(url.searchParams.get('next')), url).toString(), 303);
      return loginPage({ next: safeNext(url.searchParams.get('next')) });
    }

    if (isPublic(path)) return withHeaders(await env.ASSETS.fetch(req));

    // 認証の案内は使っていない（合言葉方式）。AIの接続確認が迷わないよう、はっきり「無い」と返す
    if (path.startsWith('/.well-known/oauth')) return withHeaders(new Response('Not Found', { status: 404 }));
    // AIとの直接連携（MCP）：ログインではなく、AIごとの合言葉で確かめる。許可された作品を読むことと、案を受信箱に出すことだけ
    if (path === '/mcp' || path.startsWith('/mcp/')) return withHeaders(await handleMcp(req, env.AI_DB, path));
    // MANGA BLOCKING・CHARACTER BASE との受け渡し箱：ログインではなく、本人が作った連携コードで確かめる
    if (path.startsWith('/link/v1/')) return withHeaders(await handleLinkPublic(req, env.AI_DB, path));
    // 連携コード（貼る文）をブラウザで開いてしまったときの案内。コードの正誤はここでは確かめない
    if (/^\/link\/mmbl_[\w-]{20,100}$/.test(path)) return linkNotice();

    // ここから先はログインが必要。パスワード未登録なら開けない（安全側に倒す）
    const authed = !!pw && (await verifyToken(pw, getCookie(req, COOKIE)));
    if (path === '/api/session') return authed ? json({ ok: true }) : json({ ok: false }, 401);
    if (!authed) {
      const accept = req.headers.get('Accept') ?? '';
      if (req.method === 'GET' && accept.includes('text/html')) {
        if (!pw) return loginPage({ next: '/', notSet: true });
        return withHeaders(Response.redirect(new URL(`/login?next=${encodeURIComponent(path + url.search)}`, url).toString(), 303));
      }
      return json({ ok: false, error: 'login required' }, 401);
    }
    if (path.startsWith('/api/ai/')) return withHeaders(await handleOwnerApi(req, env.AI_DB, path, url.origin));
    if (path.startsWith('/api/link/')) return withHeaders(await handleLinkOwner(req, env.AI_DB, path, url.origin));
    if (path.startsWith('/api/')) return json({ ok: false, error: 'not found' }, 404);
    const res = await env.ASSETS.fetch(req);
    const isHtml = (res.headers.get('Content-Type') ?? '').includes('text/html');
    return withHeaders(res, isHtml ? { [APP_MARK]: '1', 'Cache-Control': 'no-cache' } : {});
  },
};

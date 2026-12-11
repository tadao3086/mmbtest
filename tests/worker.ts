// ログイン（Cloudflare Worker）の自動テスト。架空のパスワードのみ使用
import assert from 'node:assert/strict';
import { fakeD1 } from './fakeD1';
import worker, { isPublic, makeToken, verifyToken } from '../src/worker';
import * as mod from '../src/worker';

const ASSETS = {
  fetch: async (r: Request) => {
    const p = new URL(r.url).pathname;
    const html = !/\.\w+$/.test(p);
    return new Response(`asset:${p}`, { status: 200, headers: { 'Content-Type': html ? 'text/html' : 'application/javascript' } });
  },
};
const PW = 'test-password-for-ci';
const env = { ASSETS, APP_PASSWORD: PW };
const B = 'https://mmb.example.workers.dev';
const html = { Accept: 'text/html' };
let passed = 0;
async function t(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    passed++;
    console.log('  ✓', name);
  } catch (e) {
    console.error('  ✗', name, '\n   ', e);
    process.exitCode = 1;
  }
}
const login = (password: string, next = '/') =>
  worker.fetch(new Request(`${B}/api/login`, { method: 'POST', body: new URLSearchParams({ password, next }), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }), env);

console.log('ログイン（Worker）テスト');
await t('Worker のファイルは関数以外を export しない（Cloudflare で起動しなくなるため）', async () => {
  for (const [k, v] of Object.entries(mod)) if (k !== 'default') assert.equal(typeof v, 'function', k);
});
await t('パスワード未登録なら、画面は開けない（安全側）', async () => {
  const r = await worker.fetch(new Request(`${B}/`, { headers: html }), { ASSETS });
  assert.equal(r.status, 503);
  assert.match(await r.text(), /まだ決まっていません/);
  const a = await worker.fetch(new Request(`${B}/api/session`), { ASSETS });
  assert.equal(a.status, 401);
});
await t('ログインしていないと、画面はログインへ、ファイル・APIは401', async () => {
  const r = await worker.fetch(new Request(`${B}/works`, { headers: html }), env);
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('Location'), `${B}/login?next=%2Fworks`);
  assert.equal((await worker.fetch(new Request(`${B}/api/session`), env)).status, 401);
});
await t('版の確認・アイコンはログイン不要', async () => {
  const r = await worker.fetch(new Request(`${B}/version.json`), env);
  assert.equal(r.status, 200);
  assert.equal(await r.text(), 'asset:/version.json');
});
await t('画面の控えの更新に必要な部品（作品データなし）はログイン不要、画面とAPIはログイン必要', async () => {
  for (const p of ['/sw.js', '/registerSW.js', '/workbox-5ffe50d4.js', '/assets/index-abc.js', '/assets/index-abc.css', '/version.json']) assert.ok(isPublic(p), p);
  for (const p of ['/', '/index.html', '/works', '/api/session', '/settings', '/sw.js.map2']) assert.ok(!isPublic(p), p);
  assert.equal((await worker.fetch(new Request(`${B}/sw.js`), env)).status, 200);
  assert.equal((await worker.fetch(new Request(`${B}/index.html`, { headers: html }), env)).status, 303);
});
await t('違うパスワードは401', async () => {
  const r = await login('wrong');
  assert.equal(r.status, 401);
  assert.equal(r.headers.get('Set-Cookie'), null);
});
await t('正しいパスワードでログイン → 画面・APIが開ける', async () => {
  const r = await login(PW, '/works');
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('Location'), '/works');
  const cookie = r.headers.get('Set-Cookie')!;
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /Secure/);
  assert.match(cookie, /SameSite=Lax/);
  const c = cookie.split(';')[0];
  const page = await worker.fetch(new Request(`${B}/works`, { headers: { ...html, Cookie: c } }), env);
  assert.equal(await page.text(), 'asset:/works');
  assert.equal(page.headers.get('X-Frame-Options'), 'DENY');
  assert.equal(page.headers.get('X-MMB-App'), '1', 'ログイン済みの画面に控え用の印');
  assert.equal((await worker.fetch(new Request(`${B}/api/session`, { headers: { Cookie: c } }), env)).status, 200);
});
await t('パスワードを変えると、前のログインは無効（全端末の締め出し）', async () => {
  const tok = await makeToken(PW);
  assert.equal(await verifyToken(PW, tok), true);
  assert.equal(await verifyToken('new-password', tok), false);
});
await t('期限切れ・書き換えたログインの印は無効', async () => {
  const old = await makeToken(PW, Math.floor(Date.now() / 1000) - 31 * 24 * 3600);
  assert.equal(await verifyToken(PW, old), false);
  const tok = await makeToken(PW);
  const [v, exp, sig] = tok.split('.');
  assert.equal(await verifyToken(PW, `${v}.${Number(exp) + 100}.${sig}`), false);
  assert.equal(await verifyToken(PW, `${tok}x`), false);
  assert.equal(await verifyToken(PW, 'garbage'), false);
});
await t('ログイン後の移動先は自分のサイト内だけ（外へ飛ばされない）', async () => {
  for (const next of ['//evil.example', 'https://evil.example', '/api/logout', 'javascript:alert(1)']) {
    const r = await login(PW, next);
    assert.equal(r.headers.get('Location'), '/', next);
  }
});
await t('同じ場所から5回まちがえたら15分ロック（ほかの場所・正しい後は止めない）', async () => {
  const db = fakeD1();
  const envDb = { ASSETS, APP_PASSWORD: PW, AI_DB: db };
  const tryLogin = (password: string, ip: string) =>
    worker.fetch(new Request(`${B}/api/login`, { method: 'POST', body: new URLSearchParams({ password, next: '/' }), headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'CF-Connecting-IP': ip } }), envDb);
  for (let i = 1; i <= 4; i++) assert.equal((await tryLogin('wrong', '1.1.1.1')).status, 401, `${i}回目`);
  const fifth = await tryLogin('wrong', '1.1.1.1');
  assert.equal(fifth.status, 401);
  assert.match(await fifth.text(), /ロックします/);
  const locked = await tryLogin(PW, '1.1.1.1');
  assert.equal(locked.status, 429, 'ロック中は正しいパスワードでも入れない');
  assert.match(await locked.text(), /ロック中/);
  assert.equal((await tryLogin(PW, '2.2.2.2')).status, 303, 'ほかの場所は入れる');
  // 正しく入れたら、その場所の記録は消える
  await tryLogin('wrong', '3.3.3.3');
  assert.equal((await tryLogin(PW, '3.3.3.3')).status, 303);
  const rows = db.raw.prepare('SELECT * FROM login_fails').all() as any[];
  assert.ok(!JSON.stringify(rows).includes('1.1.1.1'), 'IPアドレスそのものは保存しない');
  assert.equal(rows.length, 1, '正しく入れた場所の記録は消える');
});
await t('ログアウトでログインの印を消す', async () => {
  const r = await worker.fetch(new Request(`${B}/api/logout`, { method: 'POST' }), env);
  assert.equal(r.status, 303);
  assert.match(r.headers.get('Set-Cookie')!, /Max-Age=0/);
});
console.log(`\n${passed} 件成功${process.exitCode ? '（失敗あり）' : ''}`);

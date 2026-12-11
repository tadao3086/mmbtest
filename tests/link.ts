// MANGA BLOCKING との受け渡し箱（連携コード）のサーバー側の自動テスト。架空のデータ・架空のパスワードのみ使用
import assert from 'node:assert/strict';
import worker, { makeToken } from '../src/worker';
import { fakeD1 } from './fakeD1';
import { LINK_MAX_BYTES, allowedOrigin } from '../src/server/link';

const ASSETS = { fetch: async (r: Request) => new Response(`asset:${new URL(r.url).pathname}`, { headers: { 'Content-Type': 'text/html' } }) };
const PW = 'test-password-for-ci';
const B = 'https://mmb.example.workers.dev';
const NB = 'https://manga-name-tool.someone.workers.dev';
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
const db = fakeD1();
const env = { ASSETS, APP_PASSWORD: PW, AI_DB: db };
const cookie = `mmb_session=${await makeToken(PW)}`;
const owner = async (path: string, init: RequestInit = {}) => {
  const r = await worker.fetch(new Request(`${B}${path}`, { ...init, headers: { Cookie: cookie, 'X-MMB-Req': '1', 'Content-Type': 'application/json', ...(init.headers ?? {}) } }), env);
  return { status: r.status, body: (await r.json()) as any };
};
const nb = async (code: string, path: string, init: RequestInit = {}, origin: string | null = NB) => {
  const r = await worker.fetch(
    new Request(`${B}${path}`, { ...init, headers: { Authorization: `Bearer ${code}`, 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}), ...(init.headers ?? {}) } }),
    env,
  );
  return { status: r.status, body: r.status === 204 ? null : ((await r.json()) as any), headers: r.headers };
};
const draft = (n: number) => ({ title: `架空の作品 第${n}話`, meta: { kind: 'name-project', workId: 'w_test', workTitle: '架空の作品', episodeId: `ep_${n}`, episodeNumber: n }, body: JSON.stringify({ app: 'manga-name-tool', n }) });

console.log('受け渡し箱（MANGA BLOCKING 連携）テスト');
let code = '';
let codeId = '';

await t('ログインしていないと、連携コードを作れない', async () => {
  const r = await worker.fetch(new Request(`${B}/api/link/codes`, { method: 'POST', headers: { 'X-MMB-Req': '1' } }), env);
  assert.equal(r.status, 401);
});
await t('連携コードを作ると、コードは1回だけ返り、保存されるのは指紋だけ', async () => {
  const r = await owner('/api/link/codes', { method: 'POST', body: JSON.stringify({ name: 'iPhone' }) });
  assert.equal(r.body.ok, true);
  code = r.body.code;
  codeId = r.body.id;
  assert.match(code, /^mmbl_[\w-]{40,}$/);
  assert.equal(r.body.paste, `${B}/link/${code}`);
  const raw = JSON.stringify(db.raw.prepare('SELECT * FROM link_codes').all());
  assert.ok(!raw.includes(code), 'コードそのものが保存されている');
});
await t('違うコード・形の変なコードは断る', async () => {
  assert.equal((await nb('mmbl_' + 'x'.repeat(43), '/link/v1/hello')).status, 401);
  assert.equal((await nb('not-a-code', '/link/v1/hello')).status, 401);
});
await t('使う人ごとに住所がちがうので、https の画面ならどこからでも呼べる（コードがなければ何もできない）', async () => {
  assert.equal(allowedOrigin('https://manga-name-tool.someone.workers.dev'), 'https://manga-name-tool.someone.workers.dev');
  assert.equal(allowedOrigin('https://character-base.someone.workers.dev'), 'https://character-base.someone.workers.dev');
  assert.equal(allowedOrigin('http://evil.example.com'), null, '鍵のない http は断る');
  assert.equal(allowedOrigin('null'), null);
  assert.equal(allowedOrigin('http://localhost:4173'), 'http://localhost:4173');
  assert.equal((await nb('mmbl_' + 'x'.repeat(43), '/link/v1/hello', {}, 'https://other.example.com')).status, 401, 'コードがなければ断る');
  const pre = await worker.fetch(new Request(`${B}/link/v1/items`, { method: 'OPTIONS', headers: { Origin: NB } }), env);
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('Access-Control-Allow-Origin'), NB);
});
await t('正しいコードでつながる（箱は空）', async () => {
  const r = await nb(code, '/link/v1/hello');
  assert.equal(r.status, 200);
  assert.equal(r.body.waiting, 0);
  assert.equal(r.headers.get('Access-Control-Allow-Origin'), NB);
});
let boxId = '';
await t('MANGA MASTER BASE から送ると、MANGA BLOCKING の一覧に出て、中身を読める', async () => {
  const s = await owner('/api/link/send', { method: 'POST', body: JSON.stringify(draft(1)) });
  assert.equal(s.body.ok, true);
  const l = await nb(code, '/link/v1/items');
  assert.equal(l.body.items.length, 1);
  assert.equal(l.body.items[0].meta.episodeNumber, 1);
  assert.equal(l.body.items[0].body, undefined, '一覧には中身を入れない');
  boxId = l.body.items[0].id;
  const g = await nb(code, `/link/v1/items/${boxId}`);
  assert.equal(JSON.parse(g.body.item.body).n, 1);
});
await t('受け取り終えたら箱から消える', async () => {
  await nb(code, `/link/v1/items/${boxId}/done`, { method: 'POST' });
  assert.equal((await nb(code, '/link/v1/items')).body.items.length, 0);
  assert.equal((await nb(code, `/link/v1/items/${boxId}`)).status, 404);
});
await t('7日を過ぎたものは自動で消える', async () => {
  await owner('/api/link/send', { method: 'POST', body: JSON.stringify(draft(2)) });
  db.raw.prepare("UPDATE link_box SET created_at = '2000-01-01T00:00:00.000Z'").run();
  assert.equal((await nb(code, '/link/v1/items')).body.items.length, 0);
});
await t('MANGA BLOCKING から送ったものは、MANGA MASTER BASE の「届いたもの」に出る', async () => {
  const r = await nb(code, '/link/v1/items', { method: 'POST', body: JSON.stringify({ title: '第1話 3ページ', meta: { kind: 'name-return', workId: 'w_test', episodeNumber: 1, page: 3, pageCount: 4, batch: 'snd_abc', projectName: '架空の作品', evil: 'x' }, body: '{"x":1}' }) });
  assert.equal(r.body.ok, true);
  const st = await owner('/api/link/status');
  assert.equal(st.body.arrived.length, 1);
  assert.equal(st.body.arrived[0].meta.page, 3);
  assert.equal(st.body.arrived[0].meta.batch, 'snd_abc');
  assert.equal(st.body.arrived[0].meta.pageCount, 4);
  assert.equal(st.body.arrived[0].meta.evil, undefined, '決まった項目しか保存しない');
  const it = await owner(`/api/link/items/${st.body.arrived[0].id}`);
  assert.equal(it.body.item.body, '{"x":1}');
  await owner(`/api/link/items/${st.body.arrived[0].id}`, { method: 'DELETE' });
  assert.equal((await owner('/api/link/status')).body.arrived.length, 0);
});
await t('形の変なもの・大きすぎるものは断る', async () => {
  assert.equal((await nb(code, '/link/v1/items', { method: 'POST', body: JSON.stringify({ title: 'x', meta: { kind: 'bad kind!' }, body: 'a' }) })).status, 400);
  assert.equal((await nb(code, '/link/v1/items', { method: 'POST', body: JSON.stringify({ title: 'x', meta: { kind: 'name-return' }, body: 'a'.repeat(LINK_MAX_BYTES + 1) }) })).status, 413);
});
await t('MANGA BLOCKING からは、MANGA MASTER BASE 側の届いたものを読めない・消せない', async () => {
  await nb(code, '/link/v1/items', { method: 'POST', body: JSON.stringify({ title: 't', meta: { kind: 'name-return' }, body: 'b' }) });
  const id = (await owner('/api/link/status')).body.arrived[0].id;
  assert.equal((await nb(code, `/link/v1/items/${id}`)).status, 404);
  await nb(code, `/link/v1/items/${id}/done`, { method: 'POST' });
  assert.equal((await owner('/api/link/status')).body.arrived.length, 1);
});
await t('取り消したコードは、すぐ使えなくなる', async () => {
  await owner(`/api/link/codes/${codeId}/revoke`, { method: 'POST' });
  assert.equal((await nb(code, '/link/v1/hello')).status, 401);
  const st = await owner('/api/link/status');
  assert.ok(st.body.codes[0].revokedAt);
});
await t('貼る文をブラウザで開くと、案内だけが出る（ログイン不要・中身なし）', async () => {
  const r = await worker.fetch(new Request(`${B}/link/${code}`), env);
  assert.equal(r.status, 200);
  assert.match(await r.text(), /連携コードです/);
});

// ---- 端末どうしの送り・受け取り（iPhone ⇄ Mac）----
await t('端末どうし：送ったかけらは本人の一覧にだけ出て、MANGA BLOCKING 側には出ない', async () => {
  const before = (await owner('/api/link/status')).body;
  for (const part of [1, 2]) {
    const r = await owner('/api/link/device/send', { method: 'POST', body: JSON.stringify({ title: '架空の作品', meta: { kind: 'mmb-work', workId: 'w_test', workTitle: '架空の作品', batch: 'snd_test', part, parts: 2, device: 'dev_test1', deviceName: 'iPhone' }, body: `part${part}` }) });
    assert.equal(r.body.ok, true);
  }
  const l = await owner('/api/link/device/items');
  assert.equal(l.body.items.length, 2);
  assert.equal(l.body.items[0].meta.part, 1);
  assert.equal(l.body.items[1].meta.parts, 2);
  assert.equal(l.body.items[0].meta.device, 'dev_test1');
  assert.equal(l.body.items[0].meta.deviceName, 'iPhone');
  const after = (await owner('/api/link/status')).body;
  assert.equal(after.waiting.length, before.waiting.length, 'MANGA BLOCKING あての一覧が増えていない');
  assert.equal(after.arrived.length, before.arrived.length);
  const one = await owner(`/api/link/items/${l.body.items[0].id}`);
  assert.equal(one.body.item.body, 'part1');
  for (const it of l.body.items) await owner(`/api/link/items/${it.id}`, { method: 'DELETE' });
  assert.equal((await owner('/api/link/device/items')).body.items.length, 0);
});
await t('端末どうし：ログインしていないと使えない・大きすぎるかけらは断る', async () => {
  const r = await worker.fetch(new Request(`${B}/api/link/device/items`), env);
  assert.equal(r.status, 401);
  const big = await owner('/api/link/device/send', { method: 'POST', body: JSON.stringify({ title: 'x', meta: { kind: 'mmb-work', batch: 'snd_big', part: 1, parts: 1 }, body: 'x'.repeat(LINK_MAX_BYTES + 1) }) });
  assert.equal(big.status, 413);
});

await t('MANGA BLOCKING の端末どうし：連携コードで入れて、一覧・中身・消すができ、ほかの向きには混ざらない', async () => {
  const c2 = (await owner('/api/link/codes', { method: 'POST', body: JSON.stringify({ name: 'Mac' }) })).body.code;
  for (const part of [1, 2]) {
    const r = await nb(c2, '/link/v1/device/items', { method: 'POST', body: JSON.stringify({ title: '架空のネーム', meta: { kind: 'blocking-project', batch: 'snd_b', part, parts: 2, device: 'dev_iphone', deviceName: 'iPhone', projectName: '架空のネーム' }, body: `p${part}` }) });
    assert.equal(r.body.ok, true);
  }
  const l = await nb(c2, '/link/v1/device/items');
  assert.equal(l.body.items.length, 2);
  assert.equal(l.body.items[1].meta.part, 2);
  assert.equal((await nb(c2, '/link/v1/items')).body.items.length, 0, 'MANGA MASTER BASE からの下書きの一覧に混ざらない');
  assert.equal((await owner('/api/link/device/items')).body.items.length, 0, 'MANGA MASTER BASE の端末どうしの一覧に混ざらない');
  assert.equal((await nb(c2, `/link/v1/device/items/${l.body.items[0].id}`)).body.item.body, 'p1');
  for (const it of l.body.items) assert.equal((await nb(c2, `/link/v1/device/items/${it.id}/done`, { method: 'POST' })).body.ok, true);
  assert.equal((await nb(c2, '/link/v1/device/items')).body.items.length, 0);
  assert.equal((await nb('mmbl_' + 'y'.repeat(43), '/link/v1/device/items')).status, 401);
});

await t('端末どうし：かけらの数は100を超えても入り、合計の大きさで止まる', async () => {
  const { DEVICE_MAX_TOTAL } = await import('../src/server/link');
  const part = 'z'.repeat(1_000_000);
  for (let i = 1; i <= 101; i++) {
    const r = await owner('/api/link/device/send', { method: 'POST', body: JSON.stringify({ title: '架空', meta: { kind: 'mmb-work', batch: 'snd_many', part: i, parts: 101 }, body: i === 1 ? 'z' : 'z'.repeat(10) }) });
    assert.equal(r.body.ok, true, `${i}個目`);
  }
  db.raw.prepare("UPDATE link_box SET size = ? WHERE dir = 'mmb_device' AND id = (SELECT id FROM link_box WHERE dir = 'mmb_device' LIMIT 1)").run(DEVICE_MAX_TOTAL);
  const full = await owner('/api/link/device/send', { method: 'POST', body: JSON.stringify({ title: '架空', meta: { kind: 'mmb-work', batch: 'snd_over', part: 1, parts: 1 }, body: part }) });
  assert.equal(full.status, 409);
  for (const it of (await owner('/api/link/device/items')).body.items) await owner(`/api/link/items/${it.id}`, { method: 'DELETE' });
});

await t('CHARACTER BASE 用のコードは、CHARACTER BASE の箱だけ使える（MANGA BLOCKING 用とは分ける）', async () => {
  const CB = 'https://character-base.someone.workers.dev';
  const r = await owner('/api/link/codes', { method: 'POST', body: JSON.stringify({ app: 'cb', name: 'CB iPhone' }) });
  const cb = r.body.code as string;
  const st = await owner('/api/link/status');
  assert.equal(st.body.codes.find((c: any) => c.id === r.body.id).app, 'cb');
  assert.equal((await nb(cb, '/link/v1/hello', {}, CB)).body.for, 'cb');
  // CB の箱に入れて、受け取って、消す
  const put = await nb(cb, '/link/v1/cb/items', { method: 'POST', body: JSON.stringify({ title: '架空キャラ', meta: { kind: 'cb-data', batch: 'b1', part: 1, parts: 1 }, body: 'cb-body' }) }, CB);
  assert.equal(put.body.ok, true);
  const list = await nb(cb, '/link/v1/cb/items', {}, CB);
  assert.equal(list.body.items.length, 1);
  assert.equal((await nb(cb, `/link/v1/cb/items/${list.body.items[0].id}`, {}, CB)).body.item.body, 'cb-body');
  // MANGA BLOCKING の箱・送り口は使えない
  assert.equal((await nb(cb, '/link/v1/items', {}, CB)).status, 403);
  assert.equal((await nb(cb, '/link/v1/device/items', {}, CB)).status, 403);
  assert.equal((await nb(cb, '/link/v1/items', { method: 'POST', body: JSON.stringify({ title: 'x', meta: { kind: 'name-return' }, body: 'x' }) }, CB)).status, 403);
  // MANGA BLOCKING 用のコードでは CB の箱は見えない
  const bl = (await owner('/api/link/codes', { method: 'POST', body: JSON.stringify({ name: 'BL' }) })).body.code;
  assert.equal((await nb(bl, '/link/v1/cb/items')).status, 403);
  assert.equal((await nb(cb, `/link/v1/cb/items/${list.body.items[0].id}/done`, { method: 'POST' }, CB)).body.ok, true);
  assert.equal((await nb(cb, '/link/v1/cb/items', {}, CB)).body.items.length, 0);
});

console.log(`  ${passed}件 OK`);

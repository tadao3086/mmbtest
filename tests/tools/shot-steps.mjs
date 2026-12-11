// 画面の確認用（撮影のみ）：つないでいるときの「次の一歩」（画像ネーム）。サーバーの答えは架空のもの
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { readFileSync } from 'node:fs';
const OUT = process.argv[2];
const posted = JSON.parse(readFileSync(`/home/claude/work/ret/posted.json`, 'utf8'));
const server = await preview({ preview: { port: 4335, strictPort: true }, logLevel: 'silent' });
const BASE = 'http://localhost:4335';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const page = await (await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true })).newPage();
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
let items = [];
let linked = true;
await page.route('**/api/link/**', async (route) => {
  const p = new URL(route.request().url()).pathname;
  if (p === '/api/link/status') return route.fulfill({ json: { ok: true, ready: true, keepDays: 7, codes: linked ? [{ id: 'l', name: 'x', createdAt: '', revokedAt: null, lastUsedAt: null, uses: 0 }] : [], waiting: [], arrived: items.map(({ body, ...x }) => x) } });
  return route.fulfill({ json: { ok: true } });
});
await page.goto(BASE + '/');
await page.getByRole('button', { name: '作品', exact: true }).click();
await page.getByLabel('作品名').fill('このアプリを使えば今日からマンガ家');
await page.getByRole('button', { name: '登録' }).click();
await page.getByText('✓ 保存済み').waitFor();
await page.getByRole('button', { name: '＋ 第1話を追加' }).click();
await page.getByLabel('ページ数（数字で入力）').fill('2');
await page.getByRole('button', { name: '追加', exact: true }).click();
await page.getByRole('button', { name: '1ページのテキストネーム' }).waitFor();
const epId = new URL(page.url()).pathname.split('/').pop();
// ストーリーとテキストネームは正式版がある状態にする（架空）
await page.evaluate(async (id) => {
  const req = indexedDB.open('manga-master-base');
  const d = await new Promise((r) => (req.onsuccess = () => r(req.result)));
  const tx = d.transaction('episodes', 'readwrite');
  const st = tx.objectStore('episodes');
  const ep = await new Promise((r) => { const q = st.get(id); q.onsuccess = () => r(q.result); });
  ep.official = { 'story|story': 'm1', 'textname|1': 'm2', 'textname|2': 'm3' };
  st.put(ep);
  await new Promise((r) => (tx.oncomplete = r));
}, epId);
const go = async (name) => {
  await page.goto(`${BASE}/episodes/${epId}`); await page.locator('.guide').waitFor(); await page.waitForTimeout(500);
  await page.locator('.next-step-bar').evaluate((e) => e.scrollIntoView({ block: 'start' })); await page.waitForTimeout(200);
  await page.screenshot({ path: `${OUT}/${name}.png` });
};
await go('t1-linked');
items = posted.map((x, i) => ({ id: `box_${i}`, title: x.title, meta: { ...x.meta, episodeId: epId }, size: 1, createdAt: new Date().toISOString(), body: x.body }));
await go('t2-arrived');
linked = false; items = [];
await go('t3-notlinked');
console.log('overflow ok', await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
await b.close(); server.httpServer.close();

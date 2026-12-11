// 画面の確認用（撮影のみ）：MANGA BLOCKING との連携。サーバーの答えは架空のものに差し替える
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { readFileSync } from 'node:fs';
const OUT = process.argv[2] || '/tmp';
const server = await preview({ preview: { port: 4319, strictPort: true }, logLevel: 'silent' });
const BASE = 'http://localhost:4319';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
const page = await ctx.newPage();
const st = { ok: true, ready: true, keepDays: 7, codes: [], waiting: [], arrived: [] };
const sent = [];
await page.route('**/api/link/**', async (route) => {
  const req = route.request();
  const p = new URL(req.url()).pathname;
  if (p === '/api/link/status') return route.fulfill({ json: st });
  if (p === '/api/link/codes') {
    st.codes.unshift({ id: 'lnk_1', name: `MANGA BLOCKING（${new Date().toLocaleDateString('ja-JP')}）`, createdAt: new Date().toISOString(), revokedAt: null, lastUsedAt: null, uses: 0 });
    return route.fulfill({ json: { ok: true, id: 'lnk_1', code: 'mmbl_xxxx', paste: 'https://manga-master-base.example.workers.dev/link/mmbl_Q2xhdWRlLXRlc3QtY29kZS1vbmx5LWZvci1zY3JlZW5zaG90' } });
  }
  if (p === '/api/link/send') {
    const b = JSON.parse(req.postData());
    sent.push(b);
    st.waiting.push({ id: `box_${sent.length}`, title: b.title, meta: b.meta, size: b.body.length, createdAt: new Date().toISOString() });
    return route.fulfill({ json: { ok: true } });
  }
  return route.fulfill({ json: { ok: true } });
});
const shot = (n) => page.screenshot({ path: `${OUT}/${n}.png` });

await page.goto(BASE + '/');
await page.getByRole('button', { name: '作品', exact: true }).click();
await page.getByLabel('作品名').fill('このアプリを使えば今日からマンガ家');
await page.getByRole('button', { name: '登録' }).click();
await page.getByText('✓ 保存済み').waitFor();
await page.getByRole('button', { name: '＋ 第1話を追加' }).click();
await page.getByLabel('ページ数（数字で入力）').fill('4');
await page.getByRole('button', { name: '追加', exact: true }).click();
await page.getByRole('button', { name: '1ページのテキストネーム' }).waitFor();
const wid = await page.evaluate(async () => {
  const req = indexedDB.open('manga-master-base');
  const d = await new Promise((r) => (req.onsuccess = () => r(req.result)));
  const tx = d.transaction(['works', 'episodes'], 'readonly');
  const all = (s) => new Promise((r) => { const q = tx.objectStore(s).getAll(); q.onsuccess = () => r(q.result); });
  const ws = await all('works'); const es = await all('episodes');
  return { w: ws[0].id, e: es[0].id };
});

// 設定 → MANGA BLOCKINGとの連携（まだつないでいない）
await page.goto(BASE + '/settings');
await page.getByText('MANGA BLOCKINGとの連携').first().scrollIntoViewIfNeeded();
await shot('m1-settings');
await page.getByRole('button', { name: 'MANGA BLOCKINGとの連携を開く' }).click();
await page.getByRole('button', { name: '連携コードを作る' }).waitFor();
await shot('m2-page-empty');
await page.getByRole('button', { name: '連携コードを作る' }).click();
await page.getByText('連携コードができました').waitFor();
await shot('m3-code-made');
await page.getByRole('button', { name: /閉じる/ }).first().click().catch(() => page.keyboard.press('Escape'));

// 受信箱：画像ネームの下書き
const draftJson = readFileSync(new URL('../fixtures/name-draft-test-ep1.json', import.meta.url), 'utf8');
await page.getByRole('button', { name: '受信箱', exact: true }).click();
await page.getByRole('button', { name: '貼り付けて取り込む' }).click();
await page.getByLabel('AIの出力').fill(`---\nworkId: ${wid.w}\nepisodeId: ${wid.e}\nkind: namedraft\nsourceAI: Claude\ntitle: 第1話の画像ネーム下書き\n---\n${draftJson}`);
await page.locator('.modal').getByRole('button', { name: '取り込む', exact: true }).click();
const item = page.locator('.inbox-item', { hasText: '第1話の画像ネーム下書き' });
await item.waitFor();
await page.waitForTimeout(400);
await item.scrollIntoViewIfNeeded();
await shot('m4-inbox-draft');
await item.getByRole('button', { name: 'MANGA BLOCKINGへ送る' }).click();
await page.getByText(/MANGA BLOCKINGへ送りました/).waitFor();
await shot('m5-sent');
(await import('node:fs')).writeFileSync(`${OUT}/draft-body.json`, sent[0].body);
console.log('sent', sent.length, sent[0]?.meta, JSON.parse(sent[0].body).app);
await page.goto(BASE + '/blocking');
await page.getByText('まだ受け取っていないもの（1）').waitFor();
await page.waitForTimeout(300);
await shot('m6-page-waiting');
const w = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
console.log('no overflow', w);
await browser.close();
server.httpServer.close();

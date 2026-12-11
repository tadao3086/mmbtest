// 画面の自動テスト：作品の画面の「AIに見せる」欄（サーバーの答えは架空のものに差し替える）
// 使い方：npm run build のあと node tests/browser-ai.mjs（Chrome が必要）
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
// アプリと同じ作品情報の指紋（src/lib/bundle.ts の bundleFingerprint と同じ計算）
const fp = (b) => createHash('sha256').update(JSON.stringify({ ...b, exportedAt: '' })).digest('hex');

const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const OUT = 'tests/screens';
mkdirSync(OUT, { recursive: true });
const server = await preview({ preview: { port: 4318, strictPort: true }, logLevel: 'silent' });
const BASE = 'http://localhost:4318';
const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
let fail = 0;
const ok = (c, msg) => {
  console.log(c ? '  ✓' : '  ✗', msg);
  if (!c) fail++;
};

for (const [label, width, height] of [
  ['iPhone 320px', 320, 568],
  ['iPhone 390px', 390, 844],
]) {
  console.log(`\n${label}`);
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, hasTouch: true });
  const page = await ctx.newPage();
  // 架空のサーバー：つないだ住所（Claude・ChatGPT）と、置いてある作品情報
  const st = { ok: true, ready: true, bundles: [], tokens: [], inbox: 0 };
  const calls = [];
  await page.route('**/api/ai/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const body = req.postData() ? JSON.parse(req.postData()) : null;
    calls.push(`${req.method()} ${url.pathname}`);
    if (url.pathname === '/api/ai/status') return route.fulfill({ json: st });
    let m = url.pathname.match(/^\/api\/ai\/bundles\/(.+)$/);
    if (m && req.method() === 'PUT') {
      st.bundles = st.bundles.filter((b) => b.work_id !== m[1]).concat({ work_id: m[1], title: 't', updated_at: new Date().toISOString(), size: 1, fingerprint: fp(body) });
      return route.fulfill({ json: { ok: true } });
    }
    if (m && req.method() === 'DELETE') {
      st.bundles = st.bundles.filter((b) => b.work_id !== m[1]);
      return route.fulfill({ json: { ok: true } });
    }
    if (url.pathname === '/api/ai/inbox' && req.method() === 'GET') return route.fulfill({ json: { ok: true, items: st.items ?? [] } });
    if (url.pathname === '/api/ai/inbox/ack') {
      st.items = (st.items ?? []).filter((x) => !body.ids.includes(x.id));
      st.inbox = st.items.length;
      return route.fulfill({ json: { ok: true } });
    }
    m = url.pathname.match(/^\/api\/ai\/tokens\/(.+)\/works$/);
    if (m) {
      const t = st.tokens.find((x) => x.id === m[1]);
      t.workIds = t.workIds.filter((x) => x !== body.workId).concat(body.on ? [body.workId] : []);
      return route.fulfill({ json: { ok: true } });
    }
    return route.fulfill({ status: 404, json: { ok: false } });
  });

  await page.goto(BASE + '/works');
  await page.getByLabel('作品名').fill('使い方マンガ');
  await page.getByRole('button', { name: '登録' }).click();
  await page.getByText('次は第1話を作りましょう').waitFor();

  // まだつないでいない
  await page.getByRole('button', { name: 'AIとつなぐ（最初の1回）' }).waitFor();
  ok(true, 'つないでいないときは「AIとつなぐ（最初の1回）」');

  // Claude と ChatGPT につないだ状態にして開き直す
  st.tokens = [
    { id: 'tok_c', name: 'Claude用', ai: 'Claude', workIds: [], createdAt: '', revokedAt: null, lastUsedAt: null, uses: 0 },
    { id: 'tok_g', name: 'ChatGPT用', ai: 'ChatGPT', workIds: [], createdAt: '', revokedAt: null, lastUsedAt: null, uses: 0 },
    { id: 'tok_old', name: '古いClaude用', ai: 'Claude', workIds: [], createdAt: '', revokedAt: '2026-12-01', lastUsedAt: null, uses: 0 },
  ];
  await page.reload();
  const claude = page.getByRole('checkbox', { name: 'Claudeに見せる' });
  const gpt = page.getByRole('checkbox', { name: 'ChatGPTに見せる' });
  await claude.waitFor();
  ok(!(await claude.isChecked()) && !(await gpt.isChecked()), 'AIごとにチェックがあり、最初はどれも入っていない（自動では見せない）');
  const workId = new URL(page.url()).pathname.split('/').pop();

  await claude.check();
  await page.getByText('Claudeに見せるようにしました').waitFor();
  ok(st.tokens[0].workIds.includes(workId), 'Claude にチェック → Claude の住所で読める');
  ok(!st.tokens[1].workIds.includes(workId), 'ChatGPT には見せない');
  ok(!st.tokens[2].workIds.includes(workId), '取り消した住所は変えない');
  ok(st.bundles.some((b) => b.work_id === workId), '作品情報をサーバーに置く');
  await page.getByText(/Claudeの作品情報/).first().waitFor();
  ok(true, 'チェック後、その場で作品情報を更新できる');

  // はみ出し・押しやすさ
  const r = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, w: document.documentElement.clientWidth }));
  ok(r.scroll <= r.w, '横はみ出しなし');
  const box = await page.locator('.ai-check').first().boundingBox();
  ok(box && box.height >= 44, `チェックの行は指で押せる高さ（${box && Math.round(box.height)}px）`);
  await page.locator('.card', { hasText: 'AIに見せる' }).screenshot({ path: `${OUT}/${label.replace(/\s/g, '')}-ai-check.png` });

  await gpt.check();
  await page.getByText('ChatGPTに見せるようにしました').waitFor();
  await claude.uncheck();
  await page.getByText('Claudeに見せるのをやめました（端末の作品データは消えません）').waitFor();
  ok(!st.tokens[0].workIds.includes(workId) && st.bundles.some((b) => b.work_id === workId), 'Claude をやめても、ChatGPT に見せている間は作品情報を残す');
  await gpt.uncheck();
  await page.getByText('ChatGPTに見せるのをやめました（端末の作品データは消えません）').waitFor();
  ok(!st.bundles.some((b) => b.work_id === workId), 'どのAIにも見せなくなったら、サーバーの作品情報を消す');

  // AIから届いた案：下のメニューに数字 → 受信箱を開くと自動で受け取る → 全文 → 登録して採用の画面へ
  await page.getByRole('button', { name: '＋ 第1話を追加' }).click();
  await page.getByRole('button', { name: '追加', exact: true }).click();
  await page.waitForURL(/\/episodes\//);
  const epId = new URL(page.url()).pathname.split('/').pop();
  st.items = [{ id: 'ai_1', ai: 'Claude', work_id: workId, kind: 'story', episode_id: epId, page: null, title: '入口マンガのストーリー', body: '1ページ目：散らかったミミ', base_version_id: null, created_at: new Date().toISOString() }];
  st.inbox = 1;
  await page.getByRole('button', { name: '作品', exact: true }).click();
  await page.locator('.nav-badge', { hasText: '1' }).waitFor();
  ok(true, '下のメニューの受信箱に、届いた件数の数字が出る');
  await page.getByRole('button', { name: '受信箱', exact: true }).click();
  await page.getByText('AIから届いた 1件を受け取りました').waitFor();
  ok(st.inbox === 0, '受信箱を開くと、押さなくても自動で受け取る');
  ok((await page.getByText(/受け取る ›/).count()) === 0, '「受け取る」ボタンはもう出ない');
  await page.locator('.inbox-title-btn', { hasText: '入口マンガのストーリー' }).click();
  await page.locator('.modal pre.raw', { hasText: '散らかったミミ' }).waitFor();
  ok(true, '題名を押すと全文が読める');
  await page.locator('.modal').getByRole('button', { name: '案として登録して、採用の画面を開く' }).click();
  await page.waitForURL(/\/story$/);
  await page.waitForTimeout(800);
  const inView = await page.locator('section.prop').first().evaluate((el) => { const b = el.getBoundingClientRect(); return b.top < innerHeight && b.bottom > 0; });
  ok(inView, '登録した案が画面に見えている（下までスクロールしなくてよい）');
  ok(true, '登録すると、ストーリーの画面（採用ボタンのある画面）が開く');
  await page.screenshot({ path: `${OUT}/${label.replace(/\s/g, '')}-ai-filed.png` });

  // 次の一歩：ストーリーを採用すると、話の画面の帯が「次は テキストネーム」になり、ページを開ける
  await page.getByRole('button', { name: '✓ 採用する' }).first().click();
  await page.getByText(/の案を採用しました/).waitFor();
  // Claude に見せている状態（作品情報は古い）にしておく
  st.tokens[0].workIds = [workId];
  st.bundles = [{ work_id: workId, title: 't', updated_at: new Date().toISOString(), size: 1, fingerprint: 'old' }];
  await page.goto(`${BASE}/episodes/${epId}`);
  const bar = page.locator('.next-step-bar');
  await bar.getByText('次は テキストネーム（0/8ページ済み）').waitFor();
  ok(true, '話の画面：ストーリー採用後、帯が「次は テキストネーム」になる');
  await bar.locator('.guide-step').first().waitFor();
  ok((await bar.getByRole('button', { name: '頼む文をコピー' }).count()) === 1, '話の画面：Claudeに頼む文をコピーできる');
  ok((await bar.locator('.guide-step').count()) >= 3, '話の画面：工程ごとの手順ガイドが出る');
  const r2 = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, w: document.documentElement.clientWidth }));
  ok(r2.scroll <= r2.w, '話の画面：帯があっても横はみ出しなし');
  await page.screenshot({ path: `${OUT}/${label.replace(/\s/g, '')}-next-episode.png` });
  // 手順ガイド：作品情報が古い → 「作品情報を更新」がいまここ。更新すると「Claudeに頼む」がいまここ
  const nowStep = () => bar.locator('.guide-step.now .guide-title').innerText();
  ok((await nowStep()).startsWith('Claudeの作品情報を更新'), `手順ガイド：採用のあとは「作品情報を更新」がいまここ（${await nowStep()}）`);
  await bar.getByRole('button', { name: '作品情報を更新' }).click();
  await page.getByText('Claudeの作品情報を更新しました').waitFor();
  await page.waitForFunction(() => document.querySelector('.guide-step.now .guide-title')?.textContent?.startsWith('Claudeに頼む'));
  ok(true, '手順ガイド：更新すると「Claudeに頼む」がいまここになる');
  ok((await page.locator('.ai-sync').count()) === 0, '手順ガイドがあるときは、作品情報の帯を重ねて出さない');
  // Claude からテキストネームが届く → 受信箱 → 登録 → 話の画面に戻ると「1ページ目を採用」がいまここ
  st.items = [{ id: 'ai_2', ai: 'Claude', work_id: workId, kind: 'textname', episode_id: epId, page: 1, title: '1ページのテキストネーム', body: '1コマ目：夜の部屋', base_version_id: null, created_at: new Date().toISOString() }];
  st.inbox = 1;
  await bar.getByRole('button', { name: '受信箱を開く ›' }).click();
  await page.getByText('AIから届いた 1件を受け取りました').waitFor();
  await page.locator('.inbox-item', { hasText: '1ページのテキストネーム' }).getByRole('button', { name: '案として登録' }).click();
  await page.waitForURL(/\/p\/1\/textname$/);
  await page.goto(`${BASE}/episodes/${epId}`);
  await page.waitForFunction(() => document.querySelector('.guide-step.now .guide-title')?.textContent?.startsWith('1ページ目を採用'));
  ok(true, '手順ガイド：案が入ると「1ページ目を採用」がいまここ');
  await page.screenshot({ path: `${OUT}/${label.replace(/\s/g, '')}-guide-text.png`, fullPage: true });
  await page.locator('.next-step-bar').getByRole('button', { name: '1ページ目を開く ›' }).click();
  await page.waitForURL(/\/p\/1\/textname$/);
  ok(true, '帯のボタンで、次の作業の画面（1ページのテキストネーム）が開く');
  await page.goto(`${BASE}/works/${workId}`);
  await page.locator('.next-step-bar').getByText('第1話：次は テキストネーム（0/8ページ済み）').waitFor();
  ok(true, '作品の画面：一番上に次の一歩');
  await page.screenshot({ path: `${OUT}/${label.replace(/\s/g, '')}-next-work.png` });
  await page.goto(`${BASE}/`);
  await page.locator('.next-home', { hasText: '使い方マンガ' }).getByText('第1話：次は テキストネーム（0/8ページ済み）').waitFor();
  ok(true, 'ホーム：作品ごとの次の一歩');
  await page.screenshot({ path: `${OUT}/${label.replace(/\s/g, '')}-next-home.png` });
  await ctx.close();
}

await browser.close();
await server.close();
console.log(fail ? `\n失敗 ${fail} 件` : '\nすべて成功');
process.exit(fail ? 1 : 0);

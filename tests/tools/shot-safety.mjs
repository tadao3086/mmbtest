// 画面の確認用（撮影のみ）：Safari のまま使っている人への案内とバックアップの注意
import { chromium } from 'playwright-core';
import { preview } from 'vite';
const OUT = process.argv[2] || '/tmp';
const server = await preview({ preview: { port: 4333, strictPort: true }, logLevel: 'silent' });
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
for (const [w, h, tag] of [[390, 844, '390'], [320, 568, '320']]) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
  const p = await ctx.newPage();
  await p.goto('http://localhost:4333/'); await p.getByText('次の制作').waitFor(); await p.waitForTimeout(400);
  await p.screenshot({ path: `${OUT}/s1-home-${tag}.png` });
  console.log(tag, 'overflow ok', await p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
  if (tag === '390') {
    await p.locator('.safari-main').click(); await p.waitForTimeout(300);
    await p.screenshot({ path: `${OUT}/s2-modal.png` });
    await p.getByRole('button', { name: 'わかった' }).click();
    await p.getByRole('button', { name: '7日後にまた知らせる' }).click(); await p.waitForTimeout(200);
    await p.screenshot({ path: `${OUT}/s3-after-later.png` });
    await p.goto('http://localhost:4333/settings'); await p.getByRole('heading', { name: 'バックアップ（ZIP）' }).evaluate((e) => e.scrollIntoView({ block: 'start' })); await p.waitForTimeout(300);
    await p.screenshot({ path: `${OUT}/s4-backup.png` });
  }
  await ctx.close();
}
await b.close(); server.httpServer.close();

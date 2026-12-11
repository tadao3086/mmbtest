// 本物の Worker（wrangler dev）でログインの流れを確認する。使い方：wrangler dev を 8799 で起動してから実行
import { chromium } from 'playwright-core';
const B = process.env.BASE || 'http://127.0.0.1:8799';
const PW = process.env.PW || 'e2e-test-pass';
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
let fail = 0;
const ok = (c, m) => (console.log(c ? '  ✓' : '  ✗', m), c || fail++);
for (const w of [320, 390]) {
  const p = await b.newPage({ viewport: { width: w, height: 700 }, deviceScaleFactor: 2 });
  await p.goto(B + '/works');
  ok(p.url().includes('/login'), `${w}px：ログインしていないとログイン画面へ`);
  await p.screenshot({ path: `tests/screens/login-${w}.png` });
  await p.fill('#pw', 'wrong');
  await p.click('button[type=submit]');
  await p.getByText('パスワードが違います').waitFor();
  ok(true, '違うパスワードは入れない');
  await p.fill('#pw', PW);
  await p.click('button[type=submit]');
  await p.waitForURL('**/works');
  await p.getByText('新しい作品').waitFor();
  ok(true, 'ログインすると元の画面（作品）が開く');
  await p.reload();
  await p.getByText('新しい作品').waitFor();
  ok(true, '開き直してもログインしたまま');
  await p.goto(B + '/settings');
  await p.getByRole('button', { name: 'ログアウト' }).click();
  await p.locator('.modal').getByRole('button', { name: 'ログアウト' }).click();
  await p.waitForURL('**/login');
  ok(true, 'ログアウトするとログイン画面へ');
  await p.goto(B + '/');
  ok(p.url().includes('/login'), 'ログアウト後は中に入れない');
  await p.close();
}
await b.close();
console.log(fail ? `失敗 ${fail}` : 'すべて成功');
process.exit(fail ? 1 : 0);

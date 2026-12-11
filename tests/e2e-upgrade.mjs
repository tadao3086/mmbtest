// 古い版（0.3.0、ログインなし）の画面の控えが入ったiPhoneが、新しい版へ入れ替わってログイン画面が出るかを確かめる
// 使い方：node tests/e2e-upgrade.mjs <古い版のフォルダ> <新しい版のフォルダ>（それぞれ dist と wrangler.jsonc 入り）
import { chromium } from 'playwright-core';
import { spawn, spawnSync } from 'node:child_process';
const [oldDir, newDir] = process.argv.slice(2);
const B = 'http://127.0.0.1:8799';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function serve(dir) {
  const p = spawn('npx', ['-y', 'wrangler@4', 'dev', '--port', '8799', '--ip', '127.0.0.1'], { cwd: dir, stdio: 'ignore', detached: true });
  for (let i = 0; i < 60; i++) {
    await sleep(1000);
    try { if ((await fetch(B + '/version.json')).ok) return p; } catch {}
  }
  throw new Error('起動しない');
}
const stop = (p) => {
  try { process.kill(-p.pid); } catch {}
  spawnSync('pkill', ['-f', 'workerd']);
  spawnSync('pkill', ['-f', 'wrangler']);
};
let fail = 0;
const ok = (c, m) => (console.log(c ? '  ✓' : '  ✗', m), c || fail++);
const b = await chromium.launchPersistentContext('/tmp/e2e-profile', { executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], viewport: { width: 390, height: 800 } });
const page = b.pages()[0] ?? (await b.newPage());

let srv = await serve(oldDir);
await page.goto(B + '/');
await page.getByText('次の制作').waitFor();
await page.waitForFunction(() => navigator.serviceWorker?.controller != null, null, { timeout: 20000 }).catch(() => {});
await page.reload();
await page.getByText('次の制作').waitFor();
ok(await page.evaluate(() => !!navigator.serviceWorker.controller), '古い版（0.3.0）の画面の控えが入った状態を再現');
await page.getByRole('button', { name: '作品', exact: true }).click();
await page.getByLabel('作品名').fill('移行テスト作品');
await page.getByRole('button', { name: '登録' }).click();
await page.getByText('✓ 保存済み').waitFor();
stop(srv);
await sleep(4000);

srv = await serve(newDir);
// iPhoneで開き直すのと同じ：何度か開き直す
let sawLogin = false;
for (let i = 0; i < 6 && !sawLogin; i++) {
  await page.goto(B + '/').catch(() => {});
  await sleep(2500);
  sawLogin = page.url().includes('/login') || (await page.locator('#pw').count()) > 0;
}
ok(sawLogin, '新しい版に入れ替わり、ログイン画面が出る');
await page.goto(B + '/version.json');
ok((await page.content()).includes('0.4.1'), 'version.json が開け、0.4.1 と出る');
await page.goto(B + '/login');
await page.fill('#pw', 'e2e-test-pass');
await page.click('button[type=submit]');
await page.getByText('次の制作').waitFor();
await page.goto(B + '/works');
await page.getByText('移行テスト作品').waitFor();
ok(true, 'ログイン後、前に保存した作品がそのまま残っている');
await sleep(2000);
await b.setOffline(true);
await page.goto(B + '/settings').catch(() => {});
await page.getByText('アプリの版').waitFor({ timeout: 10000 }).then(() => ok(true, 'オフラインでも控えから開ける')).catch(() => ok(false, 'オフラインでも控えから開ける'));
await b.setOffline(false);
stop(srv);
await b.close();
console.log(fail ? `失敗 ${fail}` : 'すべて成功');
process.exit(fail ? 1 : 0);

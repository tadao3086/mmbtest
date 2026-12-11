import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
// 画面の自動テスト：iPhone幅（320px・390px）とMac幅で、はみ出し・押せないボタン・再読み込み後のデータ保持を確認
// 使い方：npm run build のあと npm run test:browser（Chrome が必要）
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { mkdirSync } from 'node:fs';

const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const OUT = 'tests/screens';
mkdirSync('tests/out', { recursive: true });
// 架空の画像（2x2の白いPNG）
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8//8/AwMDAxMDAwMDAwAkBgMBmjCi+wAAAABJRU5ErkJggg==', 'base64');
mkdirSync(OUT, { recursive: true });

const server = await preview({ preview: { port: 4317, strictPort: true }, logLevel: 'silent' });
const BASE = 'http://localhost:4317';
const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
let fail = 0;
const ok = (c, msg) => {
  console.log(c ? '  ✓' : '  ✗', msg);
  if (!c) fail++;
};

async function noOverflow(page, label) {
  const r = await page.evaluate(() => {
    const w = document.documentElement.clientWidth;
    const bad = [...document.querySelectorAll('body *')]
      .filter((el) => {
        const b = el.getBoundingClientRect();
        return b.width > 0 && (b.right > w + 1 || b.left < -1);
      })
      .map((el) => el.className || el.tagName)
      .slice(0, 5);
    return { scroll: document.documentElement.scrollWidth, w, bad };
  });
  ok(r.scroll <= r.w && r.bad.length === 0, `${label}：横はみ出しなし ${r.bad.length ? JSON.stringify(r.bad) : ''}`);
  // 押しにくい小さなボタンがないか（iPhoneで指で押せる大きさ：高さ36px以上）
  const small = await page.evaluate(() =>
    [...document.querySelectorAll('button:not(.img-btn), select, input:not([type=hidden]):not(.visually-hidden):not(.check input):not(.diff-pick input), textarea, summary')]
      .filter((el) => {
        const b = el.getBoundingClientRect();
        const st = getComputedStyle(el);
        return b.width > 0 && b.height > 0 && st.visibility !== 'hidden' && !el.closest('.visually-hidden') && b.height < 35.5;
      })
      .map((el) => `${el.tagName}.${el.className}「${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 12)}」${Math.round(el.getBoundingClientRect().height)}px`)
      .slice(0, 6),
  );
  ok(small.length === 0, `${label}：小さすぎるボタンなし ${small.length ? JSON.stringify(small) : ''}`);
}

for (const [label, width, height] of [
  ['iPhone 320px', 320, 568],
  ['iPhone 390px', 390, 844],
  ['Mac 1280px', 1280, 800],
]) {
  console.log(`\n${label}`);
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, hasTouch: width < 600, permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const tag = label.replace(/\s/g, '');

  await page.goto(BASE + '/');
  await page.getByText('次の制作').waitFor();
  await noOverflow(page, 'ホーム（空）');
  await page.screenshot({ path: `${OUT}/${tag}-1-home-empty.png`, fullPage: true });

  // 作品を登録
  await page.getByRole('button', { name: '作品', exact: true }).click();
  await page.getByLabel('作品名').fill('ココロノート小学校（テスト）');
  await page.getByRole('button', { name: '登録' }).click();
  await page.getByText('✓ 保存済み').waitFor();
  ok(/\/works\/work_/.test(page.url()), '登録後に作品画面へ移動');
  await page.getByRole('radio', { name: '制作中' }).click();
  await page.getByPlaceholder('例：第3話').fill('第2話の脚本をClaudeに依頼する');
  await page.waitForTimeout(1200);
  await noOverflow(page, '作品画面');
  await page.screenshot({ path: `${OUT}/${tag}-2-work.png`, fullPage: true });

  // 作品の設計（自動保存）
  await page.getByLabel('テーマ').fill('本当の友だちって何だろう');
  await page.getByLabel('長期構成').fill('1〜5話 出会い編');
  await page.waitForTimeout(1200);

  // 話を追加 → 案を追加・採用
  await page.getByText('次は第1話を作りましょう').waitFor();
  ok((await page.getByRole('button', { name: '＋ 話を追加' }).count()) === 0, '話がないときは、右上の小さな追加ボタンではなく「＋ 第1話を追加」だけを出す');
  await page.getByRole('button', { name: '＋ 第1話を追加' }).click();
  await page.getByRole('radio', { name: '6ページ' }).click();
  ok((await page.getByLabel('ページ数（数字で入力）').inputValue()) === '6', 'ページ数のボタンを押すと欄にも入る');
  await page.getByLabel('ページ数（数字で入力）').fill('４'); // 全角でも入る
  ok((await page.getByRole('radio', { name: '4ページ' }).getAttribute('aria-checked')) === 'true', '欄に入れた数のボタンが選ばれた状態になる');
  await page.getByRole('button', { name: '追加', exact: true }).click();
  // 追加したら、その話の画面がそのまま開く
  await page.getByRole('button', { name: '1ページのテキストネーム' }).waitFor();
  ok(/\/episodes\//.test(page.url()), '話を追加すると、その話の画面が開く');
  await page.getByRole('button', { name: '1ページのテキストネーム' }).click();
  for (const [ai, text] of [['ChatGPT', '1コマ目：教室。DAOちゃん「今日こそ言うんだ…！」'], ['Claude', '1コマ目：廊下。DAOちゃんは拳を握る（セリフなし）']]) {
    await page.getByRole('button', { name: ai === 'ChatGPT' ? '＋ AIの案を追加' : '＋ 他のAIの案を追加' }).click();
    await page.getByRole('radio', { name: ai, exact: true }).click();
    await page.locator('.modal textarea').first().fill(text);
    await page.getByRole('button', { name: '追加する' }).click();
    await page.getByText(text).waitFor();
  }
  {
    await page.locator('section.prop').nth(1).waitFor();
    const ais = await page.locator('section.prop .ai-tag').allTextContents();
    ok(ais.join(',') === 'ChatGPT,Claude', `案は追加した順に下へ並ぶ（${ais.join(',')}）`);
  }
  await page.locator('section.prop', { hasText: 'ChatGPT' }).getByRole('button', { name: '✓ 採用する' }).click();
  await page.locator('section.prop-adopted', { hasText: 'ChatGPT' }).waitFor();
  await page.locator('section.prop', { hasText: 'Claude' }).getByRole('button', { name: '✓ 採用する' }).click();
  await page.locator('section.prop-adopted', { hasText: 'Claude' }).waitFor();
  ok((await page.locator('section.prop-adopted').count()) === 1, '採用は1枠に1つ（前の採用は検討中に戻る）');
  await page.locator('section.prop', { hasText: 'ChatGPT' }).getByRole('button', { name: '📝 メモ' }).click();
  await page.getByLabel('メモ').fill('セリフはこちらが好き');
  await page.getByRole('button', { name: 'メモを保存' }).click();
  await page.getByText('📝 セリフはこちらが好き').waitFor();
  // 正式版：採用した案が正式版になる → 手直し（自動保存）→ 履歴から前の版に戻す
  await page.locator('section.official').getByText('第2版').waitFor();
  ok((await page.locator('section.official').getByText('1コマ目：廊下').count()) === 1, '採用した案が正式版になる');
  await page.getByRole('button', { name: '✏️ 手直し' }).click();
  await page.getByLabel('正式版の本文').fill('1コマ目：廊下。DAOちゃんは拳を握る（手直し済み）');
  await page.getByText('✓ 保存済み').first().waitFor();
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: '完了' }).click();
  await page.locator('section.official').getByText('第3版').waitFor();
  ok((await page.locator('section.official').getByText('手直し済み').count()) === 1, '手直しが正式版に入る');
  await page.getByRole('button', { name: /版の履歴/ }).click();
  await page.locator('.ver', { hasText: '第2版' }).getByRole('button', { name: 'いまとの違い' }).click();
  await page.locator('.diff').waitFor();
  await noOverflow(page, '版の履歴');
  await page.screenshot({ path: `${OUT}/${tag}-13-history.png` });
  await page.locator('.ver', { hasText: '第2版' }).getByRole('button', { name: 'この版に戻す' }).click();
  await page.locator('.modal').last().getByRole('button', { name: '戻す' }).click();
  await page.locator('section.official').getByText('第4版').waitFor();
  ok((await page.locator('section.official').getByText('手直し済み').count()) === 0, '前の版に戻せる');
  await noOverflow(page, '案の比較');
  await page.screenshot({ path: `${OUT}/${tag}-6-slot.png`, fullPage: true });
  // 画像ネーム
  await page.getByRole('tab', { name: '画像ネーム' }).click();
  await page.getByRole('button', { name: '＋ AIの案を追加' }).click();
  await page.getByRole('radio', { name: 'その他' }).click();
  await page.getByLabel('AIの名前').fill('ChatGPT Image');
  await page.locator('.modal textarea').first().fill('白黒マンガ、窓際のDAOちゃんが拳を握る、正面アップ');
  await page.locator('input[type=file]').setInputFiles({ name: 'p1.png', mimeType: 'image/png', buffer: PNG });
  await page.getByRole('button', { name: '追加する' }).click();
  await page.locator('section.prop img').waitFor();
  await page.getByRole('button', { name: '✓ 採用する' }).click();
  await page.locator('section.prop-adopted').waitFor();
  // 完成原稿：大きい絵は縮めて登録、3枚まで、採用は1枚、削除できる
  await page.getByRole('tab', { name: '完成原稿' }).click();
  await page.getByText('まだ採用した絵はありません').waitFor();
  // 作画用に書き出す：採用したテキストネーム・画像ネームの画像は出る、作画指示文は未登録
  await page.getByText('（3/3 そろっています）').waitFor();
  ok((await page.locator('.kit-item', { hasText: '③ AIへの指示文' }).getByText('画像ネームの文').count()) === 1, '作画用に書き出す：③は採用した画像ネームの文章（ページごと）を使う');
  ok((await page.locator('.kit-img').count()) === 1, '作画用に書き出す：採用した画像ネームの画像が出る');
  ok((await page.locator('.kit-item', { hasText: '① テキストネーム' }).locator('.kit-text').count()) === 1, '作画用に書き出す：テキストネームの採用版が出る');
  // 書き出しから外す（正式版は消えない）→ 3点の数が減り、戻すと元どおり
  await page.locator('.kit-item', { hasText: '② 画像ネームの画像' }).getByRole('button', { name: '画像ネームの画像を書き出しから削除' }).click();
  await page.getByText('（2/3 そろっています）').waitFor();
  ok((await page.locator('.kit-img').count()) === 0 && (await page.getByText('今回の書き出しから「画像ネームの画像」を外しました').count()) === 1, '作画用に書き出す：画像ネームの画像を今回の書き出しから外せる');
  await noOverflow(page, '完成原稿（画像を外した）');
  await page.getByRole('button', { name: '↩ 書き出しに戻す' }).click();
  await page.getByText('（3/3 そろっています）').waitFor();
  ok((await page.locator('.kit-img').count()) === 1, '作画用に書き出す：戻すと画像が元どおり出る');
  // ③ AIへの指示文も🗑で外せる（正式版は消えない）
  await page.getByRole('button', { name: 'AIへの指示文を書き出しから削除' }).click();
  await page.getByText('（2/3 そろっています）').waitFor();
  ok((await page.getByText('今回の書き出しから「AIへの指示文」を外しました').count()) === 1, '作画用に書き出す：AIへの指示文を今回の書き出しから外せる');
  await noOverflow(page, '完成原稿（指示文を外した）');
  await page.getByRole('button', { name: '↩ 書き出しに戻す' }).click();
  await page.getByText('（3/3 そろっています）').waitFor();
  ok((await page.locator('.kit-item', { hasText: '③ AIへの指示文' }).locator('.kit-text').count()) === 1, '作画用に書き出す：戻すと指示文が元どおり出る');
  ok((await page.getByRole('button', { name: 'テキストネームを書き出しから削除' }).textContent()).trim() === '🗑', '作画用に書き出す：外すボタンはゴミ箱アイコン');
  // ④ 参考画像：まとめて追加・メモ・削除。メモはまとめてコピーする文章に入る
  await page.locator('.kit-item', { hasText: '④ 参考画像' }).locator('input[type=file]').setInputFiles([
    { name: 'zukai.png', mimeType: 'image/png', buffer: PNG },
    { name: 'shiryo.png', mimeType: 'image/png', buffer: PNG },
  ]);
  await page.getByText('2枚を追加しました').waitFor();
  ok((await page.locator('.ref-item').count()) === 2, '参考画像：まとめて2枚追加できる');
  await page.getByLabel('参考1のメモ').fill('3段目の図はこのとおりに');
  await page.getByLabel('参考1のメモ').blur();
  await page.waitForTimeout(300);
  await noOverflow(page, '作画用に書き出す（参考画像あり）');
  await page.getByRole('button', { name: '参考2を削除' }).click();
  await page.locator('.modal').getByRole('button', { name: '削除する' }).click();
  await page.getByText('参考画像を削除しました').waitFor();
  ok((await page.locator('.ref-item').count()) === 1, '参考画像：削除できる');
  ok((await page.getByRole('button', { name: /画像をまとめて保存・送る（画像ネーム＋参考画像1枚）/ }).count()) === 1, '参考画像：画像ネームと一緒にまとめて送るボタン');
  await page.screenshot({ path: `${OUT}/${tag}-7a-drawing-kit.png`, fullPage: true });
  await noOverflow(page, '完成原稿（空）');
  const bigPng = Buffer.from(
    await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = 3000;
      c.height = 4500;
      const x = c.getContext('2d');
      const d = x.createImageData(c.width, c.height);
      for (let i = 0; i < d.data.length; i += 4) {
        const v = 200 + (((i * 2654435761) >>> 24) % 56);
        d.data[i] = d.data[i + 1] = d.data[i + 2] = v;
        d.data[i + 3] = 255;
      }
      x.putImageData(d, 0, 0);
      return c.toDataURL('image/png').split(',')[1];
    }),
    'base64',
  );
  await page.getByRole('button', { name: '＋ 完成原稿の絵を登録' }).click();
  await page.getByLabel('完成原稿の絵').setInputFiles({ name: 'final1.png', mimeType: 'image/png', buffer: bigPng });
  await page.getByText(/縮めて保存します/).waitFor();
  ok(true, `完成原稿：大きい絵は縮めて保存（${await page.getByText(/縮めて保存します/).textContent()}）`);
  await noOverflow(page, '完成原稿の登録');
  await page.screenshot({ path: `${OUT}/${tag}-7b-finalart-add.png` });
  await page.getByLabel('ひとことメモ（任意）').fill('1回目');
  await page.getByRole('button', { name: '登録する' }).click();
  await page.getByText('完成原稿を登録しました').waitFor();
  for (const m of ['顔を直した版', '3回目']) {
    await page.getByRole('button', { name: '＋ 完成原稿の絵を登録' }).click();
    await page.getByLabel('完成原稿の絵').setInputFiles({ name: 'f.png', mimeType: 'image/png', buffer: PNG });
    await page.getByText(/保存します/).waitFor();
    await page.getByLabel('ひとことメモ（任意）').fill(m);
    await page.getByRole('button', { name: '登録する' }).click();
    await page.locator('.fa-card', { hasText: m }).waitFor();
  }
  ok(await page.getByRole('button', { name: '＋ 完成原稿の絵を登録' }).isDisabled(), '完成原稿：3枚になると登録ボタンが押せない');
  ok((await page.getByText('3枚までです。新しく登録するときは').count()) === 1, '完成原稿：3枚までと表示');
  await page.locator('.fa-card', { hasText: '2枚目' }).getByRole('button', { name: '採用する' }).click();
  await page.locator('.fa-card.prop-adopted', { hasText: '2枚目' }).waitFor();
  await page.locator('.fa-card', { hasText: '1枚目' }).getByRole('button', { name: '採用する' }).click();
  await page.locator('.fa-card.prop-adopted', { hasText: '1枚目' }).waitFor();
  ok((await page.locator('.fa-card.prop-adopted').count()) === 1, '完成原稿：採用は1枚（前の採用は検討中に戻る）');
  ok((await page.locator('.fa-adopted img').count()) === 1, '完成原稿：採用した絵が上に大きく出る');
  await page.locator('.fa-card', { hasText: '3枚目' }).getByRole('button', { name: /削除/ }).click();
  await page.locator('.modal').getByRole('button', { name: '削除する' }).click();
  await page.getByText('一時保管に移しました').waitFor();
  ok((await page.locator('.fa-card').count()) === 2 && !(await page.getByRole('button', { name: '＋ 完成原稿の絵を登録' }).isDisabled()), '完成原稿：削除すると登録できるようになる');
  await page.locator('.fa-card', { hasText: '2枚目' }).getByRole('button', { name: 'メモ' }).click();
  await page.getByLabel('ひとことメモ').fill('顔を直した版・背景も良い');
  await page.getByRole('button', { name: '保存する' }).click();
  await page.locator('.fa-card', { hasText: '背景も良い' }).waitFor();
  await noOverflow(page, '完成原稿');
  await page.screenshot({ path: `${OUT}/${tag}-7c-finalart.png`, fullPage: true });
  await page.reload();
  await page.locator('.fa-card.prop-adopted', { hasText: '1枚目' }).waitFor();
  ok((await page.locator('.fa-card img').count()) === 2, '完成原稿：再読み込み後も絵と採用が残る');
  await page.getByRole('button', { name: '第1話に戻る' }).click();
  await page.getByText('採用（Claude）').waitFor();
  ok((await page.getByRole('button', { name: '1ページの完成原稿' }).getByText('採用（GPT）').count()) === 1, '話の画面：1ページの完成原稿が「採用」と出る');
  // MANGA BLOCKINGから画像ネームを取り込む（検討中の案として入る・ないページは入れない）
  await page.getByRole('button', { name: /MANGA BLOCKINGから画像ネームを取り込む/ }).click();
  await page.getByLabel('MANGA BLOCKINGのファイル').setInputFiles(new URL('./fixtures/name-return.json', import.meta.url).pathname);
  await page.locator('.import-row').first().waitFor();
  ok((await page.locator('.import-row.skip', { hasText: '9p' }).count()) === 1, '取り込み：この話にないページは入れない');
  await noOverflow(page, '取り込みの確認');
  await page.screenshot({ path: `${OUT}/${tag}-7d-import.png` });
  await page.locator('.modal').getByRole('button', { name: /ページ分を取り込む/ }).click();
  await page.getByText(/ページ分を画像ネームの「検討中の案」として取り込みました/).waitFor();
  ok((await page.getByRole('button', { name: '2ページの画像ネーム' }).getByText(/検討/).count()) === 1, '取り込み：2ページの画像ネームに検討中の案が入る');
  await noOverflow(page, '話の画面');
  await page.screenshot({ path: `${OUT}/${tag}-7-episode.png`, fullPage: true });
  await page.reload();
  await page.getByText('採用（Claude）').waitFor();
  ok(true, '再読み込み後も採用状況が残る');
  // 公開済みにする
  await page.getByRole('button', { name: '公開済みにする' }).click();
  await page.locator('.modal').getByRole('button', { name: '公開済みにする' }).click();
  await page.getByText(/公開済み \d/).waitFor();
  ok(true, '公開済みにできる');
  await page.getByRole('tab', { name: '正式版を通して読む' }).click();
  await page.getByRole('tab', { name: '公開した版' }).waitFor();
  await page.getByText('1コマ目：廊下').waitFor();
  ok((await page.getByText('1コマ目：教室').count()) === 0, '通して読む：採用案だけ表示');
  await page.locator('.read-img img').waitFor();
  ok((await page.locator('.read-img img').count()) === 1, '通して読む：採用した画像ネームを表示');
  ok((await page.getByText('DAOちゃんが拳を握る、正面アップ').count()) === 1, '通して読む：画像ネームのプロンプトを表示');
  await noOverflow(page, '通して読む');
  await page.screenshot({ path: `${OUT}/${tag}-8-read.png`, fullPage: true });
  // 章を作って、話を章に入れる
  await page.getByRole('button', { name: 'ココロノート小学校（テスト）' }).click();
  await page.getByText('✓ 保存済み').waitFor();
  ok((await page.getByLabel('テーマ').inputValue()) === '本当の友だちって何だろう', '作品の設計が保存されている');
  await page.getByRole('button', { name: '章', exact: true }).click();
  await page.getByLabel('新しい章の名前').fill('出会い編');
  await page.locator('.modal').getByRole('button', { name: '追加' }).click();
  await page.getByLabel('章1の名前').waitFor();
  await noOverflow(page, '章の編集');
  await page.locator('.modal').getByRole('button', { name: '閉じる' }).click();
  await page.getByText('第1話', { exact: true }).click();
  await page.getByRole('button', { name: '話の設定' }).click();
  await page.getByLabel('章').selectOption({ label: '出会い編' });
  await page.locator('.modal').getByRole('button', { name: '保存' }).click();
  await page.getByText('保存しました').first().waitFor();
  await page.getByRole('button', { name: 'ココロノート小学校（テスト）' }).click();
  await page.locator('.chapter-title', { hasText: '出会い編' }).waitFor();
  ok((await page.locator('.chapter-group', { hasText: '出会い編' }).getByText('第1話').count()) === 1, '話が章の中に並ぶ');
  await noOverflow(page, '作品（章あり）');
  await page.screenshot({ path: `${OUT}/${tag}-12-work-chapters.png`, fullPage: true });

  // 再読み込みでデータが残るか
  await page.reload();
  await page.getByText('✓ 保存済み').waitFor();
  ok((await page.getByPlaceholder('例：第3話').inputValue()) === '第2話の脚本をClaudeに依頼する', '再読み込み後も「次の作業」が残る');
  ok((await page.getByRole('radio', { name: '制作中' }).getAttribute('aria-checked')) === 'true', '再読み込み後も状態が残る');

  // 戻るボタン（履歴）→作品一覧
  await page.getByRole('button', { name: '戻る' }).click();
  await page.waitForTimeout(200);
  ok(new URL(page.url()).pathname === '/works' || new URL(page.url()).pathname === '/', '「← 戻る」で前の画面へ');

  // ホームに反映
  await page.goto(BASE + '/');
  await page.getByText('第2話の脚本をClaudeに依頼する').waitFor();
  ok(true, 'ホームの「次の制作」に表示');
  await noOverflow(page, 'ホーム（作品あり）');
  await page.screenshot({ path: `${OUT}/${tag}-3-home.png`, fullPage: true });

  // ブラウザの戻る（スワイプ相当）
  await page.getByText('第2話の脚本をClaudeに依頼する').click();
  await page.goBack();
  ok(new URL(page.url()).pathname === '/', 'ブラウザの戻る（スワイプ）でホームへ');

  // 削除→一時保管→元に戻す
  await page.getByText('第2話の脚本をClaudeに依頼する').click();
  await page.getByRole('button', { name: '🗑 この作品を削除' }).click();
  await page.screenshot({ path: `${OUT}/${tag}-4-confirm.png` });
  const confirmBtn = page.getByRole('button', { name: '一時保管に移す' });
  const box = await confirmBtn.boundingBox();
  ok(box && box.y + box.height <= height, '確認ボタンが画面内で押せる');
  await confirmBtn.click();
  await page.getByText('まだ作品がありません').waitFor();
  await page.getByRole('button', { name: '設定' }).click();
  await page.getByText('ココロノート小学校（テスト）').waitFor();
  await noOverflow(page, '設定');
  await page.screenshot({ path: `${OUT}/${tag}-5-settings.png`, fullPage: true });
  ok((await page.locator('.trash-row', { hasText: '完成原稿 1p' }).count()) === 1, '一時保管：削除した完成原稿が「完成原稿 1p」として並ぶ');
  await page.locator('.trash-row', { hasText: 'ココロノート小学校（テスト）' }).getByRole('button', { name: '元に戻す' }).click();
  await page.getByText('元に戻しました').waitFor();
  await page.goto(BASE + '/works');
  await page.getByText('ココロノート小学校（テスト）').waitFor();
  ok(true, '一時保管から元に戻せる');

  // CHARACTER BASE のバックアップZIPを読み込む（架空データ）
  await page.goto(BASE + '/settings');
  await page.getByLabel('CHARACTER BASE のバックアップZIP').setInputFiles('tests/fixtures/cb-newer.zip');
  await page.getByText('新しいデータ形式（v3）').waitFor();
  ok(true, '知らない形式のZIPは止めて理由を表示');
  await page.getByLabel('CHARACTER BASE のバックアップZIP').setInputFiles('tests/fixtures/cb-ok.zip');
  await page.getByText('2キャラ・作品1').waitFor();
  ok(true, 'バックアップZIPを読み込める');
  await noOverflow(page, '設定（連携）');
  await page.screenshot({ path: `${OUT}/${tag}-9-settings-cb.png`, fullPage: true });
  await page.getByRole('button', { name: 'キャラ一覧を見る' }).click();
  await page.getByText('テスト花子').waitFor();
  ok((await page.getByText('ごみ箱の人').count()) === 0, 'ごみ箱のキャラは最初は隠す');
  await page.getByLabel('名前で探す').fill('太郎');
  ok((await page.locator('.char-row').count()) === 1, '名前で探せる');
  await page.getByLabel('名前で探す').fill('');
  await noOverflow(page, 'キャラ一覧');
  await page.screenshot({ path: `${OUT}/${tag}-10-chars.png`, fullPage: true });
  await page.goto(BASE + '/');
  await page.getByText('時点の写し').waitFor();
  ok(true, 'ホームにキャラ参照の日時');

  // 作品に登場キャラを結ぶ
  await page.goto(BASE + '/works');
  await page.getByText('ココロノート小学校（テスト）').click();
  await page.getByRole('button', { name: '＋ キャラを追加' }).click();
  await page.locator('.pick-list').getByText('テスト花子').click();
  await page.getByLabel('派生デザイン').selectOption({ label: '冬服' });
  await page.getByLabel('役どころ').fill('主人公');
  await page.locator('.modal').getByRole('button', { name: '追加', exact: true }).click();
  await page.getByText('テスト花子を追加しました').waitFor();
  await page.locator('.modal').getByRole('button', { name: '閉じる' }).click();
  await page.locator('.cast-row', { hasText: 'テスト花子' }).click();
  await page.getByText('明るい').waitFor();
  ok(true, 'キャラの設定（CHARACTER BASE）を読める');
  await noOverflow(page, 'キャラの詳細');
  await page.screenshot({ path: `${OUT}/${tag}-14-cast-detail.png` });
  await page.locator('.modal').getByRole('button', { name: '閉じる' }).click();
  await noOverflow(page, '作品（登場キャラ）');

  // 伏線と時系列
  await page.getByRole('button', { name: /^伏線/ }).click();
  await page.getByRole('button', { name: '＋ 伏線を追加' }).click();
  await page.getByLabel('伏線の名前').fill('師匠の古い写真');
  await page.getByRole('radio', { name: '張った' }).click();
  await page.getByLabel('張る話').selectOption({ index: 1 });
  await page.getByLabel('張るページ').fill('２');
  await page.locator('.modal .pick', { hasText: 'テスト花子' }).click();
  await page.locator('.modal').getByRole('button', { name: '保存' }).click();
  await page.locator('.story-item', { hasText: '師匠の古い写真' }).waitFor();
  ok((await page.getByText('張る：第1話 2p').count()) === 1, '伏線を追加（張った話・ページ）');
  await noOverflow(page, '伏線');
  await page.screenshot({ path: `${OUT}/${tag}-15-foreshadow.png`, fullPage: true });
  await page.getByRole('button', { name: '戻る', exact: true }).click();
  await page.getByRole('button', { name: /^時系列/ }).click();
  for (const [when, title] of [['4月', '転校してくる'], ['5月', '遠足']]) {
    await page.getByRole('button', { name: '＋ 出来事を追加' }).click();
    await page.getByLabel('作中の時').fill(when);
    await page.getByLabel('出来事', { exact: true }).fill(title);
    await page.locator('.modal').getByRole('button', { name: '保存' }).click();
    await page.locator('.tl-item', { hasText: title }).waitFor();
  }
  await page.getByRole('button', { name: '「遠足」を前へ' }).click();
  await page.waitForTimeout(300);
  const order = await page.locator('.tl-item .list-title').allTextContents();
  ok(order.join(',') === '遠足,転校してくる', `時系列の並べ替え（${order.join(',')}）`);
  await noOverflow(page, '時系列');
  await page.screenshot({ path: `${OUT}/${tag}-16-timeline.png`, fullPage: true });

  // バックアップ → 復元（全部入れ替え）→ 入れ替える前に戻す
  await page.goto(BASE + '/settings');
  await page.getByRole('button', { name: 'バックアップを作る' }).click();
  await page.getByText('バックアップができました').waitFor();
  await noOverflow(page, 'バックアップ完成');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'ファイルに保存' }).click()]);
  const zipPath = `tests/out/browser-${tag}.zip`;
  await dl.saveAs(zipPath);
  ok(/^manga-master-base_\d{8}-\d{4}\.zip$/.test(dl.suggestedFilename()), `バックアップZIPを保存（${dl.suggestedFilename()}）`);
  await page.getByText('バックアップを保存しました').waitFor();
  await page.getByRole('button', { name: 'ホーム', exact: true }).click();
  ok((await page.locator('.notice').count()) === 0, 'バックアップ後はお知らせが消える');
  await page.goto(BASE + '/works');
  await page.getByLabel('作品名').fill('バックアップ後に足した作品');
  await page.getByRole('button', { name: '登録' }).click();
  await page.getByText('✓ 保存済み').waitFor();
  await page.goto(BASE + '/settings');
  await page.getByLabel('復元するバックアップZIP').setInputFiles(zipPath);
  await page.getByText('このバックアップから復元しますか？').waitFor();
  await noOverflow(page, '復元の確認');
  await page.screenshot({ path: `${OUT}/${tag}-11-restore.png` });
  await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: '全部入れ替える' }).click()]);
  await page.goto(BASE + '/works');
  await page.getByText('ココロノート小学校（テスト）').waitFor();
  ok((await page.getByText('バックアップ後に足した作品').count()) === 0, '全部入れ替えでバックアップの時点に戻る');
  await page.goto(BASE + '/settings');
  await page.getByRole('button', { name: '入れ替える前に戻す' }).click();
  await Promise.all([page.waitForEvent('load'), page.locator('.modal').getByRole('button', { name: '戻す' }).click()]);
  await page.goto(BASE + '/works');
  await page.getByText('バックアップ後に足した作品').waitFor();
  ok(true, '入れ替える前に戻せる');
  await page.goto(BASE + '/settings');
  await page.getByLabel('復元するバックアップZIP').setInputFiles('tests/fixtures/cb-ok.zip');
  await page.getByText('CHARACTER BASE のバックアップです').waitFor();
  ok(true, '別アプリのZIPは復元しない');

  // 受信箱：テンプレート付きの答えと、振り分け先が分からない答えを貼り付ける
  const wid = await page.evaluate(async () => {
    const req = indexedDB.open('manga-master-base');
    const d = await new Promise((r) => (req.onsuccess = () => r(req.result)));
    const tx = d.transaction(['works', 'episodes'], 'readonly');
    const all = (s) => new Promise((r) => { const q = tx.objectStore(s).getAll(); q.onsuccess = () => r(q.result); });
    const ws = await all('works'); const es = await all('episodes');
    const w = ws.find((x) => x.title === 'ココロノート小学校（テスト）'); const e = es.find((x) => x.workId === w.id);
    return { w: w.id, e: e.id };
  });
  await page.getByRole('button', { name: '受信箱', exact: true }).click();
  await page.getByRole('button', { name: '貼り付けて取り込む' }).click();
  await page.getByLabel('AIの出力').fill(`---\nworkId: ${wid.w}\nepisodeId: ${wid.e}\npage: 2\nkind: textname\nsourceAI: Gemini\n---\n2ページ目：校庭のシーン\n---\n作品: 存在しない作品\nkind: story\n---\n迷子のストーリー`);
  await page.locator('.modal').getByRole('button', { name: '取り込む', exact: true }).click();
  await page.getByText('2件を受け取りました').waitFor();
  ok((await page.locator('.inbox-item .chip', { hasText: '登録できます' }).count()) === 1 && (await page.locator('.inbox-item .chip', { hasText: '確認が必要' }).count()) === 1, '受信箱：自動で決まったものと確認待ちを分ける');
  await noOverflow(page, '受信箱');
  await page.screenshot({ path: `${OUT}/${tag}-17-inbox.png`, fullPage: true });
  await page.getByRole('button', { name: /まとめて登録/ }).click();
  await page.getByText('1件を検討中の案として登録しました').waitFor();
  await page.getByRole('button', { name: '振り分け先' }).click();
  await page.getByLabel('作品', { exact: true }).selectOption({ label: 'ココロノート小学校（テスト）' });
  await page.getByLabel('話', { exact: true }).selectOption({ index: 1 });
  await page.locator('.modal').getByRole('button', { name: '決める' }).click();
  await page.getByText('振り分け先を決めました').waitFor();
  // 題名を押すと全文が開き、そこから登録できる
  await page.locator('.inbox-item').filter({ hasText: '迷子のストーリー' }).locator('.inbox-title-btn').click();
  await page.locator('.modal pre.raw', { hasText: '迷子のストーリー' }).waitFor();
  ok((await page.locator('.modal').getByRole('button', { name: '案として登録して、採用の画面を開く' }).count()) === 1, '受信箱：全文の画面から、そのまま登録して採用の画面へ');
  await page.locator('.modal').getByRole('button', { name: '案として登録して、採用の画面を開く' }).click();
  await page.getByText('検討中の案として登録しました').waitFor();
  ok(/\/episodes\/[\w-]+\/story$/.test(page.url()), '受信箱：登録すると、その案の画面（採用ボタンのある画面）が開く');
  await page.getByRole('button', { name: '受信箱', exact: true }).click();
  await page.getByRole('tab', { name: /登録済み/ }).click();
  await page.locator('.inbox-item', { hasText: '校庭のシーン' }).getByRole('button', { name: '案を見る' }).click();
  await page.locator('section.prop', { hasText: 'Gemini' }).getByText('検討中').waitFor();
  ok(true, '受信箱から登録した案は「検討中」で、正式版は変わらない');
  await page.getByRole('button', { name: 'AIに頼む用テンプレートをコピー' }).waitFor();

  // 画像ネームの下書き（設計メモ）：受信箱で中身を見て、MANGA BLOCKING用のファイルを保存
  const draftJson = readFileSync(new URL('./fixtures/name-draft-test-ep1.json', import.meta.url), 'utf8');
  await page.getByRole('button', { name: '受信箱', exact: true }).click();
  await page.getByRole('button', { name: '貼り付けて取り込む' }).click();
  await page.getByLabel('AIの出力').fill(`---\nworkId: ${wid.w}\nepisodeId: ${wid.e}\nkind: namedraft\nsourceAI: Claude\ntitle: 第1話の画像ネーム下書き\n---\n${draftJson}`);
  await page.locator('.modal').getByRole('button', { name: '取り込む', exact: true }).click();
  const draftItem = page.locator('.inbox-item', { hasText: '第1話の画像ネーム下書き' });
  await draftItem.waitFor();
  ok((await draftItem.locator('.chip', { hasText: '送れます' }).count()) === 1, '下書き：受信箱で「送れます」');
  ok((await draftItem.getByText('2ページ（1・2p）・コマ6・キャラ A＝ハル、B＝クラスメイト').count()) === 1, '下書き：ページ数・コマ数・キャラをひと目で');
  ok((await draftItem.getByRole('button', { name: '案として登録' }).count()) === 0, '下書き：案にはしない');
  await noOverflow(page, '受信箱（下書き）');
  await page.screenshot({ path: `${OUT}/${tag}-17b-namedraft.png`, fullPage: true });
  const [draftDl] = await Promise.all([page.waitForEvent('download'), draftItem.getByRole('button', { name: 'ファイルで保存' }).click()]);
  const saved = JSON.parse(readFileSync(await draftDl.path(), 'utf8'));
  ok(saved.app === 'manga-name-tool' && saved.project.pageOrder.length === 2 && draftDl.suggestedFilename().endsWith('_画像ネーム下書き.json'), `下書き：MANGA BLOCKINGの作品ファイルを保存（${draftDl.suggestedFilename()}）`);
  await page.getByText(/保存しました。MANGA BLOCKINGの/).waitFor();
  await page.getByRole('tab', { name: /資料/ }).click();
  await page.locator('.inbox-item', { hasText: '第1話の画像ネーム下書き' }).getByRole('button', { name: 'ファイルで保存' }).waitFor();
  ok(true, '下書き：保存したら「資料」に移り、もう一度保存もできる');

  // コピーした内容を1回で取り込む（ホームのボタン）・ショートカット（/inbox#add=本文）
  await page.evaluate(() => navigator.clipboard.writeText('クリップボードから来た案（テスト）'));
  await page.getByRole('button', { name: '受信箱', exact: true }).click();
  await page.getByRole('button', { name: /コピーした内容を取り込む/ }).click();
  await page.getByText('コピーした内容から 1件を受け取りました').waitFor();
  await page.locator('.inbox-item', { hasText: 'クリップボードから来た案' }).waitFor();
  ok(true, '受信箱のボタンでコピーした内容が入る');
  await page.goto(`${BASE}/inbox#add=${encodeURIComponent('ショートカットから来た案（テスト）')}`);
  await page.locator('.inbox-item', { hasText: 'ショートカットから来た案' }).waitFor();
  ok(!page.url().includes('#add='), 'ショートカットのURLで受け取り、URLの本文はすぐ消す');
  await page.reload();
  await page.locator('.inbox-item').first().waitFor();
  ok((await page.locator('.inbox-item', { hasText: 'ショートカットから来た案' }).count()) === 1, '再読み込みしても二重に入らない');
  await noOverflow(page, '取り込みボタン後の受信箱');

  // 資料庫と検索
  await page.getByRole('button', { name: '資料庫', exact: true }).click();
  await page.getByRole('button', { name: '資料を追加' }).click();
  await page.getByLabel('題名').fill('校庭の設定メモ（テスト）');
  await page.getByLabel('本文').fill('コウテイには大きな桜の木がある');
  await page.locator('.modal').getByRole('button', { name: '保存' }).click();
  await page.getByText('資料に入れました').waitFor();
  await page.locator('.inbox-item', { hasText: '校庭の設定メモ' }).getByText('未整理').waitFor();
  await noOverflow(page, '資料庫');
  await page.screenshot({ path: `${OUT}/${tag}-18-library.png`, fullPage: true });
  await page.getByRole('button', { name: '開いて整理' }).first().click();
  await page.getByLabel('メモ', { exact: true }).fill('第1話の背景');
  await page.getByText('整理済みにする').click();
  await page.locator('.modal').getByRole('button', { name: '保存' }).click();
  await page.getByRole('tab', { name: /整理済み/ }).click();
  await page.locator('.inbox-item', { hasText: '校庭の設定メモ' }).getByText('第1話の背景').waitFor();
  ok(true, '資料庫：追加して、メモと整理済みの印を付けられる');
  await page.getByLabel('検索する言葉').fill('こうてい');
  await page.locator('.hit').first().waitFor();
  ok((await page.locator('.hit').count()) === 1, '検索：ひらがなでカタカナの文が見つかる');
  await page.getByLabel('検索する言葉').fill('校庭');
  await page.locator('.hit', { hasText: 'Geminiの案' }).first().waitFor();
  const kinds = await page.locator('.hit .chip').allTextContents();
  ok(kinds.includes('AIの案') && kinds.includes('資料'), `検索：ひらがなで案と資料がまとめて見つかる ${JSON.stringify(kinds)}`);
  await noOverflow(page, '検索結果');
  await page.screenshot({ path: `${OUT}/${tag}-19-search.png`, fullPage: true });
  await page.locator('.hit', { hasText: '資料' }).filter({ hasText: '桜' }).click();
  await page.locator('.modal pre.raw', { hasText: '桜の木' }).waitFor();
  await page.locator('.modal').getByRole('button', { name: '閉じる' }).click().catch(() => page.keyboard.press('Escape'));
  await page.locator('.hit', { hasText: 'Geminiの案' }).first().click();
  await page.locator('section.prop', { hasText: 'Gemini' }).waitFor();
  ok(true, '検索結果を押すと、その案の画面へ移動する');

  // 比べる・部分採用・まとめ直し（いまは 第1話 2ページ テキストネーム の画面）
  await page.getByRole('button', { name: '＋ 他のAIの案を追加' }).click();
  await page.getByRole('radio', { name: 'Claude', exact: true }).click();
  await page.locator('.modal textarea').first().fill('2ページ目：校庭のシーン\n3コマ目：桜が散る\n4コマ目：チャイム');
  await page.getByRole('button', { name: '追加する' }).click();
  await page.locator('section.prop', { hasText: '桜が散る' }).waitFor();
  await page.getByRole('button', { name: '⇄ 比べる・部分採用' }).click();
  const optA = await page.getByLabel('基準').locator('option', { hasText: 'Geminiの案' }).first().getAttribute('value');
  const optB = await page.getByLabel('比べる相手').locator('option', { hasText: 'Claudeの案' }).first().getAttribute('value');
  await page.getByLabel('基準').selectOption(optA);
  await page.getByLabel('比べる相手').selectOption(optB);
  await page.locator('.diff-pick', { hasText: '桜が散る' }).click();
  await noOverflow(page, '比べる画面');
  await page.screenshot({ path: `${OUT}/${tag}-20-compare.png`, fullPage: true });
  await page.getByRole('button', { name: '選んだ1行でまとめ直す' }).click();
  const merged = await page.getByLabel('まとめ直す本文').inputValue();
  ok(merged.includes('桜が散る') && !merged.includes('チャイム'), '部分採用：選んだ行だけが入る');
  await page.getByRole('tab', { name: 'Claude' }).click();
  await page.locator('.para', { hasText: 'チャイム' }).getByRole('button', { name: '＋ 入れる' }).click();
  ok((await page.getByLabel('まとめ直す本文').inputValue()).includes('チャイム'), 'まとめ直し：段落の「入れる」で足せる');
  await noOverflow(page, 'まとめ直し画面');
  await page.screenshot({ path: `${OUT}/${tag}-21-merge.png`, fullPage: true });
  await page.getByRole('button', { name: '保存して正式版にする' }).click();
  await page.getByText(/版として正式版にしました/).waitFor();
  await page.locator('section.official', { hasText: '部分採用' }).waitFor();
  ok((await page.locator('section.prop', { hasText: '桜が散る' }).getByText('一部採用').count()) === 1 && (await page.locator('section.prop', { hasText: 'Gemini' }).getByText('一部採用').count()) === 1, '使った案は「一部採用」と表示');
  await noOverflow(page, '部分採用のあと');

  // 決定事項：受信箱から選んだ行だけ登録 → 未決を決定に（理由つき）→ 履歴
  await page.getByRole('button', { name: '受信箱', exact: true }).click();
  await page.getByRole('button', { name: '貼り付けて取り込む' }).click();
  await page.getByLabel('AIの出力').fill(`---\nworkId: ${wid.w}\nkind: other\nsourceAI: ChatGPT\n---\n## 決定事項\n- 校庭に桜の木を置く（理由：季節感）\n## 未決\n- チャイムの音を描くか\n## 不採用\n- 雨の日にする（理由：暗くなる）\n## 次の作業\n- 3ページ目のネーム`);
  await page.locator('.modal').getByRole('button', { name: '取り込む', exact: true }).click();
  await page.getByText('1件を受け取りました').waitFor();
  await page.locator('.inbox-item', { hasText: 'メモ・議論' }).first().getByRole('button', { name: '決定事項に登録' }).click();
  await page.getByRole('button', { name: '4件を登録' }).waitFor();
  await page.locator('.dec-row').nth(2).getByText('登録する').click();
  await noOverflow(page, '決定事項に登録');
  await page.screenshot({ path: `${OUT}/${tag}-22-file-decisions.png`, fullPage: true });
  await page.getByRole('button', { name: '3件を登録' }).click();
  await page.getByText(/決定事項に登録しました/).waitFor();
  ok((await page.locator('.inbox-item', { hasText: 'メモ・議論' }).count()) === 0, 'メモを決定事項に登録したら、確認待ちから「資料」へ自動で移る');
  await page.goto(`${BASE}/works/${wid.w}/decisions`);
  await page.locator('.dec', { hasText: 'チャイムの音' }).waitFor();
  ok((await page.getByRole('tab', { name: /不採用 0/ }).count()) === 1, '決定事項：印を外した行は登録しない');
  await page.locator('.dec', { hasText: 'チャイムの音' }).getByRole('button', { name: '✓ 決定にする' }).click();
  await page.getByLabel('理由').fill('音の擬音で入れる');
  await page.locator('.modal').getByRole('button', { name: '決定にする' }).click();
  await page.getByRole('tab', { name: /決定 2/ }).click();
  await page.locator('.dec', { hasText: 'チャイムの音' }).getByText('理由：音の擬音で入れる').waitFor();
  await page.locator('.dec', { hasText: 'チャイムの音' }).getByRole('button', { name: '履歴' }).click();
  await page.locator('.modal').getByText('未決 → 決定').waitFor();
  ok(true, '決定事項：未決を決定にすると理由と履歴が残る');
  await page.locator('.modal').getByRole('button', { name: '閉じる' }).click();
  await noOverflow(page, '決定事項');
  await page.screenshot({ path: `${OUT}/${tag}-23-decisions.png`, fullPage: true });
  await page.getByRole('button', { name: 'ホーム', exact: true }).click();
  await page.getByText('3ページ目のネーム').waitFor();
  ok(true, 'ホームの「次の制作」に決定事項の次の作業が出る');
  await noOverflow(page, 'ホーム（第3段階のあと）');
  await page.screenshot({ path: `${OUT}/${tag}-24-home-after.png`, fullPage: true });

  // 制作ルール（共通・作品）と制作記憶
  await page.goto(`${BASE}/settings`);
  await page.getByRole('button', { name: '共通の制作ルールを開く' }).click();
  await page.getByRole('button', { name: '＋ ルールを足す' }).click();
  await page.getByLabel('項目名').fill('言葉づかい');
  await page.getByLabel('ルール', { exact: true }).fill('小学生が読める言葉で');
  await page.locator('.modal').getByRole('button', { name: '保存' }).click();
  await page.locator('.rule', { hasText: '小学生が読める' }).waitFor();
  await page.goto(`${BASE}/works/${wid.w}/rules`);
  await page.getByRole('button', { name: '＋ ルールを足す' }).click();
  await page.getByLabel('いつ使う').selectOption('story');
  await page.getByLabel('項目名').fill('言葉づかい');
  await page.getByLabel('ルール', { exact: true }).fill('ていねい語で');
  await page.locator('.modal').getByRole('button', { name: '保存' }).click();
  await page.getByText('同じ項目のルールが重なっています').waitFor();
  ok(true, '制作ルール：共通と作品で同じ項目が重なると知らせる');
  await noOverflow(page, '制作ルール');
  await page.screenshot({ path: `${OUT}/${tag}-25-rules.png`, fullPage: true });
  await page.locator('.rule', { hasText: 'ていねい語' }).getByRole('button', { name: '使わない' }).click();
  await page.getByText('同じ項目のルールが重なっています').waitFor({ state: 'detached' });
  ok(true, '制作ルール：片方を使わないにすると重なりが消える');
  await page.getByRole('button', { name: '受信箱', exact: true }).click();
  await page.getByRole('button', { name: '貼り付けて取り込む' }).click();
  await page.getByLabel('AIの出力').fill(`---\nworkId: ${wid.w}\nkind: other\ntitle: 話し合いの要約\nsourceAI: Gemini\n---\n第1話は校庭での出会いを描くことにした`);
  await page.locator('.modal').getByRole('button', { name: '取り込む', exact: true }).click();
  await page.locator('.inbox-item', { hasText: '話し合いの要約' }).getByRole('button', { name: '制作記憶に入れる' }).click();
  await page.locator('.modal').getByRole('button', { name: '入れる' }).click();
  await page.getByText(/制作記憶に入れました/).waitFor();
  await page.goto(`${BASE}/works/${wid.w}/memory`);
  await page.locator('.mem', { hasText: '校庭での出会い' }).getByText('承認待ち').waitFor();
  await page.locator('.mem', { hasText: '校庭での出会い' }).getByRole('button', { name: '✓ 承認する' }).click();
  await page.locator('.mem', { hasText: '校庭での出会い' }).getByText('承認済み').waitFor();
  ok(true, '制作記憶：受信箱から承認待ちで入り、承認できる');
  await noOverflow(page, '制作記憶');
  await page.screenshot({ path: `${OUT}/${tag}-26-memory.png`, fullPage: true });

  // 整合性チェック
  await page.goto(`${BASE}/works/${wid.w}`);
  await page.getByRole('button', { name: /整合性チェック/ }).click();
  await page.getByText('アプリが調べたこと').waitFor();
  await noOverflow(page, '整合性チェック');
  await page.screenshot({ path: `${OUT}/${tag}-29-check.png`, fullPage: true });
  await page.getByRole('button', { name: /AIに整合性の確認を頼む/ }).click();
  await page.locator('pre.handoff', { hasText: '食い違い' }).waitFor();
  ok(true, '整合性チェック：画面が開き、AIへの確認依頼の資料ができる');

  // AIとの直接連携（ここではサーバーが無いので「つながらない」表示になる）
  await page.goto(`${BASE}/settings`);
  await page.getByRole('button', { name: 'AIとの直接連携を開く' }).click();
  await page.getByText('AIにできるのは「読む」と「案を受信箱に出す」だけ', { exact: false }).waitFor();
  await noOverflow(page, 'AIとの直接連携');
  await page.screenshot({ path: `${OUT}/${tag}-30-ai.png`, fullPage: true });

  // 制作依頼：ページの画面から頼む → 資料を確認 → プロンプトをコピー → 返事を受信箱へ → 依頼IDつきの案
  await page.goto(`${BASE}/episodes/${wid.e}/p/2/textname`);
  await page.getByRole('button', { name: /このページのテキストネームをAIに頼む/ }).click();
  await page.getByText('1. 頼みたいこと').waitFor();
  await page.getByRole('radio', { name: 'Gemini', exact: true }).click();
  await page.locator('pre.handoff', { hasText: 'requestId:' }).waitFor();
  const full = await page.locator('pre.handoff').textContent();
  ok(full.includes('## 正式版（参照版）') && full.includes('小学生が読める言葉で') && full.includes('校庭での出会い'), '制作依頼：正式版・ルール・制作記憶が資料に入る');
  await noOverflow(page, '制作依頼の資料');
  await page.screenshot({ path: `${OUT}/${tag}-27-request.png`, fullPage: true });
  await page.getByRole('button', { name: '✏️ 全文を手で直す' }).click();
  await page.getByLabel('送る全文').fill(full + '\nパスワード: test1234');
  await page.getByRole('button', { name: '直した全文を使う' }).click();
  await page.getByRole('button', { name: '📋 プロンプトをコピー' }).click();
  await page.getByText('秘密の情報が入っていませんか？').waitFor();
  ok(true, '制作依頼：パスワードらしき行があると送る前に止める');
  await page.locator('.modal').getByRole('button', { name: 'やめる' }).click().catch(async () => page.locator('.modal').getByRole('button', { name: '閉じる' }).click());
  await page.getByRole('button', { name: '自動で組み立て直す' }).click();
  await page.locator('.modal').getByRole('button', { name: '組み立て直す' }).click();
  await page.locator('pre.handoff', { hasText: 'requestId:' }).waitFor();
  await page.getByRole('button', { name: '📋 プロンプトをコピー' }).click();
  await page.getByText(/コピーしました。AIに貼ってください/).waitFor();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  ok(copied.includes('## 頼みたいこと') && copied.includes('requestId:'), '制作依頼：全文がコピーされる');
  const tmpl = copied.slice(copied.indexOf('## 返し方'));
  const reply = tmpl.slice(tmpl.indexOf('---')).replace('（あなたのAIの名前。例：ChatGPT）', 'Gemini').replace('（ここに本文）', '1コマ目：校門の前で二人が出会う');
  await page.goto(`${BASE}/requests`);
  await page.locator('.list-btn', { hasText: '送った' }).first().waitFor();
  await noOverflow(page, '制作依頼の一覧');
  await page.getByRole('button', { name: '受信箱', exact: true }).click();
  await page.evaluate((t) => navigator.clipboard.writeText(t), reply);
  await page.getByRole('button', { name: /コピーした内容を取り込む/ }).click();
  await page.locator('.inbox-item', { hasText: '校門の前' }).getByText('登録できます').waitFor();
  ok(true, '制作依頼：返事は見出しだけで振り分け先が決まる');
  await page.locator('.inbox-item', { hasText: '校門の前' }).getByRole('button', { name: '案として登録' }).click();
  await page.getByText('検討中の案として登録しました').waitFor();
  await page.goto(`${BASE}/requests`);
  await page.locator('.list-btn', { hasText: '届いた案 1' }).first().click();
  await page.getByText('届いた返事と採用状況').waitFor();
  await page.locator('.list-btn', { hasText: 'Geminiの案' }).waitFor();
  await noOverflow(page, '依頼の履歴');
  await page.screenshot({ path: `${OUT}/${tag}-28-request-history.png`, fullPage: true });
  await page.locator('.list-btn', { hasText: 'Geminiの案' }).click();
  await page.locator('section.prop', { hasText: '校門の前' }).getByText('制作依頼への返事 ›').waitFor();
  ok(true, '依頼の履歴：届いた案から、その案の画面へ。案には「制作依頼への返事」');

  // Claudeの作品情報：古くなったら話の画面に帯が出て、その場で更新できる（サーバーはテスト用の偽物）
  {
    let fp = 'old-fingerprint';
    await page.route('**/api/ai/status', (r) =>
      r.fulfill({ json: { ok: true, ready: true, bundles: [{ work_id: wid.w, title: '架空', updated_at: '2026-12-01T00:00:00.000Z', size: 1, fingerprint: fp }], tokens: [], inbox: 0 } }),
    );
    let put = 0;
    await page.route('**/api/ai/bundles/*', (r) => {
      put++;
      const b = JSON.parse(r.request().postData());
      fp = createHash('sha256').update(JSON.stringify({ ...b, exportedAt: '' })).digest('hex');
      return r.fulfill({ json: { ok: true } });
    });
    await page.goto(`${BASE}/episodes/${wid.e}`);
    // Claude に頼む工程では、手順ガイドの先頭に「作品情報を更新」が出る（作品情報の帯は重ねて出さない）
    await page.locator('.guide-step.now', { hasText: 'Claudeの作品情報を更新' }).waitFor();
    await noOverflow(page, '話の画面（作品情報が古い）');
    await page.screenshot({ path: `${OUT}/${tag}-29-ai-stale.png` });
    await page.locator('.next-step-bar').getByRole('button', { name: '作品情報を更新' }).click();
    await page.getByText('Claudeの作品情報を更新しました').waitFor();
    await page.waitForFunction(() => !document.querySelector('.guide-step.now')?.textContent?.includes('Claudeの作品情報を更新'));
    ok(put === 1, 'その場で更新すると、手順ガイドの「作品情報を更新」が消えて次の手順へ進む');
    await noOverflow(page, '話の画面（作品情報が最新）');
    await page.unroute('**/api/ai/status');
    await page.unroute('**/api/ai/bundles/*');
  }

  // AIへの制作依頼：話を選ぶとページのボタンが押せて、ページ単位の依頼を作れる（以前は選べなかった）
  {
    await page.goto(`${BASE}/requests`);
    await page.getByRole('button', { name: '＋ 新しい依頼' }).click();
    await page.locator('.modal').getByLabel('作品', { exact: true }).selectOption({ label: 'ココロノート小学校（テスト）' });
    await page.locator('.modal').getByLabel('頼む内容').selectOption('imagename');
    await page.locator('.modal').getByText('先に「話」を選ぶと、ページを選べます。').waitFor();
    // AIの自動操作のように「input」の合図だけで選んでも、アプリに伝わる（話を選んでもページが選べなかった件）
    await page.evaluate(() => {
      const s = document.querySelector('.modal select[aria-label="話"]');
      s.selectedIndex = 1;
      s.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const p3 = page.locator('.modal').getByRole('radio', { name: '3ページ' });
    await p3.waitFor();
    ok(await p3.isEnabled(), '制作依頼：話を選ぶとページのボタンが押せる');
    await p3.click();
    ok((await p3.getAttribute('aria-checked')) === 'true', '制作依頼：押したページが選ばれる');
    await noOverflow(page, '新しい依頼（ページを選んだ）');
    await page.screenshot({ path: `${OUT}/${tag}-30-request-page.png` });
    await page.locator('.modal').getByRole('button', { name: '資料を組み立てる' }).click();
    await page.waitForURL(/\/requests\/[\w-]+$/);
    ok(true, '制作依頼：ページ単位（画像ネーム 3ページ）の依頼を作れる');
  }

  // 下メニューが画面内
  const nav = await page.locator('.bottomnav').boundingBox();
  ok(nav && nav.y + nav.height <= height + 1, '下メニューが画面内');
  ok(errors.length === 0, `画面のエラーなし ${errors.join(' / ')}`);
  await ctx.close();
}

await browser.close();
await new Promise((r) => server.httpServer.close(r));
console.log(fail ? `\n失敗 ${fail} 件` : '\nすべて成功');
process.exit(fail ? 1 : 0);

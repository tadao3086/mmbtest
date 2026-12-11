// 端末どうしの送り・受け取り（iPhone ⇄ Mac）のデータ処理の自動テスト。架空のデータのみ使用
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { createWork, getWork, listWorks, updateWork } from '../src/db/repo';
import { db, resetConnection } from '../src/db/db';
import { addProposal, createEpisode, listProposals, setProposalStatus } from '../src/db/manga';
import { addRule, listRules } from '../src/db/rules';
import { buildBackupZip, recoveryInfo } from '../src/db/backup';
import { applyReceived, b64ToBytes, bytesToB64, collectWork, existingTitle, groupDeviceItems, guessDeviceName, planFromText, splitParts, type DeviceItem } from '../src/db/deviceTransfer';
import { isStoredImage } from '../src/lib/storedImage';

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
/** 別の端末に切り替える（端末の中のデータを空にする） */
async function otherDevice() {
  await resetConnection();
  await new Promise<void>((ok, ng) => {
    const r = indexedDB.deleteDatabase('manga-master-base');
    r.onsuccess = () => ok();
    r.onerror = () => ng(r.error);
  });
}
/** 送る側で荷造りして、かけらに分け、受け取る側で1つに戻す（サーバーの代わり） */
async function pack(workId: string, size?: number) {
  const { blob } = await buildBackupZip(await collectWork(workId));
  const parts = splitParts(bytesToB64(new Uint8Array(await blob.arrayBuffer())), size);
  return parts;
}

console.log('端末どうしの送り・受け取り テスト');

await t('文字にしてもとに戻すと、中身が同じ', async () => {
  const bytes = new Uint8Array(200_000).map((_, i) => (i * 7) % 256);
  assert.deepEqual(b64ToBytes(bytesToB64(bytes)), bytes);
  assert.deepEqual(splitParts('abcdefg', 3), ['abc', 'def', 'g']);
});
await t('端末の呼び名', async () => {
  assert.equal(guessDeviceName('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 5), 'iPhone');
  assert.equal(guessDeviceName('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0), 'Mac');
  assert.equal(guessDeviceName('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5), 'iPad');
});

// ---- 送る側（iPhone のつもり）----
const w = await createWork('架空の作品・送る');
const other = await createWork('架空の作品・送らない');
const ep = await createEpisode(w.id, { pageCount: 2 });
await createEpisode(other.id, { pageCount: 1 });
const png = new Blob([new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4])], { type: 'image/png' });
const p1 = await addProposal(ep.id, { kind: 'imagename', page: 1, ai: 'ChatGPT', content: '架空のプロンプト', image: png });
await addProposal(ep.id, { kind: 'textname', page: 1, ai: 'Claude', content: '架空のテキストネーム' });
await setProposalStatus(p1.id, 'adopted');
await addRule(null, { purpose: 'all', title: '架空の共通ルール', text: '共通' });
await addRule(w.id, { purpose: 'all', title: '架空の作品ルール', text: '作品だけ' });
let parts: string[] = [];

await t('送る作品だけを集める（ほかの作品は入らない）', async () => {
  const s = await collectWork(w.id);
  assert.equal(s.works.length, 1);
  assert.equal(s.episodes.length, 1);
  assert.equal(s.candidates.length, 2);
  assert.equal(s.rules.length, 2, '作品のルールと共通のルール');
  assert.equal(s.trash.length + s.meta.length, 0);
  parts = await pack(w.id, 50); // 小さく分けて、かけらが複数になる場合を試す
  assert.ok(parts.length > 3);
});

// ---- 受け取る側（Mac のつもり。何も無い）----
await otherDevice();
await t('何も無い端末では、そのまま受け取れる（画像・採用・正式版も）', async () => {
  const plan = await planFromText(parts.join(''));
  assert.equal(await existingTitle(plan), null);
  await applyReceived(plan, 'new', 'iPhone');
  assert.equal((await listWorks()).length, 1);
  const ps = await listProposals(ep.id);
  const img = ps.find((p) => p.kind === 'imagename')!;
  assert.equal(img.status, 'adopted');
  assert.ok(isStoredImage(img.image), '画像が元のデータで入っている');
  assert.equal((await listRules(null)).length, 1);
  assert.equal((await listRules(w.id)).length, 1);
});
await t('かけらが足りない・壊れているときは、何も書き込まない', async () => {
  await assert.rejects(() => planFromText(parts.slice(1).join('')));
});

// ---- Mac で直してから、また iPhone の古い内容が届いたとき ----
await updateWork(w.id, { title: '架空の作品・Macで直した' });
await t('同じ作品があることが分かる', async () => {
  const plan = await planFromText(parts.join(''));
  assert.equal(await existingTitle(plan), '架空の作品・Macで直した');
});
await t('別の作品として追加：今の作品は残り、IDが全部新しくなり、つながりも保たれる', async () => {
  const plan = await planFromText(parts.join(''));
  const r = await applyReceived(plan, 'copy', 'iPhone');
  assert.notEqual(r.workId, w.id);
  assert.equal(r.title, '架空の作品・送る（iPhoneから）');
  assert.equal((await getWork(w.id))!.title, '架空の作品・Macで直した');
  const d = await db();
  const eps = (await d.getAllFromIndex('episodes', 'workId', r.workId)) as { id: string; official?: Record<string, string> }[];
  assert.equal(eps.length, 1);
  assert.notEqual(eps[0].id, ep.id);
  const cands = (await d.getAllFromIndex('candidates', 'workId', r.workId)) as { id: string; episodeId: string }[];
  assert.equal(cands.length, 2);
  assert.ok(cands.every((c) => c.episodeId === eps[0].id), '案が新しい話につながっている');
  const offId = Object.values(eps[0].official ?? {})[0];
  assert.ok(offId && (await d.get('manuscripts', offId)), '正式版が新しい話のものを指している');
  assert.equal((await listRules(null)).length, 1, '共通ルールは増えない');
  assert.equal((await listWorks()).length, 2);
});
await t('上書き：今の作品が届いた内容に置きかわり、前の状態の控えが残る', async () => {
  const plan = await planFromText(parts.join(''));
  await applyReceived(plan, 'overwrite', 'iPhone');
  assert.equal((await getWork(w.id))!.title, '架空の作品・送る');
  assert.equal((await listWorks()).length, 2, '別の作品として追加した方はそのまま');
  assert.equal((await listProposals(ep.id)).length, 2, '案が二重にならない');
  assert.ok(await recoveryInfo(), '上書き前の控えがある');
});

await t('箱の一覧：かけらを作品ごとにまとめ、自分が送ったものと、そろっていないものが分かる', async () => {
  const it = (id: string, part: number, parts: number, device: string, batch = 'snd_a'): DeviceItem => ({
    id,
    title: '架空',
    meta: { kind: 'mmb-work', workId: 'w', workTitle: '架空', batch, part, parts, device, deviceName: 'iPhone' },
    size: 10,
    createdAt: '2026-12-09T00:00:00Z',
  });
  const g = groupDeviceItems([it('b2', 2, 2, 'dev_a'), it('b1', 1, 2, 'dev_a'), it('c1', 1, 2, 'dev_b', 'snd_b')], 'dev_b');
  const a = g.find((x) => x.batch === 'snd_a')!;
  assert.deepEqual(a.ids, ['b1', 'b2']);
  assert.equal(a.complete, true);
  assert.equal(a.mine, false);
  const b = g.find((x) => x.batch === 'snd_b')!;
  assert.equal(b.complete, false);
  assert.equal(b.mine, true);
});

console.log(`  ${passed}件 OK`);

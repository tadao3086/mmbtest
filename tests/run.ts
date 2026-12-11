import { addPageRef, deletePageRef, listPageRefs, updatePageRefMemo } from '../src/db/pageRefs';
// データ処理の自動テスト（架空のデータのみ使用）
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { createWork, getWork, listTrash, listWorks, loadDashboard, purgeTrash, restoreTrash, trashWork, updateWork } from '../src/db/repo';
import { db, resetConnection } from '../src/db/db';
import { DATA_FORMAT_VERSION, STORES } from '../src/db/types';
import { readFileSync, readdirSync } from 'node:fs';
import { parseIncoming, resolveTarget, makeTemplate, stripReplyHeaders } from '../src/lib/intake';
import { fileAllReady, fileInboxItem, ingest, listInbox, setInboxTarget } from '../src/db/inbox';
import { createForeshadow, createTimelineEvent, foreshadowWarnings, listForeshadows, listTimeline, moveTimelineEvent, trashStoryItem, updateForeshadow } from '../src/db/story';
import { addCharRef, importCastFromCbWork, listCharRefs, resolveRef, trashCharRef } from '../src/db/charrefs';
import { isPartial, mergeLines, saveMerged } from '../src/db/official';
import { paragraphs } from '../src/lib/text';
import { makeZip } from '../src/lib/zipwrite';
import { listEntries, readText } from '../src/lib/zipread';
import { addMaterial as addMat } from '../src/db/library';
import { trashInboxItem } from '../src/db/inbox';
import { createRequest, currentText, gatherHandoff, getRequest, listRequests, markSent, refStatus, refVersionsOf, requestOutcomes, trashRequest, updateRequest } from '../src/db/requests';
import { buildHandoff, findSecrets } from '../src/lib/handoff';
import { checkWork } from '../src/db/check';
import { buildBundle } from '../src/db/bundle';
import { composeHandoff } from '../src/lib/bundle';
import { serverItemToText } from '../src/lib/aiInbox';
import { addRule, listRules, rulesFor, trashRule, updateRule } from '../src/db/rules';
import { addMemory, listMemories, memoryFromInbox, setMemoryApproved, trashMemory, updateMemory } from '../src/db/memories';
import { addDecision, decisionCandidates, fileDecisionsFromInbox, listDecisions, setDecisionStatus, trashDecision, updateDecision } from '../src/db/decisions';
import { makeDecisionRequest, splitReason } from '../src/lib/intake';
import { diffLines, ensureOfficialFromAdopted, getOfficial, publishEpisode, restoreVersion, revisedSlots, saveOfficialEdit } from '../src/db/official';
import { applyRestore, buildBackupZip, inspectBackup, readAllStores, recoveryInfo, restoreRecovery } from '../src/db/backup';
import { writeFileSync, mkdirSync } from 'node:fs';
import { CB_HANDOFF_BEGIN, CB_HANDOFF_END, deleteSnapshot, latestSnapshot, listSnapshots, parseCharacterBaseText, parseCharacterBaseZip, saveSnapshot } from '../src/db/charbase';
import { addMaterial, listLibrary, updateMaterial } from '../src/db/library';
import { buildSearchDocs } from '../src/db/searchIndex';
import { fitSize } from '../src/lib/shrink';
import { imageBlob } from '../src/lib/storedImage';
import { migrateStoredImages } from '../src/db/imageMigrate';
import { parseReturnFile } from '../src/lib/nameReturn';
import { NAMETOOL_AI, NAMETOOL_AI_OLD, importNameReturn, planNameImport } from '../src/db/nameImport';
import { serverItemToText } from '../src/lib/aiInbox';
import { DraftError, draftGuide, draftToNameToolFile, shortTail } from '../src/lib/nameDraft';
import { migrateProject as migrateNameTool } from '../src/lib/nametool/migrate';
import { buildDrawingText, pickInstructions } from '../src/lib/drawingKit';
import { normalize, searchDocs } from '../src/lib/search';
import { getEpisode, createChapter, listChapters, moveChapter, renameChapter, trashChapter, addProposal, createEpisode, listAdoptions, listProposals, setProposalStatus, summarize, trashEpisode, trashProposal, updateEpisode } from '../src/db/manga';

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

console.log('MANGA MASTER BASE テスト');

await t('全ストアが作られ、形式番号が記録される', async () => {
  const d = await db();
  for (const s of STORES) assert.ok(d.objectStoreNames.contains(s), s);
  const meta = await d.get('meta', 'formatVersion');
  assert.equal(meta.value, DATA_FORMAT_VERSION);
});

await t('作品名が空なら登録できない', async () => {
  await assert.rejects(() => createWork('   '));
});

await t('作品の登録・更新・再接続後も残る', async () => {
  const w = await createWork('  テスト作品A  ');
  assert.equal(w.title, 'テスト作品A');
  assert.match(w.id, /^work_/);
  await updateWork(w.id, { status: 'active', nextAction: '第1話の脚本' });
  await resetConnection(); // 再読み込みに相当
  const again = await getWork(w.id);
  assert.equal(again?.status, 'active');
  assert.equal(again?.nextAction, '第1話の脚本');
});

await t('作品名を空に更新できない', async () => {
  const [w] = await listWorks();
  await assert.rejects(() => updateWork(w.id, { title: '' }));
});

await t('ホーム集計：状態別の数と次の制作', async () => {
  await createWork('テスト作品B');
  const d = await loadDashboard();
  assert.equal(d.works.length, 2);
  assert.equal(d.byStatus.active, 1);
  assert.equal(d.byStatus.idea, 1);
  assert.equal(d.nextActions.length, 1);
  assert.equal(d.nextActions[0].text, '第1話の脚本');
  assert.equal(d.considering, 0);
  assert.equal(d.charSnapshotAt, null);
});

await t('削除は一時保管へ、元に戻せる', async () => {
  const w = (await listWorks()).find((x) => x.title === 'テスト作品B')!;
  await trashWork(w.id);
  assert.equal(await getWork(w.id), undefined);
  assert.equal((await listTrash()).length, 1);
  await restoreTrash(w.id);
  assert.equal((await getWork(w.id))?.title, 'テスト作品B');
  assert.equal((await listTrash()).length, 0);
});

await t('完全削除は一時保管からだけ消える', async () => {
  const w = (await listWorks()).find((x) => x.title === 'テスト作品B')!;
  await trashWork(w.id);
  await purgeTrash(w.id);
  assert.equal((await listTrash()).length, 0);
  assert.equal(await getWork(w.id), undefined);
  assert.equal((await listWorks()).length, 1);
});

await t('話の追加：話数は自動で連番、同じ話数は不可', async () => {
  const [w] = await listWorks();
  const e1 = await createEpisode(w.id, { pageCount: 4 });
  const e2 = await createEpisode(w.id, { title: '告白', pageCount: 6 });
  assert.equal(e1.number, 1);
  assert.equal(e2.number, 2);
  await assert.rejects(() => createEpisode(w.id, { pageCount: 4, number: 1 }));
  await assert.rejects(() => createEpisode(w.id, { pageCount: 0 }));
  await assert.rejects(() => createEpisode(w.id, { pageCount: NaN }));
});

await t('案の追加：種類とページの組み合わせを確認', async () => {
  const [w] = await listWorks();
  const d = await db();
  const [ep] = (await d.getAllFromIndex('episodes', 'workId', w.id)).sort((a: any, b: any) => a.number - b.number);
  await assert.rejects(() => addProposal(ep.id, { kind: 'story', page: 1, ai: 'Claude', content: 'x' }));
  await assert.rejects(() => addProposal(ep.id, { kind: 'textname', page: null, ai: 'Claude', content: 'x' }));
  await assert.rejects(() => addProposal(ep.id, { kind: 'textname', page: 5, ai: 'Claude', content: 'x' })); // 4ページまで
  await assert.rejects(() => addProposal(ep.id, { kind: 'textname', page: 1, ai: '', content: 'x' }));
  await assert.rejects(() => addProposal(ep.id, { kind: 'textname', page: 1, ai: 'Claude', content: '  ' }));
  const p = await addProposal(ep.id, { kind: 'story', page: null, ai: 'Claude', content: '起：…' });
  assert.equal(p.status, 'considering');
});

await t('採用は同じ枠で1つだけ。前の採用案は検討中に戻り、履歴に残る', async () => {
  const [w] = await listWorks();
  const d = await db();
  const [ep] = (await d.getAllFromIndex('episodes', 'workId', w.id)).sort((a: any, b: any) => a.number - b.number);
  const a = await addProposal(ep.id, { kind: 'textname', page: 2, ai: 'ChatGPT', content: '1コマ目…' });
  const b = await addProposal(ep.id, { kind: 'textname', page: 2, ai: 'Claude', content: '1コマ目（別案）…' });
  const other = await addProposal(ep.id, { kind: 'textname', page: 3, ai: 'Gemini', content: '3p' });
  await setProposalStatus(a.id, 'adopted');
  await setProposalStatus(other.id, 'adopted');
  await setProposalStatus(b.id, 'adopted');
  const ps = await listProposals(ep.id);
  assert.equal(ps.find((x) => x.id === a.id)!.status, 'considering');
  assert.equal(ps.find((x) => x.id === b.id)!.status, 'adopted');
  assert.equal(ps.find((x) => x.id === other.id)!.status, 'adopted', '別のページの採用は変わらない');
  const s = summarize(ps, 'textname', 2);
  assert.equal(s.adopted?.ai, 'Claude');
  assert.equal(s.considering, 1);
  const hist = await listAdoptions(ep.id);
  assert.equal(hist.filter((h) => h.page === 2).length, 2);
  assert.equal(hist.find((h) => h.proposalId === b.id)!.previousId, a.id);
});

await t('画像ネーム：画像を保存して再接続後も読める', async () => {
  const [w] = await listWorks();
  const d = await db();
  const [ep] = (await d.getAllFromIndex('episodes', 'workId', w.id)).sort((a: any, b: any) => a.number - b.number);
  const img = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' });
  await assert.rejects(() => addProposal(ep.id, { kind: 'imagename', page: 1, ai: 'ChatGPT', content: '', image: new Blob(['x'], { type: 'text/plain' }) }));
  const p = await addProposal(ep.id, { kind: 'imagename', page: 1, ai: 'ChatGPT', content: '', image: img });
  await resetConnection();
  const again = (await listProposals(ep.id)).find((x) => x.id === p.id)!;
  assert.equal(again.image?.size, 4);
});

await t('案があるページはページ数を減らせない', async () => {
  const [w] = await listWorks();
  const d = await db();
  const [ep] = (await d.getAllFromIndex('episodes', 'workId', w.id)).sort((a: any, b: any) => a.number - b.number);
  await assert.rejects(() => updateEpisode(ep.id, { pageCount: 2 }));
  const up = await updateEpisode(ep.id, { pageCount: 10 });
  assert.equal(up.pageCount, 10);
});

await t('案・話の削除は一時保管へ、元に戻せる', async () => {
  const [w] = await listWorks();
  const d = await db();
  const [ep] = (await d.getAllFromIndex('episodes', 'workId', w.id)).sort((a: any, b: any) => a.number - b.number);
  const before = (await listProposals(ep.id)).length;
  const p = (await listProposals(ep.id))[0];
  await trashProposal(p.id);
  assert.equal((await listProposals(ep.id)).length, before - 1);
  await restoreTrash(p.id);
  assert.equal((await listProposals(ep.id)).length, before);
  await trashEpisode(ep.id);
  assert.equal((await listProposals(ep.id)).length, 0);
  await restoreTrash(ep.id);
  assert.equal((await listProposals(ep.id)).length, before);
  assert.ok((await listAdoptions(ep.id)).length >= 3);
});

await t('ホーム集計：検討中の案と採用待ち', async () => {
  const dash = await loadDashboard();
  const sm = dash.summaries.find((x) => x.episodes > 0)!;
  assert.equal(sm.episodes, 2);
  assert.ok(sm.considering >= 2);
  // 第1話：1+10*2=21枠、第2話：1+6*2=13枠 → 34。採用は 2p・3p のテキストネームの2枠
  assert.equal(sm.totalSlots, 34);
  assert.equal(sm.undecidedSlots, 32);
  // 内訳：ストーリー2話分・テキストネーム（10+6-2）・画像ネーム（10+6）
  assert.deepEqual(sm.waiting, { story: 2, textname: 14, imagename: 16 });
});

const fx = (n: string) => new Blob([readFileSync(`tests/fixtures/${n}`)]);

await t('CHARACTER BASE：正しいバックアップを読める（Deflate・無圧縮とも）', async () => {
  for (const n of ['cb-ok.zip', 'cb-ok-stored.zip']) {
    const s = await parseCharacterBaseZip(fx(n), n);
    assert.equal(s.formatVersion, 2);
    assert.equal(s.characters.length, 3);
    assert.equal(s.characters[0].id, 'c_test1');
    assert.equal(s.variants[0].name, '冬服');
    assert.equal(s.workCharacters[0].role, '主人公');
    assert.equal(s.settings[0].locked, true);
    assert.ok(s.exportedAt.startsWith('2025-'));
  }
});

await t('CHARACTER BASE：本物の CHARACTER BASE v1.2.0 のコードで作ったZIP（架空データ）を読める', async () => {
  const s = await parseCharacterBaseZip(fx('cb-real-v1.2.0.zip'));
  assert.equal(s.appVersion, '1.2.0');
  assert.deepEqual(s.characters.map((c) => c.name).sort(), ['架空キャラA', '架空キャラB']);
  assert.equal(s.variants[0].name, '冬服');
  assert.equal(s.works[0].title, '架空作品');
});

await t('CHARACTER BASE：知らない形式・別アプリ・壊れたファイルは読み込まずに止める', async () => {
  await assert.rejects(() => parseCharacterBaseZip(fx('cb-newer.zip')), /新しいデータ形式（v3）/);
  await assert.rejects(() => parseCharacterBaseZip(fx('other-app.zip')), /以外のアプリ/);
  await assert.rejects(() => parseCharacterBaseZip(fx('no-data.zip')), /data\.json/);
  await assert.rejects(() => parseCharacterBaseZip(fx('not-zip.zip')), /ZIP/);
});

await t('CHARACTER BASE：写しの保存・同じバックアップの二重読み込み防止・最新の参照・削除', async () => {
  const a = await parseCharacterBaseZip(fx('cb-ok.zip'));
  assert.equal((await saveSnapshot(a)).saved, true);
  assert.equal((await saveSnapshot(await parseCharacterBaseZip(fx('cb-ok.zip')))).saved, false);
  const b = await parseCharacterBaseZip(fx('cb-ok-stored.zip'));
  await saveSnapshot(b);
  assert.equal((await latestSnapshot())?.id, b.id, '作成日時が新しい方を参照');
  assert.equal((await listSnapshots()).length, 2);
  await deleteSnapshot(b.id);
  assert.equal((await latestSnapshot())?.id, a.id);
  const dash = await loadDashboard();
  assert.equal(dash.charSnapshotAt, a.exportedAt);
});

await t('バックアップ：全データ（画像・一時保管・キャラの写し込み）をZIPにして、全部入れ替えで元どおりに戻せる', async () => {
  // 画像つきの案・一時保管の中の画像も用意
  const [w] = await listWorks();
  const d = await db();
  const [ep] = (await d.getAllFromIndex('episodes', 'workId', w.id)).sort((a: any, b: any) => a.number - b.number);
  const img = new Blob([new Uint8Array([137, 80, 78, 71, 1, 2, 3])], { type: 'image/png' });
  const p = await addProposal(ep.id, { kind: 'imagename', page: 3, ai: 'ChatGPT', content: 'プロンプト', image: img });
  const p2 = await addProposal(ep.id, { kind: 'imagename', page: 4, ai: 'Gemini', content: 'x', image: img });
  await trashProposal(p2.id);
  const before = await readAllStores();
  const { blob, manifest } = await buildBackupZip();
  assert.ok(manifest.files >= 2);
  mkdirSync('tests/out', { recursive: true });
  writeFileSync('tests/out/backup.zip', Buffer.from(await blob.arrayBuffer()));
  const plan = await inspectBackup(blob);
  // 全部消した状態にしてから戻す
  await applyRestore({ manifest: plan.manifest, stores: Object.fromEntries(Object.keys(plan.stores).map((k) => [k, []])) as any }, 'replace');
  assert.equal((await listWorks()).length, 0);
  assert.ok(await recoveryInfo(), '入れ替え前の控えがある');
  await applyRestore(plan, 'replace');
  const after = await readAllStores();
  for (const k of ['works', 'episodes', 'candidates', 'adoptions', 'trash', 'charSnapshots']) assert.equal((after as any)[k].length, (before as any)[k].length, k);
  // 中身の違う画像がそれぞれ正しく戻るか（名前の重なり防止）
  const all = (await listProposals(ep.id)).filter((x) => x.image);
  const sizes = all.map((x) => x.image!.bytes.byteLength);
  assert.ok(sizes.includes(4) && sizes.includes(7), `画像の大きさ ${sizes}`);
  const back = (await listProposals(ep.id)).find((x) => x.id === p.id)!;
  assert.deepEqual([...new Uint8Array(back.image!.bytes)], [137, 80, 78, 71, 1, 2, 3]);
  assert.equal(back.image!.type, 'image/png');
  const tr = (await listTrash()).find((x) => x.id === p2.id)!;
  assert.ok((tr.record as any).image.bytes instanceof ArrayBuffer && (tr.record as any).image.size > 0, '一時保管の中の画像も戻る（元のデータのまま）');
});

await t('バックアップ：入れ替える前に戻せる', async () => {
  await createWork('入れ替え後に足した作品');
  const n = (await listWorks()).length;
  const plan = await inspectBackup((await buildBackupZip()).blob);
  await createWork('消える予定の作品');
  await applyRestore(plan, 'replace');
  assert.equal((await listWorks()).length, n);
  await restoreRecovery();
  assert.ok((await listWorks()).some((w) => w.title === '消える予定の作品'), '入れ替え前の状態に戻る');
});

await t('バックアップ：足りない分だけ追加（同じものは新しい方を残す）', async () => {
  const plan = await inspectBackup((await buildBackupZip()).blob);
  const [w] = await listWorks();
  await updateWork(w.id, { title: 'あとで変えた名前' }); // こちらが新しい
  const added = await createWork('追加前に消す作品');
  await trashWork(added.id);
  await purgeTrash(added.id);
  const r = await applyRestore(plan, 'merge');
  assert.equal((await getWork(w.id))?.title, 'あとで変えた名前', '新しい方を残す');
  assert.ok(r.skipped > 0);
});

await t('バックアップ：別アプリ・新しい形式・壊れたZIPは復元しない', async () => {
  await assert.rejects(() => inspectBackup(fx('cb-ok.zip')), /CHARACTER BASE のバックアップです/);
  await assert.rejects(() => inspectBackup(fx('not-zip.zip')), /ZIP/);
  const good = Buffer.from(await (await buildBackupZip()).blob.arrayBuffer());
  const broken = good.subarray(0, Math.floor(good.length / 2));
  await assert.rejects(() => inspectBackup(new Blob([broken])));
});

await t('バックアップ：途中で失敗したら何も変わらない（1回の処理）', async () => {
  const n = (await listWorks()).length;
  const plan = await inspectBackup((await buildBackupZip()).blob);
  plan.stores.works.push({ title: 'IDなし' } as any); // 書き込みで失敗させる
  plan.stores.trash = [];
  await assert.rejects(() => applyRestore(plan, 'merge'), /データは変わっていません/);
  await assert.rejects(() => applyRestore(plan, 'replace'), /データは変わっていません/);
  assert.equal((await listWorks()).length, n);
});

await t('作品の設計（テーマ・方向性・長期構成）を保存できる', async () => {
  const w = await createWork('設計テスト作品');
  await updateWork(w.id, { theme: '友情', direction: '1話完結のギャグ', longPlan: '1〜5話 出会い編' });
  await resetConnection();
  const g = await getWork(w.id);
  assert.equal(g?.theme, '友情');
  assert.equal(g?.longPlan, '1〜5話 出会い編');
});

await t('章：追加・名前変更・並べ替え、話を章に入れる、別作品の章は選べない', async () => {
  const w = (await listWorks()).find((x) => x.title === '設計テスト作品')!;
  const a = await createChapter(w.id, '出会い編');
  const b = await createChapter(w.id, 'すれ違い編');
  await assert.rejects(() => createChapter(w.id, '  '));
  await renameChapter(a.id, '出会い編（改）');
  await moveChapter(b.id, -1);
  assert.deepEqual((await listChapters(w.id)).map((c) => c.title), ['すれ違い編', '出会い編（改）']);
  await moveChapter(b.id, -1); // 一番上でさらに上へ → 変わらない
  assert.equal((await listChapters(w.id))[0].id, b.id);
  const ep = await createEpisode(w.id, { pageCount: 4 });
  await updateEpisode(ep.id, { chapterId: a.id });
  const other = await createWork('別の作品');
  const oc = await createChapter(other.id, 'よその章');
  await assert.rejects(() => updateEpisode(ep.id, { chapterId: oc.id }), /その章は見つかりません/);
});

await t('章を消しても話は消えず、章を戻すとまた章の中に並ぶ', async () => {
  const w = (await listWorks()).find((x) => x.title === '設計テスト作品')!;
  const a = (await listChapters(w.id)).find((c) => c.title === '出会い編（改）')!;
  await trashChapter(a.id);
  const d = await db();
  const [ep] = await d.getAllFromIndex('episodes', 'workId', w.id);
  assert.ok(ep, '話は残る');
  assert.equal(ep.chapterId, a.id, '章の印は残る（章なしとして表示）');
  await restoreTrash(a.id);
  assert.ok((await listChapters(w.id)).some((c) => c.id === a.id));
});

await t('正式版：採用すると第1版、別の案を採用すると第2版、採用をやめると正式版の印だけ外れる', async () => {
  const w = await createWork('正式版テスト');
  const ep = await createEpisode(w.id, { pageCount: 3 });
  const a = await addProposal(ep.id, { kind: 'textname', page: 1, ai: 'ChatGPT', content: 'A案' });
  const b = await addProposal(ep.id, { kind: 'textname', page: 1, ai: 'Claude', content: 'B案' });
  await setProposalStatus(a.id, 'adopted');
  let o = await getOfficial(ep.id, 'textname', 1);
  assert.equal(o.current?.no, 1);
  assert.equal(o.current?.content, 'A案');
  assert.equal(o.current?.sourceAi, 'ChatGPT');
  await setProposalStatus(b.id, 'adopted');
  o = await getOfficial(ep.id, 'textname', 1);
  assert.equal(o.current?.no, 2);
  assert.equal(o.current?.sourceProposalId, b.id);
  await setProposalStatus(b.id, 'considering');
  o = await getOfficial(ep.id, 'textname', 1);
  assert.equal(o.current, null, '正式版の印が外れる');
  assert.equal(o.versions.length, 2, '履歴は残る');
});

await t('正式版：手直しは自動保存で同じ版にまとまり、前の版に戻すと新しい版になる', async () => {
  const w = (await listWorks()).find((x) => x.title === '正式版テスト')!;
  const ep = (await (await db()).getAllFromIndex('episodes', 'workId', w.id))[0];
  const a = (await listProposals(ep.id)).find((p) => p.ai === 'ChatGPT')!;
  await setProposalStatus(a.id, 'adopted'); // 第3版（採用）
  await saveOfficialEdit(ep.id, 'textname', 1, 'A案を手直し');
  await saveOfficialEdit(ep.id, 'textname', 1, 'A案を手直し2'); // 同じ版にまとまる
  let o = await getOfficial(ep.id, 'textname', 1);
  assert.equal(o.current?.no, 4);
  assert.equal(o.current?.content, 'A案を手直し2');
  assert.equal(o.current?.reason, 'edit');
  const v3 = o.versions.find((m) => m.no === 3)!;
  await restoreVersion(v3.id);
  o = await getOfficial(ep.id, 'textname', 1);
  assert.equal(o.current?.no, 5);
  assert.equal(o.current?.content, 'A案');
  assert.equal(o.current?.restoredFromNo, 3);
  assert.equal((await listProposals(ep.id)).find((p) => p.id === a.id)?.status, 'adopted', '元の案が採用にそろう');
  // 正式版を自分で書く（案なし）
  await saveOfficialEdit(ep.id, 'story', null, '自分で書いたストーリー');
  const st = await getOfficial(ep.id, 'story', null);
  assert.equal(st.current?.sourceAi, '自分');
});

await t('公開済み：公開した版は固定され、公開後の手直しは改稿として新しい版になる', async () => {
  const w = (await listWorks()).find((x) => x.title === '正式版テスト')!;
  const ep = (await (await db()).getAllFromIndex('episodes', 'workId', w.id))[0];
  const pub = await publishEpisode(ep.id);
  const before = await getOfficial(ep.id, 'textname', 1);
  assert.equal(before.publishedVersion?.id, before.current?.id);
  await saveOfficialEdit(ep.id, 'textname', 1, '公開後の直し');
  const after = await getOfficial(ep.id, 'textname', 1);
  assert.equal(after.current?.reason, 'revise');
  assert.notEqual(after.current?.id, before.current?.id);
  assert.equal(after.publishedVersion?.content, 'A案', '公開した版は変わらない');
  const epNow = await getEpisode(ep.id);
  assert.deepEqual(revisedSlots(epNow!), ['textname|1']);
  assert.ok(pub.published);
});

await t('正式版：話の削除・復元で版の履歴も戻る／正式版のあるページはページ数を減らせない', async () => {
  const w = (await listWorks()).find((x) => x.title === '正式版テスト')!;
  const ep = (await (await db()).getAllFromIndex('episodes', 'workId', w.id))[0];
  const n = (await getOfficial(ep.id, 'textname', 1)).versions.length;
  await saveOfficialEdit(ep.id, 'textname', 3, '3ページ目');
  await assert.rejects(() => updateEpisode(ep.id, { pageCount: 2 }), /正式版/);
  await trashEpisode(ep.id);
  await restoreTrash(ep.id);
  assert.equal((await getOfficial(ep.id, 'textname', 1)).versions.length, n);
});

await t('移行：正式版の仕組みの前に「採用」した案から、正式版の第1版を作る（何度呼んでも同じ）', async () => {
  const w = await createWork('移行テスト');
  const ep = await createEpisode(w.id, { pageCount: 2 });
  const p = await addProposal(ep.id, { kind: 'textname', page: 2, ai: 'Gemini', content: '昔の採用案' });
  // 0.5.0以前の状態を再現：案は採用、正式版は無し
  const d = await db();
  await d.put('candidates', { ...p, status: 'adopted' });
  assert.ok((await ensureOfficialFromAdopted()) >= 1);
  assert.equal((await getOfficial(ep.id, 'textname', 2)).current?.content, '昔の採用案');
  assert.equal(await ensureOfficialFromAdopted(), 0);
});

await t('違いの表示：行ごとに追加・削除を出す', async () => {
  const d = diffLines('a\nb\nc', 'a\nB\nc\nd');
  assert.deepEqual(d.map((x) => x.type + x.text), ['samea', 'delb', 'addB', 'samec', 'addd']);
});

await t('キャラ参照：IDで結ぶ・同じキャラは1つだけ・違う派生は選べない・CBの作品から登場キャラをまとめて追加', async () => {
  const snap = await parseCharacterBaseZip(fx('cb-ok.zip'));
  const w = await createWork('キャラ参照テスト');
  const r = await addCharRef(w.id, null, snap, { characterId: 'c_test1', variantId: 'v1', role: '主人公' });
  assert.equal(r.nameAtLink, 'テスト花子');
  assert.equal(r.snapshotExportedAt, snap.exportedAt);
  await assert.rejects(() => addCharRef(w.id, null, snap, { characterId: 'c_test1', variantId: 'v1' }), /すでに入っています/);
  await assert.rejects(() => addCharRef(w.id, null, snap, { characterId: 'c_test2', variantId: 'v1' }), /このキャラのものではありません/);
  await assert.rejects(() => addCharRef(w.id, null, snap, { characterId: 'no_such' }), /写しにありません/);
  const imp = await importCastFromCbWork(w.id, snap, 'wk1'); // c_test1（基本）を主人公として
  assert.equal(imp.added, 1);
  assert.equal((await listCharRefs(w.id)).length, 2);
});

await t('キャラ参照：CBで名前が変わったら新しい名前、消えたら結んだときの名前で表示し、作品からは消さない', async () => {
  const snap = await parseCharacterBaseZip(fx('cb-ok.zip'));
  const w = (await listWorks()).find((x) => x.title === 'キャラ参照テスト')!;
  const ref = (await listCharRefs(w.id)).find((r) => r.variantId === 'v1')!;
  const renamed = { ...snap, characters: snap.characters.map((c) => (c.id === 'c_test1' ? { ...c, name: '改名した花子' } : c)) };
  assert.equal(resolveRef(ref, renamed).name, '改名した花子');
  assert.equal(resolveRef(ref, renamed).variantName, '冬服');
  const gone = { ...snap, characters: snap.characters.filter((c) => c.id !== 'c_test1') };
  const g = resolveRef(ref, gone);
  assert.equal(g.state, 'missing');
  assert.equal(g.name, 'テスト花子');
  const trashed = { ...snap, characters: snap.characters.map((c) => (c.id === 'c_test1' ? { ...c, deletedAt: 9 } : c)) };
  assert.equal(resolveRef(ref, trashed).state, 'cbTrash');
  assert.equal((await listCharRefs(w.id)).length, 2, '作品側の参照は残る');
});

await t('キャラ参照：外すと一時保管、話の登場キャラは話と一緒に削除・復元される', async () => {
  const snap = await parseCharacterBaseZip(fx('cb-ok.zip'));
  const w = (await listWorks()).find((x) => x.title === 'キャラ参照テスト')!;
  const [ref] = await listCharRefs(w.id);
  await trashCharRef(ref.id, 'テスト花子');
  assert.equal((await listCharRefs(w.id)).length, 1);
  await restoreTrash(ref.id);
  assert.equal((await listCharRefs(w.id)).length, 2);
  const ep = await createEpisode(w.id, { pageCount: 2 });
  await addCharRef(w.id, ep.id, snap, { characterId: 'c_test2' });
  await trashEpisode(ep.id);
  assert.equal((await listCharRefs(w.id)).filter((r) => r.episodeId === ep.id).length, 0);
  await restoreTrash(ep.id);
  assert.equal((await listCharRefs(w.id)).filter((r) => r.episodeId === ep.id).length, 1);
});

await t('伏線：追加・状態の変更・機械的な注意（回収が張るより前、話が無い）・一時保管', async () => {
  const w = await createWork('伏線テスト');
  const e1 = await createEpisode(w.id, { pageCount: 4 });
  const e2 = await createEpisode(w.id, { pageCount: 4 });
  await assert.rejects(() => createForeshadow(w.id, { title: ' ' }));
  await assert.rejects(() => createForeshadow(w.id, { title: 'x', plantedPage: 0 }));
  const f = await createForeshadow(w.id, { title: '古い写真', plantedEpisodeId: e2.id, resolveEpisodeId: e1.id, characterIds: ['c_test1'] });
  const eps = [e1, e2];
  assert.deepEqual(foreshadowWarnings(f, eps), ['回収が、張るより前になっています']);
  const g = await updateForeshadow(f.id, { plantedEpisodeId: e1.id, plantedPage: 2, resolveEpisodeId: e2.id, status: 'resolved' });
  assert.deepEqual(foreshadowWarnings(g, eps), []);
  assert.deepEqual(foreshadowWarnings({ ...g, resolveEpisodeId: null }, eps), ['回収済みですが、回収した話が入っていません']);
  await trashEpisode(e2.id);
  assert.ok(foreshadowWarnings(g, [e1]).includes('回収する話が削除されています'), '話を消しても伏線は消さず、注意を出す');
  await restoreTrash(e2.id);
  await trashStoryItem('foreshadows', f.id);
  assert.equal((await listForeshadows(w.id)).length, 0);
  await restoreTrash(f.id);
  assert.equal((await listForeshadows(w.id))[0].status, 'resolved');
});

await t('時系列：追加・途中に入れる・並べ替え', async () => {
  const w = (await listWorks()).find((x) => x.title === '伏線テスト')!;
  const a = await createTimelineEvent(w.id, { title: '入学式', when: '4月' });
  const c = await createTimelineEvent(w.id, { title: '夏祭り', when: '8月' });
  await createTimelineEvent(w.id, { title: '遠足', when: '5月' }, a.id); // 入学式の後ろに入れる
  assert.deepEqual((await listTimeline(w.id)).map((e) => e.title), ['入学式', '遠足', '夏祭り']);
  await moveTimelineEvent(c.id, -1);
  assert.deepEqual((await listTimeline(w.id)).map((e) => e.title), ['入学式', '夏祭り', '遠足']);
  assert.deepEqual((await listTimeline(w.id)).map((e) => e.order), [1, 2, 3]);
  await assert.rejects(() => createTimelineEvent(w.id, { title: '' }));
});

await t('第2段階の総合：章・正式版・公開・キャラ参照・伏線・時系列がバックアップで往復し、IDのつながりが崩れない', async () => {
  const snap = await parseCharacterBaseZip(fx('cb-ok.zip'));
  await saveSnapshot(snap).catch(() => {});
  const w = await createWork('総合テスト');
  const ch = await createChapter(w.id, '第1章');
  const ep = await createEpisode(w.id, { pageCount: 2 });
  await updateEpisode(ep.id, { chapterId: ch.id });
  const p = await addProposal(ep.id, { kind: 'textname', page: 1, ai: 'Claude', content: '原案' });
  await setProposalStatus(p.id, 'adopted');
  await saveOfficialEdit(ep.id, 'textname', 1, '手直し後');
  await publishEpisode(ep.id);
  await saveOfficialEdit(ep.id, 'textname', 1, '改稿');
  const ref = await addCharRef(w.id, null, snap, { characterId: 'c_test1', variantId: 'v1', role: '主人公' });
  await addCharRef(w.id, ep.id, snap, { characterId: 'c_test2' });
  const fs = await createForeshadow(w.id, { title: '写真', plantedEpisodeId: ep.id, characterIds: [ref.characterId] });
  await createTimelineEvent(w.id, { title: '入学式', episodeIds: [ep.id], characterIds: [ref.characterId] });

  const before = {
    ep: await getEpisode(ep.id),
    official: await getOfficial(ep.id, 'textname', 1),
    refs: await listCharRefs(w.id),
    fs: await listForeshadows(w.id),
    tl: await listTimeline(w.id),
    ch: await listChapters(w.id),
  };
  const plan = await inspectBackup((await buildBackupZip()).blob);
  // 別の端末に移したつもりで、全部消してから戻す
  await applyRestore({ manifest: plan.manifest, stores: Object.fromEntries(Object.keys(plan.stores).map((k) => [k, []])) as any }, 'replace');
  assert.equal(await getEpisode(ep.id), undefined);
  await applyRestore(plan, 'replace');

  const after = {
    ep: await getEpisode(ep.id),
    official: await getOfficial(ep.id, 'textname', 1),
    refs: await listCharRefs(w.id),
    fs: await listForeshadows(w.id),
    tl: await listTimeline(w.id),
    ch: await listChapters(w.id),
  };
  assert.deepEqual(after.ep, before.ep, '話（章・正式版の印・公開の記録）');
  assert.equal(after.official.current?.content, '改稿');
  assert.equal(after.official.current?.reason, 'revise');
  assert.equal(after.official.publishedVersion?.content, '手直し後', '公開した版');
  assert.equal(after.official.versions.length, before.official.versions.length);
  assert.deepEqual(after.refs, before.refs, 'キャラ参照（ID）');
  assert.deepEqual(after.fs, before.fs);
  assert.deepEqual(after.tl, before.tl);
  assert.deepEqual(after.ch, before.ch);
  assert.equal(after.fs[0].plantedEpisodeId, ep.id, '伏線→話のID');
  assert.equal(after.tl[0].episodeIds[0], ep.id, '時系列→話のID');
  // 写しを読み込み直して名前が変わっても、IDで同じキャラを指す
  const renamed = { ...(await latestSnapshot())!, characters: snap.characters.map((c) => (c.id === 'c_test1' ? { ...c, name: '新しい名前' } : c)) };
  assert.equal(resolveRef(after.refs.find((r) => r.id === ref.id)!, renamed).name, '新しい名前');
  assert.equal(fs.characterIds[0], 'c_test1');
});

await t('取り込み：共通形式の見出し（複数件・日本語の見出し・JSON）を読める', async () => {
  const text = [
    'まえがきの文',
    '---',
    'workId: work_a',
    '話: 第2話',
    'ページ: ３',
    '種類: テキストネーム',
    'sourceAI: Claude',
    '---',
    '1コマ目：教室',
    '## 決定事項',
    '- 主人公は転校生',
    '## 未決',
    '- オチをどうするか',
    '---',
    '作品: ココロノート',
    'episode: 2',
    'kind: story',
    '---',
    'あらすじ本文',
  ].join('\n');
  const items = parseIncoming(text);
  assert.equal(items.length, 3, 'まえがき＋2件');
  assert.deepEqual(items[0].declared, {});
  assert.equal(items[1].declared.workId, 'work_a');
  assert.equal(items[1].declared.page, '３');
  assert.equal(items[1].body.startsWith('1コマ目：教室'), true);
  assert.deepEqual(items[1].decisions, ['主人公は転校生']);
  assert.deepEqual(items[1].openQuestions, ['オチをどうするか']);
  assert.equal(items[2].declared.work, 'ココロノート');
  const j = parseIncoming(JSON.stringify([{ schemaVersion: 1, workId: 'w', episodeId: 'e', page: 1, kind: 'imagename', sourceAI: 'ChatGPT', content: 'プロンプト', decisions: ['A'] }]), 'x.json');
  assert.equal(j[0].declared.kind, 'imagename');
  assert.equal(j[0].body, 'プロンプト');
  assert.deepEqual(j[0].decisions, ['A']);
  // 見出しのない文や、本文中の --- は1件の本文として扱う
  assert.equal(parseIncoming('ただのメモ\n---\nこれは区切り線\n---\n続き').length, 1);
});

await t('取り込み：振り分け先は ID優先、食い違い・不明は決めつけず確認待ち', async () => {
  const works = [{ id: 'w1', title: 'ココロノート' }, { id: 'w2', title: '師匠' }, { id: 'w3', title: '師匠' }];
  const eps = [{ id: 'e1', workId: 'w1', number: 1, pageCount: 4 }, { id: 'e2', workId: 'w1', number: 2, pageCount: 4 }, { id: 'e9', workId: 'w2', number: 1, pageCount: 4 }];
  let r = resolveTarget({ workId: 'w1', episodeId: 'e2', page: '3', kind: 'textname' }, works, eps);
  assert.deepEqual([r.workId, r.episodeId, r.page, r.kind, r.problems.length, r.how], ['w1', 'e2', 3, 'textname', 0, 'id']);
  r = resolveTarget({ work: 'ココロノート', episode: '第1話', kind: 'ストーリー' }, works, eps);
  assert.deepEqual([r.workId, r.episodeId, r.kind, r.problems.length, r.how], ['w1', 'e1', 'story', 0, 'name']);
  assert.ok(resolveTarget({ workId: 'nope', episode: '1', kind: 'story' }, works, eps).problems.some((p) => p.includes('ありません')), '知らない作品ID');
  assert.ok(resolveTarget({ workId: 'w1', work: '師匠', kind: 'story' }, works, eps).problems.some((p) => p.includes('食い違って')), 'IDと名前の食い違い');
  assert.ok(resolveTarget({ work: '師匠', episode: '1', kind: 'story' }, works, eps).problems.some((p) => p.includes('複数')), '同じ名前の作品が複数');
  const wrong = resolveTarget({ workId: 'w1', episodeId: 'e9', kind: 'story' }, works, eps);
  assert.ok(wrong.problems.some((p) => p.includes('別の作品')) && !wrong.episodeId, '別作品の話IDは使わない');
  assert.ok(resolveTarget({ workId: 'w1', episodeId: 'e1', episode: '2', kind: 'story' }, works, eps).problems.some((p) => p.includes('食い違って')), '話IDと話数の食い違い');
  assert.ok(resolveTarget({ workId: 'w1', episodeId: 'e1', page: '9', kind: 'textname' }, works, eps).problems.some((p) => p.includes('ありません')), 'ページの範囲外');
  assert.ok(resolveTarget({ workId: 'w1', episodeId: 'e1', kind: 'textname' }, works, eps).problems.some((p) => p.includes('ページが書かれていません')));
  assert.ok(resolveTarget({ workId: 'w1', episodeId: 'e1', kind: 'まんが' }, works, eps).problems.some((p) => p.includes('分かりません')));
  // 話のタイトルが続く書き方（「第1話テスト」）でも、先頭の話数で読む。話IDで決まっていれば読めなくても警告しない
  r = resolveTarget({ work: 'ココロノート', episode: '第1話テスト', kind: 'story' }, works, eps);
  assert.deepEqual([r.episodeId, r.problems.length], ['e1', 0], '第1話テスト');
  r = resolveTarget({ workId: 'w1', episodeId: 'e2', episode: '第２話 はじまり', page: '1', kind: 'textname' }, works, eps);
  assert.deepEqual([r.episodeId, r.problems.length], ['e2', 0], '話ID＋タイトル付きの話数');
  r = resolveTarget({ workId: 'w1', episodeId: 'e1', episode: 'テスト回', kind: 'story' }, works, eps);
  assert.deepEqual([r.episodeId, r.problems.length], ['e1', 0], '話IDで決まれば、読めない話の書き方は警告しない');
  assert.ok(resolveTarget({ workId: 'w1', episode: 'テスト回', kind: 'story' }, works, eps).problems.some((p) => p.includes('数として読めません')), '話IDが無く読めないときは警告');
  assert.equal(resolveTarget({}, works, eps).how, 'none');
  assert.equal(resolveTarget({ kind: 'メモ' }, works, eps).kind, 'other');
});

await t('受信箱：取り込み→登録は「検討中の案」になるだけで正式版は変わらない／確認待ちは登録できない', async () => {
  const w = await createWork('受信箱テスト');
  const ep = await createEpisode(w.id, { pageCount: 3 });
  const p0 = await addProposal(ep.id, { kind: 'textname', page: 1, ai: '自分', content: '正式版の元' });
  await setProposalStatus(p0.id, 'adopted');
  const officialBefore = (await getOfficial(ep.id, 'textname', 1)).current!;
  const tpl = makeTemplate({ workId: w.id, workTitle: w.title, episodeId: ep.id, episodeNumber: 1, page: 1, kind: 'textname' });
  const reply = tpl.split('\n').slice(2).join('\n').replace('（あなたのAIの名前。例：ChatGPT）', 'Gemini').replace('（ここに本文）', 'Geminiの案') + '\n---\nworkId: no_such_work\nkind: story\n---\n迷子の本文';
  const items = await ingest(reply, { ai: '不明' });
  assert.equal(items.length, 2);
  assert.equal(items[0].problems.length, 0);
  assert.equal(items[0].sourceAi, 'Gemini');
  assert.ok(items[1].problems.length > 0);
  await assert.rejects(() => fileInboxItem(items[1].id), /確認が必要/);
  const r = await fileAllReady();
  assert.deepEqual(r, { filed: 1, left: 1 });
  const ps = await listProposals(ep.id);
  const filed = ps.find((p) => p.content === 'Geminiの案')!;
  assert.equal(filed.status, 'considering', '自動で採用しない');
  assert.equal((await getOfficial(ep.id, 'textname', 1)).current?.id, officialBefore.id, '正式版は変わらない');
  // 確認待ちを手で振り分け直すと登録できる
  const fixed = await setInboxTarget(items[1].id, { workId: w.id, episodeId: ep.id, page: null, kind: 'story' });
  assert.equal(fixed.problems.length, 0);
  await fileInboxItem(items[1].id);
  assert.ok((await listInbox()).every((x) => x.workId !== w.id || x.status === 'filed'));
  assert.equal((await listInbox()).find((x) => x.id === items[1].id)?.raw.includes('no_such_work'), true, '原文はそのまま残る');
});

await t('検索：ひらがな/カタカナ・全角/半角を同じに扱い、空白はすべて含むもの', async () => {
  assert.equal(normalize('ココロＡＢＣ１'), 'こころabc1');
  const docs = [
    { id: '1', type: 'proposal' as const, title: 'GPTの案', where: 'テスト作 / 第1話', text: '屋上でアキがノートを拾う', href: '/x', workId: 'w1', updatedAt: '2026-01-01' },
    { id: '2', type: 'material' as const, title: 'メモ', where: '作品未定', text: 'あきのノートは青い', href: null, workId: null, updatedAt: '2026-01-02' },
  ];
  assert.equal(searchDocs(docs, 'あき').length, 2);
  assert.equal(searchDocs(docs, 'ｱｷ ノート').length, 2);
  assert.equal(searchDocs(docs, 'あき 屋上').length, 1);
  assert.equal(searchDocs(docs, 'あき', { workId: 'w1' }).length, 1);
  assert.equal(searchDocs(docs, 'あき', { group: 'material' })[0].doc.id, '2');
  const h = searchDocs(docs, 'ｱｷ', { group: 'proposal' })[0];
  assert.equal(h.snippet.match, 'アキ', '前後の文は元の文字のまま');
  assert.equal(searchDocs(docs, '   ').length, 0);
});

await t('資料庫：直接入れた資料は未整理・原文そのまま。整理でき、全部まとめて検索できる（一時保管は除く）', async () => {
  const w = await createWork('検索テスト作（架空）');
  const ep = await createEpisode(w.id, { pageCount: 2 });
  await addProposal(ep.id, { kind: 'textname', page: 1, ai: 'Claude', content: 'ペンギン部長が登場する', memo: '' });
  const m = await addMaterial('---\nkind: story\n---\nペンギンの設定メモ', { title: '設定メモ' });
  assert.equal(m.status, 'archived');
  assert.equal(m.raw, '---\nkind: story\n---\nペンギンの設定メモ', '見出しがあっても分けずにそのまま');
  assert.ok((await listLibrary()).some((x) => x.id === m.id && !x.organized));
  const u = await updateMaterial(m.id, { workId: w.id, memo: '第1話用', organized: true });
  assert.equal(u.organized, true);
  assert.equal(u.workId, w.id);
  const [dismissed] = await ingest('片付けたペンギンの話');
  const d = await db();
  await d.put('sources', { ...dismissed, status: 'dismissed' });
  let docs = await buildSearchDocs();
  const hits = searchDocs(docs, 'ぺんぎん');
  assert.ok(hits.some((h) => h.doc.type === 'proposal' && h.doc.where.includes('1ページ')), '案が見つかる（どこにあるか付き）');
  assert.ok(hits.some((h) => h.doc.type === 'material' && h.doc.where.includes('整理済み')), '資料が見つかる');
  assert.ok(hits.some((h) => h.doc.type === 'inbox' && h.doc.id === dismissed.id), '片付けた受信箱も見つかる');
  assert.ok(searchDocs(docs, '第1話用').some((h) => h.doc.id === m.id), 'メモでも見つかる');
  await trashWork(w.id);
  docs = await buildSearchDocs();
  assert.ok(!searchDocs(docs, 'ぺんぎん').some((h) => h.doc.type === 'proposal' && h.doc.workId === w.id), '削除した作品の案は出ない');
});

await t('部分採用：選んだ行だけを基準のその位置に入れる', async () => {
  const a = '1コマ目：朝\n2コマ目：昼\n4コマ目：夜';
  const b = '1コマ目：朝\n2コマ目：昼\n3コマ目：夕方\n4コマ目：夜\n5コマ目：おまけ';
  const lines = diffLines(a, b);
  const idx3 = lines.findIndex((l) => l.text === '3コマ目：夕方');
  const r = mergeLines(a, b, new Set([idx3]));
  assert.equal(r.text, '1コマ目：朝\n2コマ目：昼\n3コマ目：夕方\n4コマ目：夜');
  assert.deepEqual(r.used, ['3コマ目：夕方']);
  assert.equal(mergeLines(a, b, new Set()).text, a, '選ばなければ基準のまま');
  assert.deepEqual(paragraphs('一\n\n二\n三'), ['一', '二\n三']);
  assert.deepEqual(paragraphs('一\n二'), ['一', '二']);
});

await t('部分採用：保存すると新しい版。採用だった案は検討中、一部を使った案は「一部採用」。記録が残り、手直し・戻すでも引き継ぐ', async () => {
  const w = await createWork('部分採用テスト作（架空）');
  const ep = await createEpisode(w.id, { pageCount: 3 });
  const g = await addProposal(ep.id, { kind: 'textname', page: 2, ai: 'ChatGPT', content: '1コマ目：朝', memo: '' });
  const c = await addProposal(ep.id, { kind: 'textname', page: 2, ai: 'Claude', content: '1コマ目：朝\n2コマ目：昼', memo: '' });
  const other = await addProposal(ep.id, { kind: 'textname', page: 3, ai: 'Gemini', content: '別ページ', memo: '' });
  await setProposalStatus(g.id, 'adopted');
  const v1 = (await getOfficial(ep.id, 'textname', 2)).current!;
  await assert.rejects(() => saveMerged(ep.id, 'textname', 2, 'x', { baseManuscriptId: v1.id, baseProposalId: null, mergedFrom: [{ proposalId: other.id, ai: 'Gemini', lines: ['別ページ'] }] }), '別ページの案は混ぜられない');
  await assert.rejects(() => saveMerged(ep.id, 'textname', 2, '  ', { baseManuscriptId: v1.id, baseProposalId: null, mergedFrom: [] }));
  const ms = await saveMerged(ep.id, 'textname', 2, '1コマ目：朝\n2コマ目：昼', { baseManuscriptId: v1.id, baseProposalId: null, mergedFrom: [{ proposalId: c.id, ai: 'Claude', lines: ['2コマ目：昼'] }] });
  assert.equal(ms.no, 2);
  assert.equal(ms.reason, 'merge');
  assert.equal(ms.baseManuscriptId, v1.id);
  assert.deepEqual(ms.mergedFrom, [{ proposalId: c.id, ai: 'Claude', lines: ['2コマ目：昼'] }]);
  const view = await getOfficial(ep.id, 'textname', 2);
  assert.equal(view.current?.id, ms.id, '正式版になる');
  assert.equal(view.versions.length, 2, '前の版は残る');
  const ps = await listProposals(ep.id);
  const gg = ps.find((p) => p.id === g.id)!;
  const cc = ps.find((p) => p.id === c.id)!;
  assert.equal(gg.status, 'considering', '採用だった案は検討中に');
  assert.ok(isPartial(gg, view.current), '元にした正式版の案は一部採用');
  assert.ok(isPartial(cc, view.current), '行を使った案は一部採用');
  assert.ok(!isPartial(ps.find((p) => p.id === other.id)!, view.current));
  assert.ok(ms.sourceAi?.includes('ChatGPT') && ms.sourceAi?.includes('Claude'));
  // 手直ししても「一部採用」は続く
  const ed = await saveOfficialEdit(ep.id, 'textname', 2, '1コマ目：朝\n2コマ目：昼（直した）');
  assert.deepEqual(ed.partialProposalIds?.sort(), [g.id, c.id].sort());
  // 案をまるごと採用すると「一部採用」は消える
  await setProposalStatus(c.id, 'adopted');
  const v4 = (await getOfficial(ep.id, 'textname', 2)).current!;
  assert.ok(!isPartial(gg, v4));
  // 部分採用の版に戻すと、記録も戻る
  const back = await restoreVersion(ms.id);
  assert.deepEqual(back.mergedFrom, ms.mergedFrom);
  const ps2 = await listProposals(ep.id);
  assert.ok(isPartial(ps2.find((p) => p.id === c.id)!, back), '戻すと採用の印は外れ、一部採用に');
  // 公開済みでも、公開した版はそのまま
  await publishEpisode(ep.id);
  const pubId = (await getEpisode(ep.id))!.published!.versions['textname|2'];
  const after = await saveMerged(ep.id, 'textname', 2, '公開後のまとめ直し', { baseManuscriptId: back.id, baseProposalId: null, mergedFrom: [] });
  const e2 = (await getEpisode(ep.id))!;
  assert.equal(e2.published!.versions['textname|2'], pubId);
  assert.equal(e2.official!['textname|2'], after.id);
});

await t('決定事項：理由の切り出し・AIへの依頼文の答えを受信箱で読める', async () => {
  assert.deepEqual(splitReason('主人公は小5（理由：読者層に合わせる）'), { text: '主人公は小5', reason: '読者層に合わせる' });
  assert.deepEqual(splitReason('舞台は離島 理由: 取材できるから'), { text: '舞台は離島', reason: '取材できるから' });
  assert.deepEqual(splitReason('ただの一行'), { text: 'ただの一行', reason: '' });
  const req = makeDecisionRequest({ workId: 'w_x', workTitle: '架空作' });
  const answer = req.split('\n').slice(2).join('\n').replace('（あなたのAIの名前。例：ChatGPT）', 'Gemini')
    .replace('- 決まったこと（理由：なぜそう決めたか）', '- 主人公は小5（理由：読者層）')
    .replace('- まだ決まっていないこと・次に話し合う論点', '- 最終回の舞台')
    .replace('- やめた案（理由：なぜやめたか）', '- 魔法の設定（理由：世界観に合わない）')
    .replace('- 次にやること', '- 第2話のプロットを3案');
  const [p] = parseIncoming(answer);
  assert.equal(p.declared.ai, 'Gemini');
  assert.deepEqual(p.decisions, ['主人公は小5（理由：読者層）']);
  assert.deepEqual(p.openQuestions, ['最終回の舞台']);
  assert.deepEqual(p.rejected, ['魔法の設定（理由：世界観に合わない）']);
  assert.deepEqual(p.nextActions, ['第2話のプロットを3案']);
  const rows = decisionCandidates({ decisions: p.decisions, openQuestions: p.openQuestions, nextActions: p.nextActions, rejectedList: p.rejected }, splitReason);
  assert.deepEqual(rows.map((r) => r.status), ['decided', 'open', 'rejected', 'next']);
  assert.equal(rows[2].reason, '世界観に合わない');
});

await t('決定事項：選んだ行だけ登録・出典つき。状態の変更と直しは履歴に残る。ホームの未解決・次の制作に出る', async () => {
  const w = await createWork('決定事項テスト作（架空）');
  const ep = await createEpisode(w.id, { pageCount: 1 });
  const [it] = await ingest(`---\nworkId: ${w.id}\nkind: other\nsourceAI: Claude\n---\n## 決定事項\n- 主人公は小5（理由：読者層）\n## 未決\n- 最終回の舞台\n## 次の作業\n- 第2話のプロット`);
  assert.equal(it.workId, w.id);
  await assert.rejects(() => fileDecisionsFromInbox(it.id, w.id, []), '何も選ばないと登録しない');
  const other = await createWork('別作（架空）');
  const otherEp = await createEpisode(other.id, { pageCount: 1 });
  await assert.rejects(() => fileDecisionsFromInbox(it.id, w.id, [{ status: 'open', text: 'x', episodeId: otherEp.id }]), '別作品の話は付けられない');
  assert.equal((await listDecisions(w.id)).length, 0, '失敗したら何も残らない');
  const out = await fileDecisionsFromInbox(it.id, w.id, [
    { status: 'decided', text: '主人公は小5', reason: '読者層', episodeId: ep.id },
    { status: 'open', text: '最終回の舞台' },
    { status: 'next', text: '第2話のプロット' },
  ]);
  assert.equal(out.length, 3);
  assert.equal(out[0].source?.inboxId, it.id);
  assert.equal(out[0].source?.ai, 'Claude');
  assert.ok((await listInbox()).find((x) => x.id === it.id)?.decisionsFiledAt, '受信箱に登録済みの印');
  let dash = await loadDashboard();
  assert.ok(dash.openByWork.some((o) => o.workId === w.id && o.count === 1));
  assert.ok(dash.nextActions.some((a) => a.text === '第2話のプロット' && a.href === `/works/${w.id}/decisions`), '次の作業の一番上がホームに出る');
  const open = out[1];
  const dec = await setDecisionStatus(open.id, 'decided', '取材できる離島に決めた');
  assert.equal(dec.status, 'decided');
  assert.equal(dec.reason, '取材できる離島に決めた');
  assert.deepEqual(dec.history!.map((h) => [h.from, h.to]), [[null, 'open'], ['open', 'decided']]);
  const ed = await updateDecision(dec.id, { text: '最終回の舞台は離島' });
  assert.equal(ed.history!.at(-1)!.note, '内容を直した');
  await setDecisionStatus(out[2].id, 'done');
  dash = await loadDashboard();
  assert.ok(!dash.nextActions.some((a) => a.text === '第2話のプロット'), '済みはホームに出ない');
  assert.equal(dash.openByWork.find((o) => o.workId === w.id), undefined);
  const manual = await addDecision(w.id, { status: 'rejected', text: '魔法の設定', reason: '世界観に合わない' });
  assert.equal(manual.source, null);
  await trashDecision(manual.id);
  assert.ok(!(await listDecisions(w.id)).some((x) => x.id === manual.id));
  await restoreTrash(manual.id);
  assert.ok((await listDecisions(w.id)).some((x) => x.id === manual.id), '一時保管から戻せる');
  const docs = await buildSearchDocs();
  assert.ok(searchDocs(docs, '離島').some((h) => h.doc.type === 'decision' && h.doc.where.includes('決定')), '検索で見つかる');
});

// ---------- 第3段階⑤ 総点検 ----------
await t('総点検：間違ったID・消えた話あての取り込みでは、正式版も案も変わらない（二重登録もしない）', async () => {
  const w = await createWork('総点検A（架空）');
  const ep = await createEpisode(w.id, { pageCount: 2 });
  const p0 = await addProposal(ep.id, { kind: 'story', page: null, ai: 'Claude', content: '正式な筋' });
  await setProposalStatus(p0.id, 'adopted');
  const off0 = (await getOfficial(ep.id, 'story', null)).current!;
  const other = await createWork('総点検B（架空）');
  const otherEp = await createEpisode(other.id, { pageCount: 1 });
  const items = await ingest(
    [
      `---\nworkId: no_such\nepisodeId: ${ep.id}\nkind: story\n---\n存在しない作品ID`,
      `---\nworkId: ${w.id}\nepisodeId: ${otherEp.id}\nkind: story\n---\n別作品の話ID`,
      `---\nworkId: ${w.id}\nepisodeId: ${ep.id}\npage: 9\nkind: textname\n---\n範囲外のページ`,
      `---\nworkId: ${w.id}\n話: 1\nepisodeId: ${ep.id}\n作品: 総点検B（架空）\nkind: story\n---\nIDと名前の食い違い`,
      `---\nworkId: ${w.id}\nepisodeId: ${ep.id}\nkind: story\n---\n正しいもの`,
    ].join('\n'),
  );
  assert.equal(items.length, 5);
  assert.deepEqual(items.map((x) => x.problems.length > 0), [true, true, true, true, false]);
  for (const it of items.slice(0, 4)) await assert.rejects(() => fileInboxItem(it.id), '確認待ちは登録しない');
  // 正しいものでも、登録前に話が消えたら登録しない（確認待ちのまま）
  const good = items[4];
  await trashEpisode(ep.id);
  await assert.rejects(() => fileInboxItem(good.id), /話が見つかりません/);
  assert.equal((await listInbox()).find((x) => x.id === good.id)?.status, 'pending');
  const r = await fileAllReady();
  assert.ok(r.left >= 1, '失敗したものは残す');
  await restoreTrash(ep.id);
  // 作品だけ消えた場合も登録しない
  await trashWork(w.id);
  await assert.rejects(() => fileInboxItem(good.id), /作品が見つかりません/);
  await restoreTrash(w.id);
  const filed = await fileInboxItem(good.id);
  await assert.rejects(() => fileInboxItem(good.id), /片付いて/, '二重登録しない');
  const ps = (await listProposals(ep.id)).filter((x) => x.content === '正しいもの');
  assert.equal(ps.length, 1);
  assert.equal(ps[0].status, 'considering');
  assert.equal(filed.filedProposalId, ps[0].id);
  assert.equal((await getOfficial(ep.id, 'story', null)).current?.id, off0.id, '正式版は変わらない');
  // 決定事項も、別作品の話や消えた作品には登録しない
  await assert.rejects(() => addDecision(w.id, { status: 'open', text: 'x', episodeId: otherEp.id }));
  await assert.rejects(() => addDecision('no_such_work', { status: 'open', text: 'x' }));
});

await t('総点検：2つの画面で同時に手直し・採用・まとめ直しをしても、版は消えず全部履歴に残る', async () => {
  const w = await createWork('同時操作テスト（架空）');
  const ep = await createEpisode(w.id, { pageCount: 1 });
  const a = await addProposal(ep.id, { kind: 'textname', page: 1, ai: 'ChatGPT', content: 'A案' });
  const b = await addProposal(ep.id, { kind: 'textname', page: 1, ai: 'Claude', content: 'B案' });
  await setProposalStatus(a.id, 'adopted');
  const v1 = (await getOfficial(ep.id, 'textname', 1)).current!;
  // 画面1：v1 から手直しを始める
  const e1 = await saveOfficialEdit(ep.id, 'textname', 1, 'A案（画面1で手直し）', v1.id);
  assert.ok(!e1.conflict);
  // 画面2：その間にB案を採用
  await setProposalStatus(b.id, 'adopted');
  const v3 = (await getOfficial(ep.id, 'textname', 1)).current!;
  assert.equal(v3.content, 'B案');
  // 画面1：古いつもりのまま続けて保存 → 上書きでまとめず、新しい版として残る
  const e2 = await saveOfficialEdit(ep.id, 'textname', 1, 'A案（画面1でさらに手直し）', e1.id);
  assert.equal(e2.conflict, true);
  const view = await getOfficial(ep.id, 'textname', 1);
  const contents = view.versions.map((m) => m.content);
  assert.ok(contents.includes('A案（画面1で手直し）') && contents.includes('B案') && contents.includes('A案（画面1でさらに手直し）'), '全部の版が残る');
  // 画面2：古い正式版をもとにまとめ直しても、新しい版として残る（気づけるように印）
  const m = await saveMerged(ep.id, 'textname', 1, 'まとめ直し', { baseManuscriptId: v3.id, baseProposalId: null, mergedFrom: [] });
  assert.equal(m.conflict, true);
  assert.equal((await getOfficial(ep.id, 'textname', 1)).versions.length, view.versions.length + 1);
  // 同時に書き込んでも、どちらも失われない
  const [x, y] = await Promise.all([
    saveOfficialEdit(ep.id, 'textname', 1, '同時1', m.id),
    saveMerged(ep.id, 'textname', 1, '同時2', { baseManuscriptId: m.id, baseProposalId: null, mergedFrom: [] }),
  ]);
  const all = (await getOfficial(ep.id, 'textname', 1)).versions;
  assert.ok(all.some((v) => v.id === x.id) && all.some((v) => v.id === y.id));
  assert.equal(new Set(all.map((v) => v.no)).size, all.length, '版の番号が重ならない');
});

await t('総点検：第3段階のデータ（資料・部分採用・決定事項・受信箱）がバックアップで往復する', async () => {
  const w = await createWork('第3段階往復（架空）');
  const ep = await createEpisode(w.id, { pageCount: 1 });
  const p = await addProposal(ep.id, { kind: 'textname', page: 1, ai: 'Gemini', content: '1行目\n2行目' });
  const ms = await saveMerged(ep.id, 'textname', 1, '1行目', { baseManuscriptId: null, baseProposalId: null, mergedFrom: [{ proposalId: p.id, ai: 'Gemini', lines: ['1行目'] }] });
  const mat = await addMat('資料の本文', { title: '往復資料', workId: w.id });
  await updateMaterial(mat.id, { memo: 'メモ', organized: true });
  const [ib] = await ingest(`---\nworkId: ${w.id}\nkind: other\n---\n## 未決\n- 往復の論点`);
  const [dec] = await fileDecisionsFromInbox(ib.id, w.id, [{ status: 'open', text: '往復の論点' }]);
  await setDecisionStatus(dec.id, 'decided', '理由あり');
  const before = await readAllStores();
  const plan = await inspectBackup((await buildBackupZip()).blob);
  await applyRestore({ manifest: plan.manifest, stores: Object.fromEntries(Object.keys(plan.stores).map((k) => [k, []])) as any }, 'replace');
  assert.equal((await listDecisions(w.id)).length, 0);
  await applyRestore(plan, 'replace');
  const after = await readAllStores();
  for (const k of STORES) if (k !== 'meta') assert.equal((after as any)[k].length, (before as any)[k].length, k);
  const v = (await getOfficial(ep.id, 'textname', 1)).current!;
  assert.equal(v.id, ms.id);
  assert.deepEqual(v.mergedFrom, ms.mergedFrom);
  assert.ok(isPartial((await listProposals(ep.id))[0], v));
  const m2 = (await listLibrary()).find((x) => x.id === mat.id)!;
  assert.equal(m2.memo, 'メモ');
  assert.equal(m2.organized, true);
  const d2 = (await listDecisions(w.id))[0];
  assert.equal(d2.status, 'decided');
  assert.equal(d2.source?.inboxId, ib.id);
  assert.deepEqual(d2.history!.map((h) => h.to), ['open', 'decided']);
  assert.ok((await listInbox()).find((x) => x.id === ib.id)?.decisionsFiledAt);
});

await t('総点検：古い形式（v4）のバックアップは読めて、新しすぎる形式（いまより新しい版）は断る', async () => {
  const enc = new TextEncoder();
  const mk = (fv: number, stores: Record<string, unknown[]>) =>
    makeZip([
      { name: 'manifest.json', data: enc.encode(JSON.stringify({ app: 'MANGA MASTER BASE', formatVersion: fv, appVersion: 'x', exportedAt: '2026-12-01T00:00:00.000Z', counts: {}, files: 0 })) },
      { name: 'data.json', data: enc.encode(JSON.stringify({ formatVersion: fv, stores })) },
    ]);
  // 確かめ：いま作るZIPの目録が、このテストの作りと同じ名前であること
  const real = (await buildBackupZip()).blob;
  const mf = JSON.parse(await readText(real, (await listEntries(real)).find((e) => e.name === 'manifest.json')!, 1e6));
  assert.equal(mf.app, 'MANGA MASTER BASE');
  const t0 = '2026-11-01T00:00:00.000Z';
  const oldWork = { id: 'work_old_v4', title: 'v4の作品', status: 'active', nextAction: '', createdAt: t0, updatedAt: t0 };
  const oldDecision = { id: 'dec_old', workId: 'work_old_v4', status: 'open', text: '理由も履歴もない古い決定事項', createdAt: t0, updatedAt: t0 };
  const oldInbox = { id: 'inbox_old', origin: 'inbox', raw: 'x', body: 'x', fileName: null, sourceAi: 'ChatGPT', title: 'x', page: null, kind: 'other', how: 'none', problems: [], declared: {}, decisions: [], openQuestions: [], nextActions: [], status: 'archived', filedProposalId: null, createdAt: t0, updatedAt: t0 };
  const plan = await inspectBackup(mk(4, { works: [oldWork], decisions: [oldDecision], sources: [oldInbox] }));
  await applyRestore(plan, 'merge');
  assert.equal((await getWork('work_old_v4'))?.title, 'v4の作品');
  const ds = await listDecisions('work_old_v4');
  assert.equal(ds[0].text, '理由も履歴もない古い決定事項');
  await setDecisionStatus('dec_old', 'decided', '移行後に決めた');
  assert.equal((await listDecisions('work_old_v4'))[0].history!.length, 1, '履歴が無くても状態を変えられる');
  assert.ok((await listLibrary()).some((x) => x.id === 'inbox_old' && !x.organized), 'メモ・整理済みが無くても未整理として読める');
  await assert.rejects(() => inspectBackup(mk(DATA_FORMAT_VERSION + 1, {})), /新しい版のアプリ/);
});

await t('総点検：一時保管から種類ごとに戻せる（資料・受信箱・決定事項・案）。話が無い案は戻さない', async () => {
  const w = await createWork('一時保管テスト（架空）');
  const ep = await createEpisode(w.id, { pageCount: 1 });
  const p = await addProposal(ep.id, { kind: 'story', page: null, ai: 'Claude', content: '筋' });
  const mat = await addMat('戻す資料', { workId: w.id });
  const [ib] = await ingest('戻す受信箱');
  const dec = await addDecision(w.id, { status: 'next', text: '戻す作業' });
  await trashProposal(p.id);
  await trashInboxItem(mat.id);
  await trashInboxItem(ib.id);
  await trashDecision(dec.id);
  for (const id of [mat.id, ib.id, dec.id]) await restoreTrash(id);
  assert.ok((await listLibrary()).some((x) => x.id === mat.id));
  assert.ok((await listInbox()).some((x) => x.id === ib.id));
  assert.ok((await listDecisions(w.id)).some((x) => x.id === dec.id));
  await trashEpisode(ep.id);
  await assert.rejects(() => restoreTrash(p.id), /話が見つかりません/);
  await restoreTrash(ep.id);
  await restoreTrash(p.id);
  assert.ok((await listProposals(ep.id)).some((x) => x.id === p.id));
});

// ---------- 第4段階① 制作ルールと制作記憶 ----------
await t('制作ルール：無くても使える。共通・作品ごと × 頼む内容ごとに当てはまり、同じ項目が重なったら使わずに確認へ', async () => {
  const w = await createWork('ルールテスト（架空）');
  const w2 = await createWork('ルール別作（架空）');
  assert.deepEqual(await rulesFor(w.id, 'story'), { rules: [], conflicts: [] }, 'ルールが無くても動く');
  await assert.rejects(() => addRule(null, { purpose: 'all', title: ' ', text: 'x' }));
  await assert.rejects(() => addRule('no_such', { purpose: 'all', title: 'a', text: 'x' }));
  const common = await addRule(null, { purpose: 'all', title: '言葉づかい', text: '小学生が読める言葉で' });
  const mineTn = await addRule(w.id, { purpose: 'textname', title: 'コマ数', text: '1ページ5コマまで' });
  await addRule(w2.id, { purpose: 'all', title: '別作のルール', text: 'x' });
  const s1 = await rulesFor(w.id, 'story');
  assert.deepEqual(s1.rules.map((r) => r.id), [common.id], 'ストーリー依頼には共通だけ');
  const t1 = await rulesFor(w.id, 'textname');
  assert.deepEqual(t1.rules.map((r) => r.id).sort(), [common.id, mineTn.id].sort(), 'テキストネーム依頼には共通＋作品の');
  assert.ok(!t1.rules.some((r) => r.title === '別作のルール'), '別の作品のルールは入らない');
  // 作品ごとに同じ項目名（全角半角・空白の違いも同じ扱い）→ 重なり
  const mineWord = await addRule(w.id, { purpose: 'story', title: '言葉 づかい', text: '大人向けの言葉で' });
  const s2 = await rulesFor(w.id, 'story');
  assert.equal(s2.conflicts.length, 1);
  assert.deepEqual(s2.conflicts[0].rules.map((r) => r.id).sort(), [common.id, mineWord.id].sort());
  assert.ok(!s2.rules.some((r) => r.title.includes('言葉')), '重なった項目は、選ぶまで使わない');
  assert.equal((await rulesFor(w.id, 'imagename')).conflicts.length, 0, '画像ネーム依頼では重ならない');
  await updateRule(mineWord.id, { enabled: false });
  assert.equal((await rulesFor(w.id, 'story')).conflicts.length, 0, '使わないにすると重なりが消える');
  await trashRule(mineTn.id);
  assert.ok(!(await listRules(w.id)).some((r) => r.id === mineTn.id));
  await restoreTrash(mineTn.id);
  assert.ok((await listRules(w.id)).some((r) => r.id === mineTn.id), '一時保管から戻せる');
  assert.ok(searchDocs(await buildSearchDocs(), '小学生が読める').some((h) => h.doc.type === 'rule' && h.doc.where.startsWith('共通')), '共通ルールも検索できる');
});

await t('制作記憶：受信箱から「承認待ち」で入り、承認したものだけ使う。直すと承認し直し。出典つき', async () => {
  const w = await createWork('記憶テスト（架空）');
  const ep = await createEpisode(w.id, { pageCount: 1 });
  const other = await createWork('記憶の別作（架空）');
  const otherEp = await createEpisode(other.id, { pageCount: 1 });
  const [it] = await ingest(`---\nworkId: ${w.id}\nkind: other\ntitle: 話し合いの要約\nsourceAI: Gemini\n---\n第1話は友だちとのすれ違いを描く`);
  assert.equal(it.title, '話し合いの要約');
  const m = await memoryFromInbox(it.id, w.id);
  assert.equal(m.approved, false, '受信箱からは承認待ち');
  assert.equal(m.source?.inboxId, it.id);
  assert.equal(m.source?.ai, 'Gemini');
  const ok = await setMemoryApproved(m.id, true);
  assert.ok(ok.approved && ok.approvedAt);
  const same = await updateMemory(m.id, { title: '題名だけ直す' });
  assert.equal(same.approved, true, '題名だけなら承認のまま');
  const changed = await updateMemory(m.id, { text: '第1話はすれ違いから仲直りまで' });
  assert.equal(changed.approved, false, '中身を直したら承認し直し');
  await assert.rejects(() => updateMemory(m.id, { episodeId: otherEp.id }), '別作品の話は付けられない');
  const mine = await addMemory(w.id, { title: '', text: '自分のメモ\n2行目', episodeId: ep.id, approved: true });
  assert.equal(mine.title, '自分のメモ');
  assert.equal(mine.approved, true);
  await assert.rejects(() => addMemory(w.id, { title: 'x', text: '  ' }));
  await trashMemory(mine.id);
  await restoreTrash(mine.id);
  assert.equal((await listMemories(w.id)).length, 2);
  assert.ok(searchDocs(await buildSearchDocs(), 'すれ違い').some((h) => h.doc.type === 'memory' && h.doc.where.includes('承認待ち')));
  // バックアップで往復
  const plan = await inspectBackup((await buildBackupZip()).blob);
  await applyRestore({ manifest: plan.manifest, stores: Object.fromEntries(Object.keys(plan.stores).map((k) => [k, []])) as any }, 'replace');
  assert.equal((await listMemories(w.id)).length, 0);
  await applyRestore(plan, 'replace');
  assert.deepEqual((await listMemories(w.id)).map((x) => x.approved).sort(), [false, true]);
  assert.ok((await listRules(null)).length >= 1, 'ルールも往復する');
});

// ---------- 第4段階② 制作依頼と引き継ぎ資料 ----------
await t('制作依頼：頼む内容ごとに正式版・キャラ設定・ルール・伏線・記憶・決定事項を組み立て、返事の見出しに依頼IDと参照版が入る', async () => {
  const snap = await parseCharacterBaseZip(fx('cb-ok.zip'));
  await saveSnapshot(snap).catch(() => {});
  const w = await createWork('依頼テスト（架空）');
  await updateWork(w.id, { theme: '友情のテーマ' });
  const ep1 = await createEpisode(w.id, { pageCount: 3 });
  const ep2 = await createEpisode(w.id, { pageCount: 3 });
  const s1 = await addProposal(ep1.id, { kind: 'story', page: null, ai: 'Claude', content: '第1話の筋' });
  await setProposalStatus(s1.id, 'adopted');
  const s2 = await addProposal(ep2.id, { kind: 'story', page: null, ai: 'Claude', content: '第2話の筋' });
  await setProposalStatus(s2.id, 'adopted');
  const t1 = await addProposal(ep2.id, { kind: 'textname', page: 1, ai: 'Gemini', content: '1ページ目のネーム' });
  await setProposalStatus(t1.id, 'adopted');
  await addCharRef(w.id, null, snap, { characterId: 'c_test1', role: '主人公' });
  await addRule(w.id, { purpose: 'textname', title: 'コマ数', text: '1ページ5コマまで' });
  await addRule(w.id, { purpose: 'story', title: 'ページ数', text: '8ページ以内' });
  await addRule(null, { purpose: 'all', title: '依頼テストの言葉', text: '共通：やさしい言葉' });
  const conflictRule = await addRule(w.id, { purpose: 'textname', title: '依頼テストの言葉', text: '作品：ていねい語' });
  await createForeshadow(w.id, { title: '古い写真', detail: '机の中にある', plantedEpisodeId: ep2.id, characterIds: [] });
  await addMemory(w.id, { title: '承認済みの記憶', text: '主人公は転校生', approved: true });
  await addMemory(w.id, { title: '承認待ちの記憶', text: 'まだ使わない内容' });
  await addDecision(w.id, { status: 'decided', text: '舞台は小学校', reason: '読者層' });
  await addDecision(w.id, { status: 'rejected', text: '魔法の設定', reason: '世界観に合わない' });
  await addDecision(w.id, { status: 'decided', text: '第1話だけの決定', episodeId: ep1.id });

  await assert.rejects(() => createRequest({ workId: w.id, purpose: 'textname', episodeId: ep2.id }), /ページ/);
  await assert.rejects(() => createRequest({ workId: w.id, purpose: 'story' }), /話/);
  const r = await createRequest({ workId: w.id, episodeId: ep2.id, page: 2, purpose: 'textname', ai: 'ChatGPT' });
  assert.match(r.instruction, /第2話 2ページのテキストネーム/);
  const h = await gatherHandoff(r);
  assert.deepEqual(h.officials.map((o) => o.content), ['第2話の筋', '1ページ目のネーム'], 'ストーリーと前のページの正式版（このページはまだ無い）');
  assert.equal(h.baseVersionId, null);
  assert.equal(h.cast[0].name, 'テスト花子');
  assert.ok(h.cast[0].settings.some((x) => x.value === '明るい'), 'キャラの設定が入る');
  const rt = h.rules.map((x) => x.text);
  assert.ok(rt.includes('1ページ5コマまで'));
  assert.ok(!rt.includes('作品：ていねい語') && !rt.includes('共通：やさしい言葉'), '重なったルールは選ぶまで入れない');
  assert.ok(!rt.includes('8ページ以内'), 'ストーリー用のルールは入れない');
  assert.equal(h.conflicts.length, 1);
  assert.deepEqual(h.memories.map((m) => m.title), ['承認済みの記憶'], '承認済みだけ');
  assert.deepEqual(h.decisions.decided.map((x) => x.text), ['舞台は小学校'], '別の話だけの決定は入れない');
  assert.equal(h.foreshadows[0].title, '古い写真');
  let text = currentText(r, h);
  for (const want of ['## 頼みたいこと', '友情のテーマ', '第2話の筋', 'テスト花子', '1ページ5コマまで', '古い写真', '主人公は転校生', '舞台は小学校（理由：読者層）', '魔法の設定', `requestId: ${r.id}`, `workId: ${w.id}`, `episodeId: ${ep2.id}`, 'page: 2', 'kind: textname'])
    assert.ok(text.includes(want), want);
  assert.ok(!text.includes('まだ使わない内容') && !text.includes('ていねい語') && !text.includes('8ページ以内'));
  // 重なりを選ぶと入る・項目を外せる
  const key = h.conflicts[0].key;
  const r2 = await updateRequest(r.id, { ruleChoice: { [key]: conflictRule.id }, sections: { foreshadow: false, design: false } });
  text = currentText(r2, await gatherHandoff(r2));
  assert.ok(text.includes('作品：ていねい語') && !text.includes('共通：やさしい言葉'));
  assert.ok(!text.includes('古い写真') && !text.includes('友情のテーマ'), '外した項目は入らない');
  // 画像ネームは最初から絞る（正式版・キャラ・ルールだけ）
  const ri = await createRequest({ workId: w.id, episodeId: ep2.id, page: 1, purpose: 'imagename' });
  const ti = buildHandoff(await gatherHandoff(ri), ri.sections);
  assert.ok(ti.includes('1ページ目のネーム') && ti.includes('テスト花子') && !ti.includes('主人公は転校生'));
  // 手で直した全文を優先・送った記録と参照版
  const r3 = await updateRequest(r.id, { editedText: '手で直した全文' });
  assert.equal(currentText(r3, await gatherHandoff(r3)), '手で直した全文');
  const sent = await markSent(r.id, '手で直した全文', refVersionsOf(h));
  assert.equal(sent.status, 'sent');
  assert.deepEqual(sent.refVersions.map((x) => x.no), [1, 1]);
  assert.ok((await listRequests()).some((x) => x.id === r.id));
  // ストーリー依頼：前の話のストーリーと、いまの正式版が参照版
  const rs = await createRequest({ workId: w.id, episodeId: ep2.id, purpose: 'story' });
  const hs = await gatherHandoff(rs);
  assert.deepEqual(hs.officials.map((o) => o.content), ['第1話の筋', '第2話の筋']);
  assert.ok(hs.baseVersionId);
  assert.ok(buildHandoff(hs, {}).includes(`baseVersionId: ${hs.baseVersionId}`));
  await trashRequest(rs.id);
  await restoreTrash(rs.id);
  assert.ok(await getRequest(rs.id));
});

await t('制作依頼：返事を受信箱に入れると、依頼IDと参照版つきの「検討中の案」になる（知らないIDは記録しない）', async () => {
  const w = await createWork('返事テスト（架空）');
  const ep = await createEpisode(w.id, { pageCount: 1 });
  const p = await addProposal(ep.id, { kind: 'story', page: null, ai: 'Claude', content: '元の筋' });
  await setProposalStatus(p.id, 'adopted');
  const r = await createRequest({ workId: w.id, episodeId: ep.id, purpose: 'story', ai: 'Gemini' });
  const h = await gatherHandoff(r);
  const reply = h.replyTemplate.split('\n').slice(2).join('\n').replace('（あなたのAIの名前。例：ChatGPT）', 'Gemini').replace('（ここに本文）', '新しい筋の案');
  const [it] = await ingest(reply);
  assert.equal(it.problems.length, 0, '見出しだけで振り分け先が決まる');
  assert.equal(it.declared.requestId, r.id);
  await fileInboxItem(it.id);
  const got = (await listProposals(ep.id)).find((x) => x.content === '新しい筋の案')!;
  assert.equal(got.status, 'considering');
  assert.equal(got.ai, 'Gemini');
  assert.equal(got.requestId, r.id);
  assert.equal(got.baseVersionId, h.baseVersionId);
  assert.equal((await getOfficial(ep.id, 'story', null)).current?.content, '元の筋', '正式版は変わらない');
  const [bad] = await ingest(`---\nrequestId: req_nai\nbaseVersionId: ms_nai\nworkId: ${w.id}\nepisodeId: ${ep.id}\nkind: story\nsourceAI: Claude\n---\n知らないIDの返事`);
  await fileInboxItem(bad.id);
  const b = (await listProposals(ep.id)).find((x) => x.content === '知らないIDの返事')!;
  assert.equal(b.requestId, undefined);
  assert.equal(b.baseVersionId, undefined);
});

await t('制作依頼：送る前に秘密の情報らしきものを見つける', async () => {
  assert.deepEqual(findSecrets('第1話の筋。パスワードの話は出てこない'), []);
  assert.ok(findSecrets('パスワード: abc123').length);
  assert.ok(findSecrets('APP_PASSWORD を入れる').length);
  assert.ok(findSecrets('key sk-abcdefghijklmnopqrstu').length);
  assert.ok(findSecrets('eyJhbGciOiJIUzI1NiIsInR5cCI6.eyJzdWIiOiIxMjM0NTY3').length);
});

// ---------- 第4段階③ 依頼の履歴 ----------
await t('依頼の履歴：届いた案・確認待ち・採用／一部採用がつながり、送ったあとに正式版が変わったら分かる', async () => {
  const w = await createWork('履歴テスト（架空）');
  const ep = await createEpisode(w.id, { pageCount: 1 });
  const p0 = await addProposal(ep.id, { kind: 'textname', page: 1, ai: 'Claude', content: '元のネーム' });
  await setProposalStatus(p0.id, 'adopted');
  const r = await createRequest({ workId: w.id, episodeId: ep.id, page: 1, purpose: 'textname', ai: 'ChatGPT' });
  const h = await gatherHandoff(r);
  const sent = await markSent(r.id, currentText(r, h), refVersionsOf(h));
  assert.deepEqual((await refStatus(sent)).map((x) => [x.no, x.changed]), [[1, false]]);
  const tmpl = h.replyTemplate.split('\n').slice(2).join('\n');
  const reply = (body: string, ai: string) => tmpl.replace('（あなたのAIの名前。例：ChatGPT）', ai).replace('（ここに本文）', body);
  const [a] = await ingest(reply('返事A', 'ChatGPT'));
  const [b] = await ingest(reply('返事B', 'ChatGPT'));
  await ingest(reply('返事C（まだ確認待ち）', 'ChatGPT'));
  await fileInboxItem(a.id);
  await fileInboxItem(b.id);
  let o = (await requestOutcomes()).get(r.id)!;
  assert.equal(o.proposals.length, 2);
  assert.equal(o.pending.length, 1, '受信箱で確認待ちの返事も数える');
  const pa = o.proposals.find((x) => x.content === '返事A')!;
  const pb = o.proposals.find((x) => x.content === '返事B')!;
  await setProposalStatus(pa.id, 'adopted');
  const v2 = (await getOfficial(ep.id, 'textname', 1)).current!;
  await saveMerged(ep.id, 'textname', 1, '返事A\n返事Bの一部', { baseManuscriptId: v2.id, baseProposalId: null, mergedFrom: [{ proposalId: pb.id, ai: 'ChatGPT', lines: ['返事Bの一部'] }] });
  o = (await requestOutcomes()).get(r.id)!;
  assert.ok(o.partialIds.has(pb.id) && o.partialIds.has(pa.id), 'まとめ直しで使った案は一部採用');
  const rs = await refStatus(sent);
  assert.equal(rs[0].changed, true, '送ったあとに正式版が変わった');
  assert.equal(rs[0].currentNo, 3);
  assert.equal(pa.baseVersionId, h.baseVersionId, '返事の案に、見せた版が残る');
});

// ---------- 第4段階④ 整合性チェック ----------
await t('整合性チェック：問題のない作品は要確認なし。壊れたつながりを見つけ、自動では直さない', async () => {
  const snap = await parseCharacterBaseZip(fx('cb-ok.zip'));
  await saveSnapshot(snap).catch(() => {});
  const w = await createWork('点検テスト（架空）');
  const ep1 = await createEpisode(w.id, { pageCount: 2 });
  const ep2 = await createEpisode(w.id, { pageCount: 2 });
  const p = await addProposal(ep1.id, { kind: 'textname', page: 1, ai: 'Claude', content: 'ネーム' });
  await setProposalStatus(p.id, 'adopted');
  await addCharRef(w.id, null, snap, { characterId: 'c_test1' });
  await createForeshadow(w.id, { title: '鍵', plantedEpisodeId: ep1.id, resolveEpisodeId: ep2.id, characterIds: [] });
  assert.equal((await checkWork(w.id)).filter((i) => i.level === 'warn').length, 0, '問題のない作品は要確認なし');

  const d = await db();
  const before = await readAllStores();
  // わざと壊す（別の端末の古いデータなどで起こりうる形）
  const e1 = (await getEpisode(ep1.id))!;
  await d.put('episodes', { ...e1, official: { ...e1.official, 'story|story': 'ms_nai' } });
  await d.put('episodes', { ...(await getEpisode(ep2.id))!, number: e1.number });
  await addProposal(ep1.id, { kind: 'textname', page: 1, ai: 'Gemini', content: 'ネーム' });
  const p2 = await addProposal(ep1.id, { kind: 'textname', page: 2, ai: 'Gemini', content: '2ページ' });
  const p3 = await addProposal(ep1.id, { kind: 'textname', page: 2, ai: 'ChatGPT', content: '2ページ別案' });
  await d.put('candidates', { ...p2, status: 'adopted' });
  await d.put('candidates', { ...p3, status: 'adopted' });
  await createForeshadow(w.id, { title: '逆の伏線', plantedEpisodeId: ep2.id, resolveEpisodeId: ep1.id, characterIds: [] }).catch(() => {});
  await createTimelineEvent(w.id, { title: '消えた話の出来事', episodeIds: ['ep_nai'], characterIds: [] }).catch(async () => {
    const t0 = new Date().toISOString();
    await d.put('timeline', { id: 'tl_broken', workId: w.id, order: 99, when: '', title: '消えた話の出来事', detail: '', episodeIds: ['ep_nai'], characterIds: [], createdAt: t0, updatedAt: t0 });
  });
  const ref = (await listCharRefs(w.id))[0];
  await d.put('charRefs', { ...ref, id: 'ref_missing', characterId: 'c_nai', nameAtLink: 'いないキャラ' });
  await addMemory(w.id, { title: '承認待ち', text: 'x' });

  const issues = await checkWork(w.id);
  const has = (re: RegExp) => issues.some((i) => re.test(i.message));
  assert.ok(has(/話が2つあります|話数が重なって/), '話数の重なり');
  assert.ok(has(/正式版の印の先の版が見つかりません/), '正式版の印の切れ');
  assert.ok(has(/「採用」の案が2つ/), '採用の重なり');
  assert.ok(has(/同じ中身の案/), '同じ中身の案');
  assert.ok(has(/消えた話の出来事.*見つかりません/), '時系列の話の切れ');
  assert.ok(has(/いないキャラ.*写しにいません/), 'キャラの参照切れ');
  assert.ok(has(/承認待ちの制作記憶/), '承認待ちのお知らせ');
  assert.ok(issues.every((i) => i.href === null || i.href.startsWith('/')), '押すとその場所へ');
  // 自動では直さない（調べる前後でデータが変わらない）
  const a1 = JSON.stringify(await readAllStores());
  await checkWork(w.id);
  assert.equal(JSON.stringify(await readAllStores()), a1, '調べてもデータは変わらない');
  void before;
});

await t('整合性の確認をAIに頼む：作品全体の資料（全話のストーリー・全部の伏線・全キャラ）と、未決で返してもらう返し方', async () => {
  const w = await createWork('確認依頼テスト（架空）');
  const ep1 = await createEpisode(w.id, { pageCount: 1 });
  const ep2 = await createEpisode(w.id, { pageCount: 1 });
  for (const [e, c] of [[ep1, '一話の筋'], [ep2, '二話の筋']] as const) {
    const p = await addProposal(e.id, { kind: 'story', page: null, ai: 'Claude', content: c });
    await setProposalStatus(p.id, 'adopted');
  }
  await createForeshadow(w.id, { title: '回収済みの伏線', plantedEpisodeId: ep1.id, resolveEpisodeId: ep2.id, characterIds: [] });
  const fsList = await listForeshadows(w.id);
  await updateForeshadow(fsList[0].id, { status: 'resolved' });
  const r = await createRequest({ workId: w.id, purpose: 'check' });
  assert.match(r.instruction, /食い違い/);
  const text = buildHandoff(await gatherHandoff(r), r.sections);
  assert.ok(text.includes('一話の筋') && text.includes('二話の筋'), '全話のストーリー');
  assert.ok(text.includes('回収済みの伏線'), '回収済みの伏線も見せる');
  assert.ok(text.includes('kind: other') && text.includes('## 未決'), '答えは未決の箇条書きで、決定事項に登録できる形');
});

// ---------- 第4段階⑤ 総点検：別のAIで同じ話の制作を続きから再開できるか ----------
await t('総点検：AIを3つ乗り換えても、引き継ぎ資料だけで続きから作業でき、返事は正しい場所に戻る', async () => {
  const snap = await parseCharacterBaseZip(fx('cb-ok.zip'));
  await saveSnapshot(snap).catch(() => {});
  const w = await createWork('乗り換えテスト（架空）');
  const ep = await createEpisode(w.id, { pageCount: 3 });
  await addCharRef(w.id, null, snap, { characterId: 'c_test1', role: '主人公' });
  await addRule(w.id, { purpose: 'all', title: '乗り換えの語尾', text: '主人公の語尾は「〜だもん」' });
  const answer = (h: Awaited<ReturnType<typeof gatherHandoff>>, ai: string, body: string) =>
    h.replyTemplate.split('\n').slice(2).join('\n').replace('（あなたのAIの名前。例：ChatGPT）', ai).replace('（ここに本文）', body);

  // 1) ChatGPT にストーリーを頼む → 採用
  const r1 = await createRequest({ workId: w.id, episodeId: ep.id, purpose: 'story', ai: 'ChatGPT' });
  const h1 = await gatherHandoff(r1);
  const t1 = buildHandoff(h1, r1.sections);
  assert.ok(t1.includes('テスト花子') && t1.includes('〜だもん'), '最初の依頼にもキャラとルール');
  await markSent(r1.id, t1, refVersionsOf(h1));
  const [i1] = await ingest(answer(h1, 'ChatGPT', '花子が古い写真を見つける話。最後に写真の人物が祖母と分かる'));
  await fileInboxItem(i1.id);
  const story = (await listProposals(ep.id)).find((p) => p.requestId === r1.id)!;
  await setProposalStatus(story.id, 'adopted');
  // 話し合いで決まったこと・やめた案・要約（承認済み／承認待ち）
  await addDecision(w.id, { status: 'decided', text: '写真の人物は祖母', reason: '最終話につなげる', episodeId: ep.id });
  await addDecision(w.id, { status: 'rejected', text: '写真が動き出す', reason: 'ファンタジーにしない' });
  await addMemory(w.id, { title: 'ChatGPTとの要約', text: '1ページ目で写真を拾い、3ページ目で祖母と分かる', approved: true });
  await addMemory(w.id, { title: '未承認のメモ', text: 'まだ迷っている案：写真が燃える' });
  // 採用されなかった案（検討中）も混ぜておく
  await addProposal(ep.id, { kind: 'story', page: null, ai: 'Codex', content: '検討中の別案：宇宙人の話' });

  // 2) Claude に1ページ目のテキストネームを頼む（ChatGPT の会話は見ていない）
  const r2 = await createRequest({ workId: w.id, episodeId: ep.id, page: 1, purpose: 'textname', ai: 'Claude' });
  const h2 = await gatherHandoff(r2);
  const t2 = buildHandoff(h2, r2.sections);
  for (const want of ['花子が古い写真を見つける話', '写真の人物は祖母（理由：最終話につなげる）', '写真が動き出す', '1ページ目で写真を拾い', 'テスト花子', '〜だもん', 'page: 1', 'kind: textname'])
    assert.ok(t2.includes(want), `Claude への資料に「${want}」`);
  for (const ng of ['宇宙人の話', '写真が燃える']) assert.ok(!t2.includes(ng), `採用していない案・未承認の記憶「${ng}」は渡さない`);
  await markSent(r2.id, t2, refVersionsOf(h2));
  const [i2] = await ingest(answer(h2, 'Claude', '1コマ目：花子が押し入れで写真を拾う「なにこれだもん」'));
  assert.equal(i2.problems.length, 0);
  await fileInboxItem(i2.id);
  const tn1 = (await listProposals(ep.id)).find((p) => p.requestId === r2.id)!;
  assert.equal(tn1.page, 1);
  assert.equal(tn1.kind, 'textname');
  await setProposalStatus(tn1.id, 'adopted');

  // 3) Gemini に2ページ目を頼む：ストーリーと「前のページ（Claude のネーム）」が入る
  const r3 = await createRequest({ workId: w.id, episodeId: ep.id, page: 2, purpose: 'textname', ai: 'Gemini' });
  const h3 = await gatherHandoff(r3);
  const t3 = buildHandoff(h3, r3.sections);
  assert.ok(t3.includes('花子が古い写真を見つける話') && t3.includes('押し入れで写真を拾う'), 'Gemini は ChatGPT の筋と Claude の前ページを受け取る');
  await markSent(r3.id, t3, refVersionsOf(h3));
  const [i3] = await ingest(answer(h3, 'Gemini', '1コマ目：花子が写真を母に見せる'));
  await fileInboxItem(i3.id);
  const tn2 = (await listProposals(ep.id)).find((p) => p.requestId === r3.id)!;
  assert.equal(tn2.page, 2, '2ページ目に戻る（1ページ目と混ざらない）');
  assert.equal((await getOfficial(ep.id, 'textname', 1)).current?.content, tn1.content, '1ページ目の正式版は変わらない');
  // 履歴：3つの依頼それぞれに、届いた案がつながる
  const outs = await requestOutcomes();
  assert.deepEqual([r1, r2, r3].map((r) => outs.get(r.id)?.proposals.length), [1, 1, 1]);
  // 資料の大きさ（AIに貼れる長さか）
  assert.ok(t3.length < 20000, `資料の長さ ${t3.length}文字`);
});

await t('総点検：第4段階のデータ（ルール・記憶・依頼）がバックアップで往復し、依頼の返事のつながりも残る', async () => {
  const before = await readAllStores();
  const plan = await inspectBackup((await buildBackupZip()).blob);
  await applyRestore({ manifest: plan.manifest, stores: Object.fromEntries(Object.keys(plan.stores).map((k) => [k, []])) as any }, 'replace');
  assert.equal((await listRequests()).length, 0);
  await applyRestore(plan, 'replace');
  const after = await readAllStores();
  for (const k of ['rules', 'memories', 'requests', 'candidates'] as const) assert.equal((after as any)[k].length, (before as any)[k].length, k);
  const reqs = await listRequests();
  const sent = reqs.filter((r) => r.status === 'sent');
  assert.ok(sent.length > 0 && sent.every((r) => r.sentText && r.refVersions));
  const outs = await requestOutcomes();
  assert.ok(sent.some((r) => (outs.get(r.id)?.proposals.length ?? 0) > 0), '依頼と案のつながりが残る');
});

// ---------- 第5段階 直接連携（アプリ側） ----------
await t('直接連携：作品の写しには、正式版・承認済みの記憶・使っているルールだけが入る（検討中の案・未承認・使っていないルールは入らない）', async () => {
  const w = await createWork('写しテスト（架空）');
  const ep = await createEpisode(w.id, { pageCount: 2 });
  const p = await addProposal(ep.id, { kind: 'story', page: null, ai: 'Claude', content: '正式な筋' });
  await setProposalStatus(p.id, 'adopted');
  await addProposal(ep.id, { kind: 'story', page: null, ai: 'Gemini', content: '検討中の別案' });
  await addMemory(w.id, { title: '承認', text: '承認済みの記憶', approved: true });
  await addMemory(w.id, { title: '未承認', text: '未承認の記憶' });
  const off = await addRule(w.id, { purpose: 'all', title: '写しの休みルール', text: '使っていないルール' });
  await updateRule(off.id, { enabled: false });
  const b = await buildBundle(w.id);
  const all = JSON.stringify(b);
  assert.ok(all.includes('正式な筋') && all.includes('承認済みの記憶'));
  for (const ng of ['検討中の別案', '未承認の記憶', '使っていないルール']) assert.ok(!all.includes(ng), ng);
  const h = composeHandoff(b, { id: 'mcp_x', purpose: 'textname', episodeId: ep.id, page: 1, instruction: '', ruleChoice: {} }, 'mcp');
  assert.ok(h.replyTemplate.includes('submit_proposal') && h.replyTemplate.includes(`workId: ${w.id}`) && h.replyTemplate.includes('page: 1'));
  // アプリの資料と、写しから作った資料は同じ中身（返し方以外）
  const r = await createRequest({ workId: w.id, episodeId: ep.id, page: 1, purpose: 'textname' });
  const app = await gatherHandoff(r);
  const fromBundle = composeHandoff(b, r, 'template');
  assert.deepEqual({ ...fromBundle, replyTemplate: '' }, { ...app, replyTemplate: '' });
});

await t('直接連携：サーバーに届いた案は、見出しつきでアプリの受信箱に入り、確認してから「検討中の案」になる', async () => {
  const w = await createWork('直接届くテスト（架空）');
  const ep = await createEpisode(w.id, { pageCount: 2 });
  const p = await addProposal(ep.id, { kind: 'textname', page: 2, ai: 'Gemini', content: '元のネーム' });
  await setProposalStatus(p.id, 'adopted');
  const base = (await getOfficial(ep.id, 'textname', 2)).current!;
  const text = serverItemToText({ id: 'aiin_1', ai: 'Claude', work_id: w.id, kind: 'textname', episode_id: ep.id, page: 2, title: '', body: '1コマ目：直接届いた案\n---\n本文中の線', base_version_id: base.id, created_at: '2026-12-03T00:00:00Z' });
  const [it] = await ingest(text, { fileName: 'AIから直接（Claude）' });
  assert.equal(it.problems.length, 0);
  assert.equal(it.sourceAi, 'Claude');
  assert.ok(it.body.includes('本文中の線'), '本文中の --- で切れない');
  await fileInboxItem(it.id);
  const got = (await listProposals(ep.id)).find((x) => x.content.includes('直接届いた案'))!;
  assert.equal(got.status, 'considering');
  assert.equal(got.baseVersionId, base.id);
  assert.equal((await getOfficial(ep.id, 'textname', 2)).current?.id, base.id, '正式版は変わらない');
  // 改行や見出しを混ぜた悪い値でも、見出しを壊さない
  const evil = serverItemToText({ id: 'x', ai: 'Claude\nworkId: other', work_id: w.id, kind: 'other', episode_id: null, page: null, title: 'タイトル\nkind: story', body: 'x', base_version_id: null, created_at: '' });
  const [e2] = await ingest(evil);
  assert.equal(e2.kind, 'other');
  assert.equal(e2.workId, w.id);
});

await t('完成原稿：1ページ3枚まで・採用は1枚・文章の版は作らない・写しに入らない・チェックで誤報しない', async () => {
  const w = await createWork('完成原稿テスト');
  const ep = await createEpisode(w.id, { title: '一話', pageCount: 2 });
  const img = (n: number) => new Blob([new Uint8Array([255, 216, 255, n])], { type: 'image/jpeg' });
  // 絵が無い・画像でないものは登録できない
  await assert.rejects(() => addProposal(ep.id, { kind: 'finalart', page: 1, ai: 'ChatGPT', content: '' }), /絵を選んで/);
  await assert.rejects(() => addProposal(ep.id, { kind: 'finalart', page: 1, ai: 'ChatGPT', content: '', image: new Blob(['x'], { type: 'text/plain' }) }));
  await assert.rejects(() => addProposal(ep.id, { kind: 'finalart', page: null, ai: 'ChatGPT', content: '', image: img(0) }));
  // 3枚まで（メモつき）。4枚目は断る。別のページは別に数える
  const a = await addProposal(ep.id, { kind: 'finalart', page: 1, ai: 'ChatGPT', content: '', image: img(1), memo: '1回目' });
  const b = await addProposal(ep.id, { kind: 'finalart', page: 1, ai: 'ChatGPT', content: '', image: img(2), memo: '顔を直した版' });
  await addProposal(ep.id, { kind: 'finalart', page: 1, ai: 'Gemini', content: '', image: img(3) });
  await assert.rejects(() => addProposal(ep.id, { kind: 'finalart', page: 1, ai: 'ChatGPT', content: '', image: img(4) }), /3枚まで/);
  await addProposal(ep.id, { kind: 'finalart', page: 2, ai: 'ChatGPT', content: '', image: img(5) });
  // 続けて押しても超えない（同時に2回）
  const r = await Promise.allSettled([1, 2].map((n) => addProposal(ep.id, { kind: 'finalart', page: 2, ai: 'ChatGPT', content: '', image: img(10 + n) })));
  await assert.rejects(() => addProposal(ep.id, { kind: 'finalart', page: 2, ai: 'ChatGPT', content: '', image: img(20) }), /3枚まで/);
  assert.equal(r.filter((x) => x.status === 'fulfilled').length, 2);
  assert.equal((await listProposals(ep.id)).filter((p) => p.kind === 'finalart' && p.page === 2).length, 3);
  // 採用は1枚。別の絵を採用すると前の採用は検討中に戻り、履歴に残る
  await setProposalStatus(a.id, 'adopted');
  await setProposalStatus(b.id, 'adopted');
  const ps = await listProposals(ep.id);
  assert.equal(ps.find((p) => p.id === a.id)!.status, 'considering');
  assert.equal(ps.find((p) => p.id === b.id)!.status, 'adopted');
  assert.equal(ps.find((p) => p.id === b.id)!.memo, '顔を直した版');
  assert.equal((await listAdoptions(ep.id)).find((h) => h.proposalId === b.id)!.previousId, a.id);
  const s = summarize(ps, 'finalart', 1, await getEpisode(ep.id));
  assert.equal(s.adopted?.id, b.id);
  assert.equal(s.total, 3);
  // 文章の正式版（原稿の版）は作らない。起動時の自動作成でも作らない
  const d = await db();
  const mss = (await d.getAllFromIndex('manuscripts', 'episodeId', ep.id)) as any[];
  assert.equal(mss.filter((m) => m.kind === 'finalart').length, 0);
  await ensureOfficialFromAdopted();
  assert.equal(((await d.getAllFromIndex('manuscripts', 'episodeId', ep.id)) as any[]).filter((m) => m.kind === 'finalart').length, 0);
  assert.ok(!(await getEpisode(ep.id))!.official?.['finalart|1']);
  // Claude に見せる写しに絵は入らない
  const bundle = await buildBundle(w.id);
  assert.ok(!JSON.stringify(bundle).includes('finalart'));
  // 整合性チェックで「正式版の印がない」「同じ中身の案」と誤って出さない
  const issues = await checkWork(w.id);
  assert.equal(issues.filter((i) => i.message.includes('完成原稿')).length, 0, JSON.stringify(issues));
  // 削除して3枚未満になれば登録できる。一時保管から戻すときも3枚を超えない
  const c = ps.find((p) => p.kind === 'finalart' && p.page === 1 && p.ai === 'Gemini')!;
  await trashProposal(c.id);
  const d2 = await addProposal(ep.id, { kind: 'finalart', page: 1, ai: 'ChatGPT', content: '', image: img(6) });
  await assert.rejects(() => restoreTrash(c.id), /3枚あるので戻せません/);
  await trashProposal(d2.id);
  await restoreTrash(c.id);
  assert.equal((await listProposals(ep.id)).filter((p) => p.kind === 'finalart' && p.page === 1).length, 3);
  // 再接続しても絵が残る
  await resetConnection();
  const again = (await listProposals(ep.id)).find((x) => x.id === b.id)!;
  assert.equal(again.image?.size, 4);
});

await t('完成原稿：バックアップ→全部消す→復元で、絵・メモ・採用がそのまま戻る', async () => {
  const before = (await readAllStores()) as any;
  const arts = before.candidates.filter((p: any) => p.kind === 'finalart');
  assert.ok(arts.length >= 6);
  const plan = await inspectBackup((await buildBackupZip()).blob);
  await applyRestore({ manifest: plan.manifest, stores: Object.fromEntries(Object.keys(plan.stores).map((k) => [k, []])) as any }, 'replace');
  assert.equal(((await readAllStores()) as any).candidates.length, 0);
  await applyRestore(plan, 'replace');
  const after = ((await readAllStores()) as any).candidates.filter((p: any) => p.kind === 'finalart');
  assert.equal(after.length, arts.length);
  for (const a of arts) {
    const x = after.find((y: any) => y.id === a.id);
    assert.ok(x, a.id);
    assert.equal(x.status, a.status);
    assert.equal(x.memo, a.memo);
    assert.equal(x.image?.size, a.image?.size);
    assert.equal(x.image?.type, 'image/jpeg');
  }
});

await t('作画用に書き出す：作品の作画指示文が保存・復元され、文章がまとまる', async () => {
  const w = await createWork('作画指示文テスト');
  await updateWork(w.id, { drawingGuide: '白黒マンガで清書してください。' });
  assert.equal((await getWork(w.id))!.drawingGuide, '白黒マンガで清書してください。');
  const plan = await inspectBackup((await buildBackupZip()).blob);
  await applyRestore(plan, 'replace');
  assert.equal((await getWork(w.id))!.drawingGuide, '白黒マンガで清書してください。');
  const t3 = buildDrawingText(1, 2, '指示', 'セリフ', true);
  assert.ok(t3.startsWith('指示\n\n【テキストネーム】第1話 2ページ\nセリフ') && t3.includes('画像ネームの画像を添付'));
  assert.equal(buildDrawingText(1, 2, '', '', false), '');
  // ページの画像ネームの文章（共通作画指示文＋補助情報シート）を優先し、無いときだけ作品の予備
  assert.deepEqual(pickInstructions('共通＋補助 1p', '予備'), { text: '共通＋補助 1p', from: 'page', skippedNamePrompt: false });
  assert.deepEqual(pickInstructions('  ', '予備'), { text: '予備', from: 'work', skippedNamePrompt: false });
  assert.equal(pickInstructions('', '').from, 'standard', '何も無いときは標準の作画指示文');
  assert.ok(pickInstructions('', '').text.includes('完成原稿'));
  // ChatGPT に「画像ネームを作らせる」プロンプトは、作画の指示に使わない（使うと画像ネームがもう一度描かれる）
  const namePrompt = '— schemaVersion: 1 requestId: req_x workId: w kind: imagename sourceAI: ChatGPT —\n日本の漫画制作に使用する「画像ネーム」を1ページ生成してください。\n完成漫画ではなく、…視覚的な設計図です。\n吹き出しの中は空白にする。';
  const pk = pickInstructions(namePrompt, '');
  assert.equal(pk.from, 'standard');
  assert.ok(pk.skippedNamePrompt);
  assert.equal(pickInstructions(namePrompt, '作品の指示').from, 'work');
  // MANGA BLOCKINGの文章（補助情報シートつき）は、画像ネームという言葉があっても作画の指示として使う
  assert.equal(pickInstructions('コマ割りは「画像ネーム」を優先\n【補助情報シート】1ページ目', '').from, 'page');
  // 今回の書き出しから外したもの：AIが迷わないように一言添える
  const noImg = buildDrawingText(1, 1, '指示', 'セリフ', false, { image: true });
  assert.ok(noImg.includes('画像ネームの画像を添付していません') && !noImg.includes('画像ネームの画像を添付しています'));
  const noTn = buildDrawingText(1, 1, '指示', '', true, { textname: true });
  assert.ok(noTn.includes('テキストネームを付けていません') && !noTn.includes('【テキストネーム】'));
  // 返事の見出しは書き出しに入れない
  assert.ok(!buildDrawingText(1, 1, '指示', '— schemaVersion: 1 requestId: r workId: w kind: textname sourceAI: ChatGPT —\n本文', false).includes('schemaVersion'));
});

await t('画像ネームの設計メモ：MANGA BLOCKINGの読み込みと同じ確認を通るファイルになる', async () => {
  const raw = readFileSync(new URL('./fixtures/name-draft-test-ep1.json', import.meta.url), 'utf8');
  const r = draftToNameToolFile(raw, 'テスト 第1話');
  const back = migrateNameTool(JSON.parse(r.file));
  assert.equal(back.name, 'テスト 第1話');
  assert.equal(back.pageOrder.length, 2);
  const p1 = back.pages[back.pageOrder[0]];
  assert.equal(p1.panelIds.length, 5);
  assert.equal(Object.values(back.figures).filter((f) => f.pageId === p1.id).length, 7);
  assert.equal(Object.values(back.bubbles).filter((b) => b.pageId === p1.id).length, 4);
  assert.deepEqual(back.characters.map((c) => `${c.label}=${c.name}`), ['A=ハル', 'B=クラスメイト']);
  // 補助情報シート：読み順は右から左、話者・ナレーション・カメラが入る
  assert.ok(r.notes[0].includes('【コマの読み順】最上段の横長コマ → 上から2段目右コマ → 上から2段目左コマ'), r.notes[0]);
  assert.ok(r.notes[0].includes('話者：なし（ナレーション）'));
  assert.ok(r.notes[0].includes('話者ID：B'));
  assert.ok(r.notes[0].includes('背後から'));
  // 全員がどこかのコマに入っている・コマのメモが入る
  for (const f of Object.values(back.figures)) assert.ok(f.panelId, '人物がコマに入っていない');
  for (const b of Object.values(back.bubbles)) assert.ok(b.panelId, '吹き出しがコマに入っていない');
  assert.ok(Object.values(back.panels).some((p) => p.textName === 'スケッチブックのアップ'));
  // 左向き指定は左を向く
  assert.ok(r.notes[0].includes('A（ハル）、顔の向き：横向き（画面の左を向く）'));
  // しっぽは話す人の方を向いたまま短く止まる（吹き出しの大きさ程度まで）
  for (const b of Object.values(back.bubbles)) {
    if (b.narration || b.tailType !== 'normal') continue;
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    assert.ok(Math.hypot(b.tail.x - cx, b.tail.y - cy) < Math.max(b.w, b.h) * 1.1, 'しっぽが長すぎる');
  }
  const st = shortTail({ x: 0, y: 0, w: 100, h: 140 }, { x: 600, y: 70 });
  assert.ok(Math.abs(st.y - 70) < 0.01 && st.x > 100 && st.x < 100 + 140 * 0.56, '向きは保ったまま短くなる');
  assert.deepEqual(shortTail({ x: 0, y: 0, w: 100, h: 140 }, { x: 120, y: 70 }), { x: 120, y: 70 }, 'もともと短いときはそのまま');
  // ```json で囲まれていても読める
  assert.equal(draftToNameToolFile('```json\n' + raw + '\n```', 'x').doc.pageOrder.length, 2);
});

await t('画像ネームの設計メモ：知らないポーズ・話者などは、日本語でまとめて知らせる', async () => {
  const bad = { format: 'mmb-name-draft', version: 1, characters: [{ id: 'A', name: 'ハル' }], pages: [{ page: 1, rows: [{ panels: [{ camera: 'drone', figures: [{ who: 'Z', x: 0.5, y: 0.5, pose: 'moonwalk' }], bubbles: [{ who: 'B', x: 0.5, y: 0.5 }], parts: [{ kind: 'tail', x: 0.5, y: 0.5 }] }] }] }] };
  try {
    draftToNameToolFile(bad, 'x');
    assert.fail('通ってはいけない');
  } catch (e) {
    assert.ok(e instanceof DraftError);
    const m = (e as DraftError).problems.join('\n');
    for (const w of ['ポーズ「moonwalk」', '「Z」', '話者「B」', 'パーツ「tail」', 'camera「drone」']) assert.ok(m.includes(w), w);
  }
  assert.throws(() => draftToNameToolFile('これはJSONではない', 'x'), /JSON の形/);
  assert.ok(draftGuide().includes('desk-work（机で作業する）'));
});

await t('受信箱：画像ネームの下書きは話ごとに振り分け、設計メモの形も確かめる（案にはしない）', async () => {
  const w = await createWork('下書き受信テスト');
  const ep = await createEpisode(w.id, { title: '', pageCount: 2 });
  const good = readFileSync(new URL('./fixtures/name-draft-test-ep1.json', import.meta.url), 'utf8');
  const [it] = await ingest(serverItemToText({ id: 'x1', token_id: 't', ai: 'Claude', work_id: w.id, kind: 'namedraft', episode_id: ep.id, page: null, title: '下書き', body: good, base_version_id: null, created_at: '2026-12-05T00:00:00Z' } as any));
  assert.equal(it.kind, 'namedraft');
  assert.equal(it.episodeId, ep.id);
  assert.equal(it.page, null);
  assert.deepEqual(it.problems, []);
  assert.ok(it.body.includes('"mmb-name-draft"'));
  await assert.rejects(() => fileInboxItem(it.id), /MANGA BLOCKINGへ送る/);
  const [bad] = await ingest(`---\nworkId: ${w.id}\nepisodeId: ${ep.id}\nkind: namedraft\nsourceAI: Claude\n---\n{"format":"mmb-name-draft","version":1,"characters":[],"pages":[{"page":1,"rows":[{"panels":[{"figures":[{"who":null,"x":0.5,"y":0.5,"pose":"moonwalk"}]}]}]}]}`);
  assert.equal(bad.kind, 'namedraft');
  assert.ok(bad.problems.some((p) => p.includes('設計メモ：') && p.includes('moonwalk')), JSON.stringify(bad.problems));
});

await t('MANGA BLOCKINGから取り込む：各ページの画像ネームに検討中の案として入る。ないページ・二重取り込みは入れない', async () => {
  const w = await createWork('取り込みテスト');
  const ep = await createEpisode(w.id, { title: '', pageCount: 8 });
  const f = parseReturnFile(readFileSync(new URL('./fixtures/name-return.json', import.meta.url), 'utf8'));
  assert.equal(f.projectName, 'テスト 第1話');
  assert.deepEqual((await planNameImport(ep.id, f)).map((r) => r.action), ['add', 'add', 'skip-out']);
  assert.deepEqual(await importNameReturn(ep.id, f), { added: 2, skipped: 1 });
  const ps = (await listProposals(ep.id)).filter((p) => p.kind === 'imagename');
  assert.equal(ps.length, 2);
  const p1 = ps.find((p) => p.page === 1)!;
  assert.equal(p1.status, 'considering');
  assert.equal(p1.ai, NAMETOOL_AI);
  assert.ok(p1.content.includes('1ページ目（画像ネーム：page-001-full.png）'));
  assert.equal(p1.image?.type, 'image/png');
  assert.ok(p1.memo.includes('テスト 第1話'));
  // もう一度同じファイル → 入れない
  assert.deepEqual(await importNameReturn(ep.id, f), { added: 0, skipped: 3 });
  // 改名前の名前（漫画制作支援ツール）で入っている案も、同じものなら入れない
  const ep2 = await createEpisode(w.id, { title: '', pageCount: 8 });
  const old = f.pages[0];
  await addProposal(ep2.id, { kind: 'imagename', page: old.page, ai: NAMETOOL_AI_OLD, content: old.text, image: old.image });
  assert.deepEqual((await planNameImport(ep2.id, f)).map((r) => r.action), ['skip-same', 'add', 'skip-out']);
  // 違うファイルは分かりやすく断る
  assert.throws(() => parseReturnFile('{"app":"manga-name-tool","project":{}}'), /バックアップ/);
  assert.throws(() => parseReturnFile('{"format":"mmb-name-draft"}'), /送るファイル/);
  assert.throws(() => parseReturnFile('{"format":"mmb-name-return","version":1,"pages":[{"page":1,"image":"data:text/plain;base64,AA","text":""}]}'), /画像が読めません/);
  // 採用すると、作画用に書き出すの③（AIへの指示文）がそのページの文章になる
  await setProposalStatus(p1.id, 'adopted');
  assert.equal(pickInstructions((await listProposals(ep.id)).find((p) => p.id === p1.id)!.content, '予備').from, 'page');
});

await t('画像の保存：Blob ではなく元のデータで保存する。前の形式（Blob）は起動時に移し替え、読めないものは「読めなくなっていた」印', async () => {
  const w = await createWork('画像保存テスト');
  const ep = await createEpisode(w.id, { title: '', pageCount: 2 });
  const p = await addProposal(ep.id, { kind: 'imagename', page: 1, ai: 'ChatGPT', content: 'x', image: new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }) });
  const d = await db();
  const raw = (await d.get('candidates', p.id)) as any;
  assert.ok(raw.image.bytes instanceof ArrayBuffer && !(raw.image instanceof Blob));
  assert.deepEqual({ type: raw.image.type, size: raw.image.size }, { type: 'image/png', size: 4 });
  assert.equal(imageBlob(raw.image).size, 4);
  // 前の形式：Blob のまま入っている案と、読めない Blob の案
  const old = { ...raw, id: 'prop_old', image: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }) };
  const broken = { ...raw, id: 'prop_broken', image: Object.assign(new Blob([]), { arrayBuffer: () => Promise.reject(new Error('WebKitBlobResource error 1')) }) };
  await d.put('candidates', old);
  await d.put('candidates', broken);
  const r = await migrateStoredImages();
  assert.ok(r.moved >= 1 && r.lost >= 1, JSON.stringify(r));
  const o2 = (await d.get('candidates', 'prop_old')) as any;
  assert.ok(o2.image.bytes instanceof ArrayBuffer && o2.image.size === 3);
  const b2 = (await d.get('candidates', 'prop_broken')) as any;
  assert.equal(b2.image, undefined);
  assert.equal(b2.imageLost, true);
  assert.equal(b2.content, 'x', '文章は残る');
  assert.deepEqual(await migrateStoredImages(), { moved: 0, lost: 0 }, '2回目は何もしない');
  // バックアップ→全部消す→復元で、元のデータのまま戻る
  const plan = await inspectBackup((await buildBackupZip()).blob);
  await applyRestore(plan, 'replace');
  const back = (await d.get('candidates', p.id)) as any;
  assert.ok(back.image.bytes instanceof ArrayBuffer && back.image.size === 4 && back.image.type === 'image/png');
  // 入れ替え前の控えも Blob ではなく元のデータで残る
  const rec = (await d.get('meta', 'recoveryZip')) as any;
  assert.ok(rec.value instanceof ArrayBuffer);
  await d.delete('candidates', 'prop_old');
  await d.delete('candidates', 'prop_broken');
});

await t('完成原稿：画像を縮める大きさの計算（長い辺を2400pxに、小さい絵は大きくしない）', async () => {
  assert.deepEqual(fitSize(1024, 1536), { width: 1024, height: 1536 });
  assert.deepEqual(fitSize(2400, 3600), { width: 1600, height: 2400 });
  assert.deepEqual(fitSize(4000, 2000), { width: 2400, height: 1200 });
});

await t('安全：アプリは CHARACTER BASE 本体・Supabase に接続しない（コードに接続先が無い）', async () => {
  const files: string[] = [];
  const walk = (d: string) => {
    for (const f of readdirSync(d, { withFileTypes: true })) {
      if (f.isDirectory()) walk(`${d}/${f.name}`);
      else files.push(`${d}/${f.name}`);
    }
  };
  walk('src');
  for (const f of files) {
    const src = readFileSync(f, 'utf8');
    assert.ok(!/character-base\.[\w-]+\.workers\.dev|supabase|cb_sync/i.test(src.replace(/^\s*\/\/.*$/gm, '')), f);
  }
});

await t('受信箱：依頼文そのもの（AIの返事ではない）を貼ったら入れずに知らせる／依頼IDつきの返事は依頼どおりに振り分ける／見出しは本文と正式版に混ぜない', async () => {
  const w = await createWork('依頼文テスト（架空）');
  const ep = await createEpisode(w.id, { pageCount: 2 });
  // テキストネームの正式版に、返事の見出しがまぎれている（前の版で起きた形）
  const tn = await addProposal(ep.id, { kind: 'textname', page: 1, ai: 'ChatGPT', content: `---\nschemaVersion: 1\nworkId: ${w.id}\nepisodeId: ${ep.id}\npage: 1\nkind: textname\nsourceAI: ChatGPT\n---\n1コマ目：夜の部屋` });
  assert.equal(tn.content, '1コマ目：夜の部屋', '案を足すときに見出しを外す');
  await setProposalStatus(tn.id, 'adopted');
  const r = await createRequest({ workId: w.id, episodeId: ep.id, page: 1, purpose: 'imagename', ai: 'ChatGPT' });
  const h = await gatherHandoff(r);
  const text = buildHandoff(h, {});
  await assert.rejects(() => ingest(text), /依頼文/, '依頼文そのものは受信箱に入れない');
  // 古い形の1行の見出しも、依頼文に入れるときに外す
  assert.equal(stripReplyHeaders('— schemaVersion: 1 requestId: req_x workId: w kind: textname sourceAI: ChatGPT —\n本文'), '本文');
  assert.equal(stripReplyHeaders('---\n区切りの線は残す\n---'), '---\n区切りの線は残す\n---', '見出しでない --- は残す');
  // AIが種類を書き換えても（下書き）、依頼IDがあれば依頼どおり（画像ネーム・1ページ）に振り分ける
  const [it] = await ingest(`---\nrequestId: ${r.id}\nworkId: ${w.id}\nkind: 下書き\nsourceAI: ChatGPT\n---\nモノクロのマンガのコマ…`);
  assert.equal(it.kind, 'imagename');
  assert.equal(it.page, 1);
  assert.equal(it.episodeId, ep.id);
  assert.equal(it.problems.length, 0);
});

await t('作画用の参考画像：ページごとに10枚まで、メモつき、削除でき、バックアップにも入る。書き出しの文章に枚数とメモが入る', async () => {
  const w = await createWork('参考画像テスト（架空）');
  const ep = await createEpisode(w.id, { pageCount: 2 });
  const png = () => new Blob([new Uint8Array([137, 80, 78, 71, 1, 2, 3])], { type: 'image/png' });
  const a = await addPageRef(ep.id, 2, png(), ' 3段目の図はこのとおりに ');
  assert.equal(a.memo, '3段目の図はこのとおりに');
  for (let i = 0; i < 9; i++) await addPageRef(ep.id, 2, png());
  await assert.rejects(() => addPageRef(ep.id, 2, png()), /10枚まで/);
  assert.equal((await listPageRefs(ep.id, 1)).length, 0, 'ページごとに分かれる');
  assert.equal((await listPageRefs(ep.id, 2)).length, 10);
  await updatePageRefMemo(a.id, '図解どおり');
  await deletePageRef((await listPageRefs(ep.id, 2))[9].id);
  const left = await listPageRefs(ep.id, 2);
  assert.equal(left.length, 9);
  assert.equal(left[0].memo, '図解どおり');
  assert.ok(left[0].image.bytes instanceof ArrayBuffer, '画像は元のデータで保存（iPhone 対策）');
  const all = await readAllStores();
  assert.equal(all.pageRefs.filter((r: any) => r.episodeId === ep.id).length, 9, 'バックアップに入る');
  const text = buildDrawingText(1, 2, '指示', 'セリフ', true, {}, left.slice(0, 2));
  assert.ok(text.includes('参考画像を2枚添付') && text.includes('・参考1：図解どおり'));
  assert.ok(!buildDrawingText(1, 2, '指示', 'セリフ', true).includes('参考画像'), '参考画像が無ければ何も足さない');
});

await t('採用待ちの内訳：完成原稿の採用は数に入れない（合計がずれない）', async () => {
  const w = await createWork('内訳テスト');
  const ep = await createEpisode(w.id, { pageCount: 2 });
  const img = new Blob([new Uint8Array([255, 216, 255, 1])], { type: 'image/jpeg' });
  const fa = await addProposal(ep.id, { kind: 'finalart', page: 1, ai: 'ChatGPT', content: '', image: img });
  await setProposalStatus(fa.id, 'adopted');
  const tn = await addProposal(ep.id, { kind: 'textname', page: 1, ai: 'Claude', content: '1コマ目' });
  await setProposalStatus(tn.id, 'adopted');
  const sm = (await loadDashboard()).summaries.find((x) => x.work.id === w.id)!;
  assert.deepEqual(sm.waiting, { story: 1, textname: 1, imagename: 2 });
  assert.equal(sm.undecidedSlots, 4, '1+2*2=5枠のうち、テキストネーム1枠だけ採用');
});

await t('保存場所との接続が切れても、つなぎ直して読み書きできる（iPhone の共有シートのあと）', async () => {
  const { isConnectionLost, withReconnect } = await import('../src/db/db');
  assert.ok(isConnectionLost(new Error('UnknownError: Connection to Indexed Database server lost. Refresh the page to try again')));
  assert.ok(isConnectionLost({ name: 'InvalidStateError', message: 'The database connection is closing.' }));
  assert.ok(!isConnectionLost(new Error('どのページの依頼か選んでください。')));
  // 接続を閉じてしまっても、次の読み書きは新しい接続で動く
  (await db()).close();
  const { markBackupSaved, lastBackupAt } = await import('../src/db/backup');
  await markBackupSaved('2026-12-09T00:00:00.000Z');
  assert.equal(await lastBackupAt(), '2026-12-09T00:00:00.000Z');
  // 1回目だけ「切れた」エラーになる処理は、つなぎ直してやり直す
  let n = 0;
  const r = await withReconnect(async () => {
    if (n++ === 0) throw new Error('Connection to Indexed Database server lost');
    return 'ok';
  });
  assert.equal(r, 'ok');
  // 関係ないエラーはやり直さない
  let m = 0;
  await assert.rejects(() => withReconnect(async () => (m++, Promise.reject(new Error('別のエラー'))))) ;
  assert.equal(m, 1);
});

await t('CHARACTER BASE：コピーした文を貼り付けて取り込める（ZIPと同じ写しになる）', async () => {
  const payload = {
    app: 'CHARACTER BASE', kind: 'handoff', handoffVersion: 1, formatVersion: 2, appVersion: '1.4.0', exportedAt: Date.UTC(2026, 11, 10),
    stores: {
      characters: [{ id: 'c1', name: '架空のハナ' }],
      works: [{ id: 'w1', title: '架空の作品' }],
      work_characters: [{ id: 'r1', workId: 'w1', characterId: 'c1', role: '主人公' }],
      character_settings: [{ id: 's1', characterId: 'c1', variantId: null, worldId: null, fieldKey: 'hairColor', value: 'ピンク', status: 'confirmed', locked: false }],
      app_settings: [{ key: 'customFields', value: [{ key: 'custom:x', label: '独自の項目' }] }],
    },
  };
  const text = `【CHARACTER BASE からの受け渡し】\n${CB_HANDOFF_BEGIN}\n${JSON.stringify(payload)}\n${CB_HANDOFF_END}\n`;
  const s = parseCharacterBaseText('前の文\n' + text);
  assert.equal(s.kind, 'full');
  assert.equal(s.fileName, '貼り付け');
  assert.equal(s.appVersion, '1.4.0');
  assert.deepEqual([s.counts.characters, s.counts.works, s.settings[0].value, s.workCharacters[0].role], [1, 1, 'ピンク', '主人公']);
  assert.equal(s.customFieldLabels!['custom:x'], '独自の項目');
  assert.throws(() => parseCharacterBaseText('ただの文'), /キャラをコピー/);
  assert.throws(() => parseCharacterBaseText(`${CB_HANDOFF_BEGIN}\n{"app":\n${CB_HANDOFF_END}`), /欠けて/);
  assert.throws(() => parseCharacterBaseText(text.replace('"formatVersion":2', '"formatVersion":99')), /新しいデータ形式/);
});

await t('画像ネームの設計メモ：吹き出しの line（セリフ）が MANGA BLOCKING の吹き出しに入る', async () => {
  const draft = JSON.parse(readFileSync(new URL('./fixtures/name-draft-test-ep1.json', import.meta.url), 'utf8'));
  const b0 = draft.pages[0].rows.flatMap((r: { panels: { bubbles?: unknown[] }[] }) => r.panels).find((p: { bubbles?: unknown[] }) => p.bubbles?.length).bubbles[0];
  b0.line = ' おはよう\r\nいい天気！ ';
  const r = draftToNameToolFile(JSON.stringify(draft), 'x');
  const back = migrateNameTool(JSON.parse(r.file));
  const lines = Object.values(back.bubbles).map((b) => b.dialogue).filter(Boolean);
  assert.deepEqual(lines, ['おはよう\nいい天気！']);
  assert.ok(draftGuide().includes('"line":"セリフ"'));
  b0.line = 3;
  assert.throws(() => draftToNameToolFile(JSON.stringify(draft), 'x'), /line/);
});

await t('マンガづくりの流れ：MANGA BLOCKING と同じ5段で、このアプリは②と⑤', async () => {
  const { FLOW_STEPS } = await import('../src/components/FlowBar');
  assert.deepEqual(FLOW_STEPS.map((x) => x.name), ['キャラ', '話・文字', '画像ネーム', '作画', '検収・採用']);
  assert.deepEqual(FLOW_STEPS.filter((x) => x.home === 'M.M.BASE').map((x) => x.no), [2, 5]);
  assert.equal(FLOW_STEPS[3].home, null);
});

await t('サンプル作品：2つ入れると、ストーリーとテキストネームが正式版になり、まとめて消すと自分の作品は残る', async () => {
  const { addSampleWorks, removeSampleWorks, hasSampleWorks, SAMPLE_WORKS } = await import('../src/lib/sampleWorks');
  const { listWorks } = await import('../src/db/repo');
  const { listEpisodes, listProposals } = await import('../src/db/manga');
  const { getOfficial } = await import('../src/db/official');
  const mine = await (await import('../src/db/repo')).createWork('自分の作品（テスト）');
  assert.equal(await addSampleWorks(), 2);
  assert.equal(await addSampleWorks(), 0, '二重には入れない');
  const samples = (await listWorks()).filter((w) => w.isSample);
  assert.deepEqual(samples.map((w) => w.title).sort(), SAMPLE_WORKS.map((s) => s.title).sort());
  const a = samples.find((w) => w.title.startsWith('空とぶ'))!;
  const [ep] = await listEpisodes(a.id);
  assert.equal(ep.pageCount, 4);
  assert.ok((await getOfficial(ep.id, 'story', null)).current?.content.includes('ソラ'));
  assert.ok((await getOfficial(ep.id, 'textname', 4)).current?.content.includes('道を知ってるやつが速い'));
  assert.equal((await listProposals(ep.id)).filter((p) => p.status === 'adopted').length, 5);
  assert.equal(await removeSampleWorks(), 2);
  assert.equal(await hasSampleWorks(), false);
  assert.equal((await listProposals(ep.id)).length, 0, '案も消える');
  assert.ok((await listWorks()).some((w) => w.id === mine.id), '自分の作品は残る');
});

console.log(`\n${passed} 件成功${process.exitCode ? '（失敗あり）' : ''}`);

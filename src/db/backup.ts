// ZIPバックアップ・復元
// ・作品データ（全ストア）を data.json に、画像は files/ にそのまま入れる
// ・復元は「全部入れ替え」か「足りない分だけ追加」。どちらも1回の処理（トランザクション）で書き込み、失敗したら何も変わらない
// ・入れ替えの前には、その時点のデータを自動で控え（meta: recoveryZip）に残し、元に戻せるようにする
import { db, now, withReconnect } from './db';
import { DATA_FORMAT_VERSION, STORES, type StoreName } from './types';
import { makeZip, type ZipInput } from '../lib/zipwrite';
import { listEntries, readBlob, readText, ZipError } from '../lib/zipread';
import { isStoredImage, toStoredImage } from '../lib/storedImage';
import { ensureOfficialFromAdopted } from './official';

declare const __APP_VERSION__: string;
const APP = 'MANGA MASTER BASE';
/** バックアップに入れない（端末ごとの情報・控えそのもの） */
const SKIP_META_KEYS = new Set(['recoveryZip', 'lastBackupAt']);

export interface BackupManifest {
  app: string;
  formatVersion: number;
  appVersion: string;
  exportedAt: string;
  counts: Record<string, number>;
  files: number;
}

export class BackupError extends Error {}

const appVersion = () => (typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'test');

// ---------- 画像（Blob）を JSON に入れられる形に置き換える ----------
async function pack(value: unknown, files: ZipInput[]): Promise<unknown> {
  // 案の画像（元のデータ＋種類）は、画像ファイルとして入れる（v11〜）
  if (isStoredImage(value)) {
    const name = `files/${String(files.length + 1).padStart(5, '0')}`;
    files.push({ name, data: new Uint8Array(value.bytes) });
    return { $image: name, type: value.type };
  }
  if (value instanceof ArrayBuffer) {
    const name = `files/${String(files.length + 1).padStart(5, '0')}`;
    files.push({ name, data: new Uint8Array(value) });
    return { $bytes: name };
  }
  if (value instanceof Blob) {
    const name = `files/${String(files.length + 1).padStart(5, '0')}`;
    files.push({ name, data: new Uint8Array(await value.arrayBuffer()) });
    return { $blob: name, type: value.type };
  }
  // 画像に通し番号を付けるので、必ず1つずつ順番に処理する（同時に処理すると番号が重なる）
  if (Array.isArray(value)) {
    const out: unknown[] = [];
    for (const v of value) out.push(await pack(v, files));
    return out;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = await pack(v, files);
    return out;
  }
  return value;
}

async function unpack(value: unknown, get: (name: string, type: string) => Promise<Blob>): Promise<unknown> {
  if (Array.isArray(value)) {
    const out: unknown[] = [];
    for (const v of value) out.push(await unpack(v, get));
    return out;
  }
  if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    if (typeof o.$blob === 'string' && Object.keys(o).length <= 2) return get(o.$blob, typeof o.type === 'string' ? o.type : '');
    if (typeof o.$image === 'string' && Object.keys(o).length <= 2) return toStoredImage(await get(o.$image, typeof o.type === 'string' ? o.type : ''));
    if (typeof o.$bytes === 'string' && Object.keys(o).length === 1) return (await get(o.$bytes, '')).arrayBuffer();
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(o)) out[k] = await unpack(v, get);
    return out;
  }
  return value;
}

// ---------- バックアップを作る ----------
export async function readAllStores(): Promise<Record<StoreName, unknown[]>> {
  const d = await db();
  const out = {} as Record<StoreName, unknown[]>;
  for (const s of STORES) {
    const rows = await d.getAll(s);
    out[s] = s === 'meta' ? rows.filter((r: { key: string }) => !SKIP_META_KEYS.has(r.key)) : rows;
  }
  return out;
}

export async function buildBackupZip(stores?: Record<StoreName, unknown[]>): Promise<{ blob: Blob; manifest: BackupManifest }> {
  const data = stores ?? (await readAllStores());
  const files: ZipInput[] = [];
  const packed = (await pack(data, files)) as Record<string, unknown[]>;
  const counts: Record<string, number> = {};
  for (const s of STORES) counts[s] = data[s]?.length ?? 0;
  const manifest: BackupManifest = { app: APP, formatVersion: DATA_FORMAT_VERSION, appVersion: appVersion(), exportedAt: now(), counts, files: files.length };
  if (new Set(files.map((f) => f.name)).size !== files.length) throw new BackupError('画像の名前が重なりました（不具合）。バックアップを中止しました。');
  const enc = new TextEncoder();
  const blob = makeZip([
    { name: 'manifest.json', data: enc.encode(JSON.stringify(manifest, null, 2)) },
    { name: 'data.json', data: enc.encode(JSON.stringify({ formatVersion: DATA_FORMAT_VERSION, stores: packed })) },
    { name: 'はじめにお読みください.txt', data: enc.encode('MANGA MASTER BASE のバックアップです。アプリの「設定 → バックアップ（ZIP）→ ZIPから復元」で戻せます。中身を書き換えないでください。\n') },
    ...files,
  ]);
  return { blob, manifest };
}

/** バックアップを作る（保存できたら markBackupSaved で日時を記録する） */
export async function createBackup(): Promise<{ blob: Blob; filename: string; manifest: BackupManifest }> {
  const r = await buildBackupZip();
  const t = new Date(r.manifest.exportedAt);
  const p = (n: number) => String(n).padStart(2, '0');
  const filename = `manga-master-base_${t.getFullYear()}${p(t.getMonth() + 1)}${p(t.getDate())}-${p(t.getHours())}${p(t.getMinutes())}.zip`;
  return { ...r, filename };
}

export async function markBackupSaved(at: string): Promise<void> {
  // 共有シートから戻った直後は接続が切れていることがあるので、切れていたらつなぎ直して記録する
  await withReconnect(async () => {
    await (await db()).put('meta', { key: 'lastBackupAt', value: at });
  });
}

export async function lastBackupAt(): Promise<string | null> {
  return ((await (await db()).get('meta', 'lastBackupAt')) as { value: string } | undefined)?.value ?? null;
}

// ---------- 復元 ----------
export interface RestorePlan {
  manifest: BackupManifest;
  stores: Record<StoreName, Record<string, unknown>[]>;
}

/** ZIPを調べる（まだ書き込まない） */
export async function inspectBackup(file: Blob): Promise<RestorePlan> {
  let entries;
  try {
    entries = await listEntries(file);
  } catch (e) {
    throw new BackupError(e instanceof ZipError ? e.message : 'ZIPファイルを読めませんでした。');
  }
  const mf = entries.find((e) => e.name === 'manifest.json');
  const df = entries.find((e) => e.name === 'data.json');
  if (!mf || !df) throw new BackupError('MANGA MASTER BASE のバックアップではありません。');
  let manifest: BackupManifest;
  let data: { formatVersion?: number; stores?: Record<string, unknown> };
  try {
    manifest = JSON.parse(await readText(file, mf, 1024 * 1024));
    data = JSON.parse(await readText(file, df, 200 * 1024 * 1024));
  } catch (e) {
    throw new BackupError(e instanceof ZipError ? e.message : 'バックアップの中身を読めませんでした（壊れている可能性があります）。');
  }
  if (manifest.app !== APP) throw new BackupError(manifest.app === 'CHARACTER BASE' ? 'CHARACTER BASE のバックアップです。CHARACTER BASE の読み込みは「CHARACTER BASE 連携」から行ってください。' : '別のアプリのファイルです。');
  if (typeof manifest.formatVersion !== 'number' || manifest.formatVersion < 1) throw new BackupError('データ形式が分かりません。');
  if (manifest.formatVersion > DATA_FORMAT_VERSION) throw new BackupError(`新しい版のアプリで作ったバックアップです（形式 v${manifest.formatVersion}）。アプリを最新にしてから復元してください。`);
  if (data.formatVersion !== manifest.formatVersion) throw new BackupError('バックアップの中身と目録の形式が食い違っています。');
  const byName = new Map(entries.map((e) => [e.name, e]));
  const get = async (name: string, type: string) => {
    const e = byName.get(name);
    if (!e) throw new BackupError(`画像ファイル ${name} が見つかりません（バックアップが壊れています）。`);
    return readBlob(file, e, type);
  };
  const stores = {} as Record<StoreName, Record<string, unknown>[]>;
  const raw = data.stores ?? {};
  for (const s of STORES) {
    const rows = (raw as Record<string, unknown>)[s];
    if (rows !== undefined && !Array.isArray(rows)) throw new BackupError('バックアップの中身が壊れています。');
    const list = ((rows ?? []) as unknown[]).filter((r) => r && typeof r === 'object') as Record<string, unknown>[];
    const key = s === 'meta' ? 'key' : 'id';
    if (list.some((r) => typeof r[key] !== 'string')) throw new BackupError('バックアップの中身が壊れています（IDのない記録があります）。');
    stores[s] = (await unpack(list, get)) as Record<string, unknown>[];
  }
  stores.meta = stores.meta.filter((r) => !SKIP_META_KEYS.has(r.key as string) && r.key !== 'formatVersion');
  // 古い形式（v10まで）のバックアップの画像（Blob）は、元のデータに直してから入れる
  for (const row of stores.candidates as { image?: unknown }[]) if (row.image instanceof Blob) row.image = await toStoredImage(row.image);
  for (const row of stores.trash as { record?: { image?: unknown } }[]) if (row.record?.image instanceof Blob) row.record.image = await toStoredImage(row.record.image);
  return { manifest, stores };
}

export type RestoreMode = 'replace' | 'merge';

/**
 * 復元する。replace＝全部入れ替え（直前の状態を控えに残す）、merge＝足りない分だけ追加（同じIDは更新日時が新しい方を残す）。
 * 書き込みは1回の処理。途中で失敗したら何も変わらない。
 */
export async function applyRestore(plan: RestorePlan, mode: RestoreMode): Promise<{ added: number; updated: number; skipped: number }> {
  let recovery: ArrayBuffer | null = null;
  if (mode === 'replace') recovery = await (await buildBackupZip()).blob.arrayBuffer(); // 入れ替え前の控え（書き込みの前に作る。iPhone 対策で Blob ではなく元のデータで残す）
  const d = await db();
  const tx = d.transaction([...STORES], 'readwrite');
  tx.done.catch(() => {}); // 取り消したときの通知を、下の catch でまとめて扱う
  let added = 0;
  let updated = 0;
  let skipped = 0;
  try {
    if (mode === 'replace') {
      for (const s of STORES) {
        if (s === 'meta') {
          for (const k of await tx.objectStore('meta').getAllKeys()) if (k !== 'lastBackupAt') await tx.objectStore('meta').delete(k);
        } else await tx.objectStore(s).clear();
      }
      for (const s of STORES) for (const r of plan.stores[s]) (await tx.objectStore(s).put(r), added++);
      await tx.objectStore('meta').put({ key: 'recoveryZip', value: recovery, at: now() });
    } else {
      for (const s of STORES) {
        const st = tx.objectStore(s);
        for (const r of plan.stores[s]) {
          const key = (s === 'meta' ? r.key : r.id) as string;
          const cur = (await st.get(key)) as Record<string, unknown> | undefined;
          if (!cur) {
            await st.put(r);
            added++;
          } else if (typeof r.updatedAt === 'string' && typeof cur.updatedAt === 'string' && r.updatedAt > cur.updatedAt) {
            await st.put(r);
            updated++;
          } else skipped++;
        }
      }
    }
    await tx.objectStore('meta').put({ key: 'formatVersion', value: DATA_FORMAT_VERSION });
    await tx.done;
  } catch (e) {
    try {
      tx.abort();
    } catch {
      /* すでに取り消し済み */
    }
    throw new BackupError(`復元できませんでした。データは変わっていません。（${(e as Error).message}）`);
  }
  await ensureOfficialFromAdopted(); // 古い形式のバックアップでも、採用した案から正式版を作る
  return { added, updated, skipped };
}

/** 入れ替え前の控えがあるか */
export async function recoveryInfo(): Promise<{ at: string } | null> {
  const r = (await (await db()).get('meta', 'recoveryZip')) as { value: Blob; at: string } | undefined;
  return r?.value ? { at: r.at } : null;
}

/** 入れ替え前の状態に戻す */
export async function restoreRecovery(): Promise<void> {
  const r = (await (await db()).get('meta', 'recoveryZip')) as { value: Blob | ArrayBuffer } | undefined;
  if (!r?.value) throw new BackupError('元に戻せる控えがありません。');
  const zip = r.value instanceof ArrayBuffer ? new Blob([r.value], { type: 'application/zip' }) : r.value;
  const plan = await inspectBackup(zip);
  await applyRestore(plan, 'replace');
}

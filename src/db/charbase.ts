// CHARACTER BASE 連携（読み取り専用）
// 本人が CHARACTER BASE で作ったバックアップZIPから manifest.json と data.json だけを読み、写しとして保存する。
// CHARACTER BASE 本体・そのデータベース・クラウドには一切接続しない（書き込みの心配がない）。画像は読まない。
import { db, newId, now } from './db';
import { listEntries, readText, ZipError } from '../lib/zipread';

/** 読み込みに対応している CHARACTER BASE のデータ形式（2026-12-02 確認：v1.2.0 の形式は 2） */
export const SUPPORTED_CB_FORMATS = [1, 2];
const MAX_JSON = 60 * 1024 * 1024;

export interface CbCharacter {
  id: string;
  name: string;
  favorite?: boolean;
  deletedAt?: number;
  isSample?: boolean;
  updatedAt?: number;
}
export interface CbVariant {
  id: string;
  characterId: string;
  name: string;
  order?: number;
  deletedAt?: number;
}
export interface CbWorld {
  id: string;
  name: string;
  deletedAt?: number;
}
export interface CbWork {
  id: string;
  title: string;
  deletedAt?: number;
}
export interface CbWorkCharacter {
  id: string;
  workId: string;
  characterId: string;
  role: string;
}
export interface CbSetting {
  id: string;
  characterId: string;
  variantId: string | null;
  worldId: string | null;
  fieldKey: string;
  value: string;
  status: string;
  locked: boolean;
}

export interface CbSnapshot {
  id: string;
  importedAt: string; // この端末に読み込んだ日時
  exportedAt: string; // CHARACTER BASE でバックアップを作った日時（参照した版の目印）
  appVersion: string; // そのときの CHARACTER BASE の版
  formatVersion: number;
  kind: string; // full＝全データ / character＝キャラ1体
  fileName: string;
  counts: Record<string, number>;
  characters: CbCharacter[];
  variants: CbVariant[];
  worlds: CbWorld[];
  works: CbWork[];
  workCharacters: CbWorkCharacter[];
  settings: CbSetting[];
  /** 本人が追加した独自項目の名前（custom:〜 → 名前） */
  customFieldLabels?: Record<string, string>;
}

export class CbImportError extends Error {}

const isStr = (v: unknown): v is string => typeof v === 'string';
const arr = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? (v.filter((x) => x && typeof x === 'object') as Record<string, unknown>[]) : []);
const toIso = (ms: unknown) => (typeof ms === 'number' && Number.isFinite(ms) ? new Date(ms).toISOString() : '');

/** ZIPを調べて写しを作る（保存はしない） */
export async function parseCharacterBaseZip(file: File | Blob, fileName = 'backup.zip'): Promise<CbSnapshot> {
  let entries;
  try {
    entries = await listEntries(file);
  } catch (e) {
    throw new CbImportError(e instanceof ZipError ? e.message : 'ZIPファイルを読めませんでした。');
  }
  const mf = entries.find((e) => e.name === 'manifest.json');
  const df = entries.find((e) => e.name === 'data.json');
  if (!mf || !df) throw new CbImportError('CHARACTER BASE のバックアップではありません（manifest.json または data.json がありません）。');
  let manifest: Record<string, unknown>;
  let data: Record<string, unknown>;
  try {
    manifest = JSON.parse(await readText(file, mf, 1024 * 1024));
    data = JSON.parse(await readText(file, df, MAX_JSON));
  } catch (e) {
    throw new CbImportError(e instanceof ZipError ? e.message : 'バックアップの中身を読めませんでした（壊れている可能性があります）。');
  }
  return snapshotFrom(manifest, data, fileName);
}

// ============================================================
// 貼り付けで取り込む（0.43.0）：CHARACTER BASE の「キャラをコピー（2アプリ共通）」で作った文。
// 目印の行で囲んだ JSON 1行で、中身はバックアップの data.json と同じ名前・同じ形の一部（画像は入らない）
// ============================================================
export const CB_HANDOFF_BEGIN = '<<<CHARACTER-BASE-HANDOFF v1>>>';
export const CB_HANDOFF_END = '<<<END CHARACTER-BASE-HANDOFF>>>';

/** 貼り付けた文から写しを作る（保存はしない） */
export function parseCharacterBaseText(text: string): CbSnapshot {
  const t = text.replace(/\r\n?/g, '\n');
  const a = t.indexOf(CB_HANDOFF_BEGIN);
  const b = t.indexOf(CB_HANDOFF_END);
  if (a < 0 || b < a) throw new CbImportError('CHARACTER BASE の「キャラをコピー」でコピーした文ではないようです。もう一度コピーしてから貼り付けてください。');
  let p: Record<string, unknown>;
  try {
    p = JSON.parse(t.slice(a + CB_HANDOFF_BEGIN.length, b).trim());
  } catch {
    throw new CbImportError('貼り付けた文の途中が欠けているようです。もう一度コピーしてから貼り付けてください。');
  }
  if (p.kind !== 'handoff') throw new CbImportError('CHARACTER BASE の受け渡しの文ではありません。');
  // 全キャラが入っているので、ZIPの「全データ」と同じ扱い（kind: full）にする
  const manifest = { app: p.app, formatVersion: p.formatVersion, appVersion: p.appVersion, exportedAt: p.exportedAt, kind: 'full' };
  const data = { formatVersion: p.formatVersion, stores: p.stores };
  return snapshotFrom(manifest, data, '貼り付け');
}

/** バックアップの目録（manifest）と中身（data）から写しを作る。ZIPと貼り付けで共通 */
function snapshotFrom(manifest: Record<string, unknown>, data: Record<string, unknown>, fileName: string): CbSnapshot {
  if (manifest.app !== 'CHARACTER BASE') throw new CbImportError('CHARACTER BASE 以外のアプリのファイルです。');
  const fv = manifest.formatVersion;
  if (typeof fv !== 'number') throw new CbImportError('データ形式が分かりません。');
  if (!SUPPORTED_CB_FORMATS.includes(fv))
    throw new CbImportError(`CHARACTER BASE の新しいデータ形式（v${fv}）にはまだ対応していません。読み込まずに止めました。対応が必要です。`);
  if (data.formatVersion !== fv) throw new CbImportError('バックアップの中身と目録の形式が食い違っています。');
  const stores = (data.stores ?? {}) as Record<string, unknown>;

  const characters: CbCharacter[] = arr(stores.characters)
    .filter((r) => isStr(r.id) && isStr(r.name))
    .map((r) => ({ id: r.id as string, name: r.name as string, favorite: !!r.favorite, deletedAt: r.deletedAt as number | undefined, isSample: !!r.isSample, updatedAt: r.updatedAt as number | undefined }));
  const variants: CbVariant[] = arr(stores.character_variants)
    .filter((r) => isStr(r.id) && isStr(r.characterId))
    .map((r) => ({ id: r.id as string, characterId: r.characterId as string, name: isStr(r.name) ? r.name : '', order: r.order as number | undefined, deletedAt: r.deletedAt as number | undefined }));
  const worlds: CbWorld[] = arr(stores.worlds)
    .filter((r) => isStr(r.id))
    .map((r) => ({ id: r.id as string, name: isStr(r.name) ? r.name : '', deletedAt: r.deletedAt as number | undefined }));
  const works: CbWork[] = arr(stores.works)
    .filter((r) => isStr(r.id))
    .map((r) => ({ id: r.id as string, title: isStr(r.title) ? r.title : '', deletedAt: r.deletedAt as number | undefined }));
  const workCharacters: CbWorkCharacter[] = arr(stores.work_characters)
    .filter((r) => isStr(r.id) && isStr(r.workId) && isStr(r.characterId))
    .map((r) => ({ id: r.id as string, workId: r.workId as string, characterId: r.characterId as string, role: isStr(r.role) ? r.role : '' }));
  const settings: CbSetting[] = arr(stores.character_settings)
    .filter((r) => isStr(r.id) && isStr(r.characterId) && isStr(r.fieldKey))
    .map((r) => ({
      id: r.id as string,
      characterId: r.characterId as string,
      variantId: (r.variantId as string | null) ?? null,
      worldId: (r.worldId as string | null) ?? null,
      fieldKey: r.fieldKey as string,
      value: isStr(r.value) ? r.value : '',
      status: isStr(r.status) ? r.status : '',
      locked: !!r.locked,
    }));
  const customFieldLabels: Record<string, string> = {};
  for (const r of arr(stores.app_settings)) {
    if (r.key === 'customFields' && Array.isArray(r.value))
      for (const f of r.value as Record<string, unknown>[]) if (isStr(f?.key) && isStr(f?.label)) customFieldLabels[f.key] = f.label;
  }
  if (characters.length === 0 && works.length === 0) throw new CbImportError('キャラクターが1人も入っていません。');

  return {
    id: newId('cbsnap'),
    importedAt: now(),
    exportedAt: toIso(manifest.exportedAt),
    appVersion: isStr(manifest.appVersion) ? manifest.appVersion : '',
    formatVersion: fv,
    kind: isStr(manifest.kind) ? manifest.kind : 'full',
    fileName,
    // 数はごみ箱に入っていないものだけ
    counts: { characters: characters.filter((c) => !c.deletedAt).length, variants: variants.filter((v) => !v.deletedAt).length, worlds: worlds.filter((w) => !w.deletedAt).length, works: works.filter((w) => !w.deletedAt).length, settings: settings.length },
    characters,
    variants,
    worlds,
    works,
    workCharacters,
    settings,
    customFieldLabels,
  };
}

export async function saveSnapshot(s: CbSnapshot): Promise<{ saved: boolean; reason?: string }> {
  const d = await db();
  const all = (await d.getAll('charSnapshots')) as CbSnapshot[];
  if (s.exportedAt && all.some((x) => x.exportedAt === s.exportedAt && x.kind === s.kind))
    return { saved: false, reason: 'このバックアップは読み込み済みです（同じ日時に作られたもの）。' };
  await d.put('charSnapshots', s);
  return { saved: true };
}

export async function listSnapshots(): Promise<CbSnapshot[]> {
  const all = (await (await db()).getAll('charSnapshots')) as CbSnapshot[];
  return all.sort((a, b) => b.importedAt.localeCompare(a.importedAt));
}

/** いま参照に使う写し（全データのバックアップのうち、作られた日時が一番新しいもの） */
export async function latestSnapshot(): Promise<CbSnapshot | null> {
  const all = (await listSnapshots()).filter((s) => s.kind === 'full');
  return all.sort((a, b) => b.exportedAt.localeCompare(a.exportedAt))[0] ?? null;
}

/** 写しを消す（CHARACTER BASE 本体には影響しない。ZIPを読み込めばいつでも作り直せる） */
export async function deleteSnapshot(id: string): Promise<void> {
  await (await db()).delete('charSnapshots', id);
}

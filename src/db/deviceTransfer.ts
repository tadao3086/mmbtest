// 端末どうしの送り・受け取り（iPhone ⇄ Mac）。
// ・作品1つ分のデータ（画像も含む）を、バックアップと同じ形のZIPにまとめ、受け渡し箱（サーバーの一時置き場）に入れる
// ・箱の1件は約1.8MBまでなので、大きい作品は「かけら」に分けて入れ、受け取る側で1つに戻す
// ・箱に入れたものは、受け取ったら消える。受け取らなくても7日で自動で消える（作品の保管場所にはしない）
// ・受け取る側に同じ作品があるときは、そのたびに「上書き」か「別の作品として追加」かを本人に聞く
// ・上書きの前には、その時点の全データを控え（設定 →「入れ替え前に戻す」）に残す
import { db, newId, now } from './db';
import { STORES, type StoreName } from './types';
import { buildBackupZip, inspectBackup, type RestorePlan } from './backup';
import { ensureOfficialFromAdopted } from './official';

export const DEVICE_KIND = 'mmb-work';
/** 1かけらの文字数（base64）。箱の1件の上限（約1.8MB）より小さく */
export const PART_CHARS = 1_500_000;
/** 1回に送れる大きさ（文字にしたあと）。箱の合計の上限（300MB）より小さく */
export const MAX_SEND_CHARS = 250_000_000;

// ---------------- この端末の目印 ----------------
const DEVICE_KEY = 'mmb-device';
export interface DeviceInfo {
  id: string;
  name: string;
}
export function guessDeviceName(ua: string, touch: number): string {
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && touch > 1)) return 'iPad';
  if (/Macintosh/.test(ua)) return 'Mac';
  if (/Android/.test(ua)) return 'Android';
  if (/Windows/.test(ua)) return 'Windows';
  return 'ほかの端末';
}
/** この端末の目印（初めて使うときに作り、この端末にだけ覚えておく。バックアップには入れない） */
export function thisDevice(): DeviceInfo {
  const name = typeof navigator === 'undefined' ? 'ほかの端末' : guessDeviceName(navigator.userAgent, navigator.maxTouchPoints ?? 0);
  try {
    const saved = JSON.parse(localStorage.getItem(DEVICE_KEY) ?? 'null') as { id?: string } | null;
    if (saved?.id && /^[\w-]{6,80}$/.test(saved.id)) return { id: saved.id, name };
    const id = newId('dev');
    localStorage.setItem(DEVICE_KEY, JSON.stringify({ id }));
    return { id, name };
  } catch {
    return { id: 'dev_unknown', name };
  }
}

// ---------------- 作品1つ分を集める ----------------
/** 作品に属さない記録（作品をまたいで使うもの）。上書き・別の作品のどちらでも消さず、IDも変えない */
const SHARED: StoreName[] = ['charSnapshots'];
/** 送らないもの（端末ごとの情報・一時保管） */
const SKIP: StoreName[] = ['trash', 'meta', 'aiPermissions'];

type Row = Record<string, unknown>;
const isShared = (s: StoreName, r: Row) => SHARED.includes(s) || (s === 'rules' && r.workId == null);

/** 作品1つ分の記録を、表（ストア）ごとに集める */
export async function collectWork(workId: string): Promise<Record<StoreName, unknown[]>> {
  const d = await db();
  const out = {} as Record<StoreName, unknown[]>;
  for (const s of STORES) {
    if (SKIP.includes(s)) {
      out[s] = [];
      continue;
    }
    const rows = (await d.getAll(s)) as Row[];
    if (s === 'works') out[s] = rows.filter((r) => r.id === workId);
    else if (s === 'charSnapshots') {
      // キャラの名前・設定を出すための写し。いちばん新しい1つだけ
      const latest = [...rows].sort((a, b) => String(b.exportedAt ?? b.createdAt ?? '').localeCompare(String(a.exportedAt ?? a.createdAt ?? '')))[0];
      out[s] = latest ? [latest] : [];
    } else if (s === 'rules') out[s] = rows.filter((r) => r.workId === workId || r.workId == null);
    else out[s] = rows.filter((r) => r.workId === workId);
  }
  if (!out.works.length) throw new Error('作品が見つかりません（削除された可能性があります）。');
  return out;
}

// ---------------- 文字にする・かけらに分ける ----------------
export function bytesToB64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export function b64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
export function splitParts(text: string, size = PART_CHARS): string[] {
  const out: string[] = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out.length ? out : [''];
}

// ---------------- サーバーとのやり取り ----------------
export interface DeviceItem {
  id: string;
  title: string;
  meta: { kind: string; workId?: string; workTitle?: string; batch?: string; part?: number; parts?: number; device?: string; deviceName?: string };
  size: number;
  createdAt: string;
}
async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  let r: Response;
  try {
    r = await fetch(path, { ...init, headers: { 'Content-Type': 'application/json', 'X-MMB-Req': '1', ...(init.headers ?? {}) }, credentials: 'same-origin' });
  } catch {
    throw new Error('つながりませんでした（電波を確かめてください）。');
  }
  const body = (await r.json().catch(() => null)) as (T & { ok?: boolean; ready?: boolean; error?: string }) | null;
  if (r.status === 401) throw new Error('ログインが切れています。開き直してログインしてください。');
  if (!r.ok || !body || body.ok === false) throw new Error(body?.error ?? `うまくいきませんでした（${r.status}）。`);
  return body;
}

/** 作品をもう一方の端末へ送る（受け渡し箱に入れる）。途中で失敗したら、入れたかけらを消す */
export async function sendWork(workId: string, onProgress?: (done: number, total: number) => void): Promise<{ parts: number; bytes: number }> {
  const stores = await collectWork(workId);
  const work = stores.works[0] as Row;
  const { blob } = await buildBackupZip(stores);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const b64 = bytesToB64(bytes);
  if (b64.length > MAX_SEND_CHARS)
    throw new Error(`この作品は大きすぎて送れません（約${Math.round(bytes.length / 1e6)}MB）。設定 →「バックアップ（ZIP）」で保存して、AirDrop でもう一方の端末へ送り、「ZIPから復元」で読み込んでください。`);
  const parts = splitParts(b64);
  const me = thisDevice();
  const batch = newId('snd');
  const sent: string[] = [];
  try {
    for (let i = 0; i < parts.length; i++) {
      onProgress?.(i, parts.length);
      const meta = { kind: DEVICE_KIND, workId, workTitle: String(work.title ?? ''), batch, part: i + 1, parts: parts.length, device: me.id, deviceName: me.name };
      const r = await call<{ id: string }>('/api/link/device/send', { method: 'POST', body: JSON.stringify({ title: String(work.title ?? '作品'), meta, body: parts[i] }) });
      sent.push(r.id);
    }
    onProgress?.(parts.length, parts.length);
  } catch (e) {
    for (const id of sent) await removeItem(id).catch(() => {});
    throw e;
  }
  return { parts: parts.length, bytes: bytes.length };
}

export async function removeItem(id: string): Promise<void> {
  await call(`/api/link/items/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function listDeviceItems(): Promise<DeviceItem[]> {
  const r = await call<{ items?: DeviceItem[] }>('/api/link/device/items');
  return r.items ?? [];
}

/** かけらを作品ごとにまとめたもの */
export interface DeviceGroup {
  batch: string;
  ids: string[]; // かけらの順
  workId: string;
  workTitle: string;
  deviceName: string;
  mine: boolean; // この端末が送ったもの
  complete: boolean; // かけらがそろっているか
  size: number;
  createdAt: string;
}
export function groupDeviceItems(items: DeviceItem[], myDevice: string): DeviceGroup[] {
  const map = new Map<string, DeviceItem[]>();
  for (const it of items) {
    if (it.meta.kind !== DEVICE_KIND || !it.meta.batch) continue;
    map.set(it.meta.batch, [...(map.get(it.meta.batch) ?? []), it]);
  }
  return [...map.entries()].map(([batch, list]) => {
    const sorted = [...list].sort((a, b) => (a.meta.part ?? 0) - (b.meta.part ?? 0));
    const parts = sorted[0].meta.parts ?? 1;
    const nums = new Set(sorted.map((x) => x.meta.part));
    return {
      batch,
      ids: sorted.map((x) => x.id),
      workId: sorted[0].meta.workId ?? '',
      workTitle: sorted[0].meta.workTitle ?? sorted[0].title,
      deviceName: sorted[0].meta.deviceName ?? 'ほかの端末',
      mine: sorted[0].meta.device === myDevice,
      complete: Array.from({ length: parts }, (_, i) => i + 1).every((n) => nums.has(n)),
      size: sorted.reduce((a, x) => a + x.size, 0),
      createdAt: sorted[sorted.length - 1].createdAt,
    };
  });
}

/** 届いた作品を読む（まだ端末には書き込まない） */
export async function fetchGroup(g: DeviceGroup): Promise<RestorePlan> {
  let text = '';
  for (const id of g.ids) {
    const r = await call<{ item: { body: string } }>(`/api/link/items/${encodeURIComponent(id)}`);
    text += r.item.body;
  }
  return planFromText(text);
}
export async function planFromText(text: string): Promise<RestorePlan> {
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = b64ToBytes(text);
  } catch {
    throw new Error('届いた作品が壊れていて読めませんでした。送った端末から、もう一度送ってください。');
  }
  const plan = await inspectBackup(new Blob([bytes], { type: 'application/zip' }));
  if (plan.stores.works.length !== 1) throw new Error('届いたものが作品1つ分の形になっていません。');
  return plan;
}

/** 受け取る側に、同じ作品がすでにあるか（あれば今の作品名） */
export async function existingTitle(plan: RestorePlan): Promise<string | null> {
  const w = (await (await db()).get('works', plan.stores.works[0].id as string)) as Row | undefined;
  return w ? String(w.title ?? '') : null;
}

// ---------------- 端末に書き込む ----------------
export type ReceiveMode = 'new' | 'overwrite' | 'copy';

/** 文字列の値が「置きかえ表」のIDと同じなら置きかえる（画像などの中身はそのまま） */
function remap(value: unknown, ids: Map<string, string>): unknown {
  if (typeof value === 'string') return ids.get(value) ?? value;
  if (Array.isArray(value)) return value.map((v) => remap(v, ids));
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    const out: Row = {};
    for (const [k, v] of Object.entries(value as Row)) out[ids.get(k) ?? k] = remap(v, ids);
    return out;
  }
  return value; // ArrayBuffer・Blob など
}

/** 別の作品として入れるために、作品のIDを全部新しくする（作品名に「（〇〇から）」を付ける） */
export function asCopy(plan: RestorePlan, fromName: string): RestorePlan {
  const ids = new Map<string, string>();
  for (const s of STORES) {
    for (const r of plan.stores[s] ?? []) {
      if (s === 'meta' || isShared(s, r)) continue;
      const old = r.id as string;
      const prefix = old.includes('_') ? old.slice(0, old.indexOf('_')) : 'x';
      ids.set(old, newId(prefix));
    }
  }
  const stores = {} as RestorePlan['stores'];
  for (const s of STORES) stores[s] = (plan.stores[s] ?? []).map((r) => (s === 'meta' || isShared(s, r) ? r : (remap(r, ids) as Row)));
  const w = stores.works[0];
  stores.works[0] = { ...w, title: `${String(w.title ?? '作品')}（${fromName}から）`, updatedAt: now() };
  return { ...plan, stores };
}

/**
 * 届いた作品を端末に書き込む。1回の処理で書き込み、失敗したら何も変わらない。
 * overwrite：この作品の今の記録を消してから入れる（前もって全データの控えを残す）
 * new／copy：そのまま足す
 * 作品をまたいで使う記録（共通の制作ルール・キャラの写し）は、無ければ足す・新しければ更新する
 */
export async function applyReceived(plan: RestorePlan, mode: ReceiveMode, fromName: string): Promise<{ workId: string; title: string }> {
  const p = mode === 'copy' ? asCopy(plan, fromName) : plan;
  const work = p.stores.works[0];
  const workId = work.id as string;
  let recovery: ArrayBuffer | null = null;
  if (mode === 'overwrite') recovery = await (await buildBackupZip()).blob.arrayBuffer();
  const d = await db();
  const tx = d.transaction([...STORES], 'readwrite');
  tx.done.catch(() => {});
  try {
    if (mode === 'overwrite') {
      for (const s of STORES) {
        if (SKIP.includes(s) || SHARED.includes(s)) continue;
        const st = tx.objectStore(s);
        for (const r of (await st.getAll()) as Row[]) {
          const belongs = s === 'works' ? r.id === workId : r.workId === workId;
          if (belongs) await st.delete(r.id as string);
        }
      }
    }
    for (const s of STORES) {
      if (s === 'meta' || s === 'trash') continue;
      const st = tx.objectStore(s);
      for (const r of p.stores[s] ?? []) {
        if (isShared(s, r)) {
          const cur = (await st.get(r.id as string)) as Row | undefined;
          if (cur && !(typeof r.updatedAt === 'string' && typeof cur.updatedAt === 'string' && r.updatedAt > cur.updatedAt)) continue;
        }
        await st.put(r);
      }
    }
    if (recovery) await tx.objectStore('meta').put({ key: 'recoveryZip', value: recovery, at: now() });
    await tx.done;
  } catch (e) {
    try {
      tx.abort();
    } catch {
      /* すでに取り消し済み */
    }
    throw new Error(`受け取れませんでした。データは変わっていません。（${(e as Error).message}）`);
  }
  await ensureOfficialFromAdopted();
  return { workId, title: String(work.title ?? '') };
}

/** 届いた作品を受け取り、箱から消す */
export async function receiveGroup(g: DeviceGroup, plan: RestorePlan, mode: ReceiveMode) {
  const r = await applyReceived(plan, mode, g.deviceName);
  for (const id of g.ids) await removeItem(id).catch(() => {}); // 消せなくても7日で消える
  return r;
}

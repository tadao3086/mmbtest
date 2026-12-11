import { openDB, type IDBPDatabase } from 'idb';
import { DATA_FORMAT_VERSION, STORES, type StoreName } from './types';

// 作品データの保存先。ログイン情報・端末の設定は別のDB（device.ts）に置き、バックアップに含めない
export const DB_NAME = 'manga-master-base';
const DB_VERSION = 4;

let dbp: Promise<IDBPDatabase> | null = null;
let conn: IDBPDatabase | null = null; // 開き終わった接続（使えるか確かめるため）

/** iPhone の Safari では、共有シート（「ファイルに保存」）やアプリの切り替えのあと、
 *  端末内の保存場所との接続が切れることがある（「Connection to Indexed Database server lost」）。
 *  切れたときのエラーかどうか */
export function isConnectionLost(e: unknown): boolean {
  const err = e as { name?: string; message?: string } | null;
  const msg = `${err?.name ?? ''} ${err?.message ?? String(e)}`;
  return /Connection to Indexed Database server lost|database connection is closing|connection was closed|InvalidStateError|UnknownError/i.test(msg);
}

/** 切れた接続を捨てる（次の db() で新しくつなぎ直す） */
export function dropConnection(): void {
  const old = conn;
  conn = null;
  dbp = null;
  if (old) setTimeout(() => {
    try {
      old.close();
    } catch {
      /* もう閉じている */
    }
  }, 30_000); // 進行中の読み書きを邪魔しないよう、少し待ってから閉じる
}

/** 接続が切れていたら、つなぎ直してもう一度だけやり直す */
export async function withReconnect<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (!isConnectionLost(e)) throw e;
    dropConnection();
    return await fn();
  }
}

/** 開き終わった接続が、まだ使えるか（閉じた接続は transaction を作るときにエラーになる） */
function alive(x: IDBPDatabase): boolean {
  try {
    x.transaction('meta', 'readonly');
    return true;
  } catch {
    return false;
  }
}

// アプリに戻ってきたら（しばらく裏にいたあと）、念のため新しくつなぎ直す
if (typeof document !== 'undefined') {
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') hiddenAt = Date.now();
    else if (hiddenAt && Date.now() - hiddenAt > 3000) dropConnection();
  });
}

export function db(): Promise<IDBPDatabase> {
  if (conn && !alive(conn)) dropConnection();
  if (!dbp) {
    const p = openDB(DB_NAME, DB_VERSION, {
      upgrade(d, oldVersion, _newVersion, tx) {
        const ensure = (name: StoreName, keyPath = 'id', indexes: string[] = []) => {
          const s = d.objectStoreNames.contains(name) ? tx.objectStore(name) : d.createObjectStore(name, { keyPath });
          for (const ix of indexes) if (!s.indexNames.contains(ix)) s.createIndex(ix, ix);
        };
        if (oldVersion < 1) {
          for (const name of STORES) {
            if (name === 'meta') ensure(name, 'key');
            else if (name === 'works') ensure(name, 'id', ['updatedAt']);
            else if (name === 'trash') ensure(name, 'id', ['deletedAt']);
            else if (name === 'charSnapshots') ensure(name, 'id');
            else ensure(name, 'id', ['workId']);
          }
        }
        if (oldVersion < 2) {
          // 話・案を話ごとに引けるようにする
          ensure('candidates', 'id', ['workId', 'episodeId']);
          ensure('adoptions', 'id', ['workId', 'episodeId']);
        }
        if (oldVersion < 3) {
          // 正式版（原稿版）を話ごとに引けるようにする
          ensure('manuscripts', 'id', ['workId', 'episodeId']);
        }
        if (oldVersion < 4) {
          // ページごとの作画用の参考画像
          ensure('pageRefs', 'id', ['workId', 'episodeId']);
        }
        tx.objectStore('meta').put({ key: 'formatVersion', value: DATA_FORMAT_VERSION });
      },
      blocking() {
        // 別タブで新しい版が開かれたら、古い接続を閉じて読み込み直す
        dbp?.then((x) => x.close());
        location.reload();
      },
      terminated() {
        // ブラウザ側で接続が切られた（次に使うときにつなぎ直す）
        if (dbp === p) (conn = null), (dbp = null);
      },
    });
    dbp = p;
    p.then(
      (x) => {
        if (dbp === p) conn = x;
      },
      () => {
        if (dbp === p) dbp = null; // 開けなかったときは、次にもう一度試す
      },
    );
  }
  return dbp;
}

/** テスト用：接続を閉じて作り直せるようにする */
export async function resetConnection() {
  if (dbp) (await dbp).close();
  dbp = null;
  conn = null;
}

export function newId(prefix: string): string {
  const r = crypto.getRandomValues(new Uint8Array(8));
  return `${prefix}_${Date.now().toString(36)}${Array.from(r, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

export const now = () => new Date().toISOString();

/** iPhoneでデータが勝手に消されにくくするよう、ブラウザに「消さないで」と頼む */
export async function requestPersist(): Promise<boolean | null> {
  try {
    if (!navigator.storage?.persist) return null;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return null;
  }
}

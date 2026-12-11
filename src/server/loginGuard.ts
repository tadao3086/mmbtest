// ログインの当てずっぽう（総当たり）対策。
// ・同じ場所（IPアドレス）から、15分のあいだにパスワードを5回まちがえたら、その場所からは15分ログインできない
// ・IPアドレスそのものは保存しない（指紋＝sha256 だけ）。正しく入れたら、その場所の記録は消す
// ・ほかの場所（持ち主のiPhoneなど）は止めない。データベース（D1）が無いときは、待たせるだけ
import type { D1Like } from './ai';

export const LOGIN_MAX_FAILS = 5;
export const LOGIN_WINDOW_MS = 15 * 60_000;
export const LOGIN_LOCK_MS = 15 * 60_000;

const SCHEMA = `CREATE TABLE IF NOT EXISTS login_fails (who TEXT PRIMARY KEY, count INTEGER NOT NULL, first_at INTEGER NOT NULL, locked_until INTEGER NOT NULL DEFAULT 0)`;
const ready = new WeakSet<object>();
async function ensure(db: D1Like) {
  if (ready.has(db)) return;
  await db.batch([db.prepare(SCHEMA)]);
  ready.add(db);
}

async function whoOf(req: Request): Promise<string> {
  const ip = req.headers.get('CF-Connecting-IP') ?? 'unknown';
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`mmb-login|${ip}`)));
  return [...h].map((x) => x.toString(16).padStart(2, '0')).join('');
}

type Row = { count: number; first_at: number; locked_until: number };

/** ロック中なら、あと何分か（1以上）。ロックされていなければ 0 */
export async function lockedMinutes(db: D1Like | undefined, req: Request, now = Date.now()): Promise<number> {
  if (!db) return 0;
  await ensure(db);
  const row = await db.prepare('SELECT count, first_at, locked_until FROM login_fails WHERE who = ?').bind(await whoOf(req)).first<Row>();
  if (!row || row.locked_until <= now) return 0;
  return Math.max(1, Math.ceil((row.locked_until - now) / 60_000));
}

/** まちがえた回数を数える。この回でロックになったら、ロックの分数を返す（まだなら 0） */
export async function recordFail(db: D1Like | undefined, req: Request, now = Date.now()): Promise<number> {
  if (!db) return 0;
  await ensure(db);
  const who = await whoOf(req);
  const row = await db.prepare('SELECT count, first_at, locked_until FROM login_fails WHERE who = ?').bind(who).first<Row>();
  const fresh = !row || now - row.first_at > LOGIN_WINDOW_MS || (row.locked_until > 0 && row.locked_until <= now);
  const count = fresh ? 1 : row!.count + 1;
  const first = fresh ? now : row!.first_at;
  const lockedUntil = count >= LOGIN_MAX_FAILS ? now + LOGIN_LOCK_MS : 0;
  await db.batch([
    db
      .prepare('INSERT INTO login_fails (who, count, first_at, locked_until) VALUES (?, ?, ?, ?) ON CONFLICT(who) DO UPDATE SET count = excluded.count, first_at = excluded.first_at, locked_until = excluded.locked_until')
      .bind(who, count, first, lockedUntil),
    // 古い記録は消す（1日以上前のもの）
    db.prepare('DELETE FROM login_fails WHERE first_at < ? AND locked_until < ?').bind(now - 86400_000, now),
  ]);
  return lockedUntil ? Math.ceil(LOGIN_LOCK_MS / 60_000) : 0;
}

/** 正しく入れたら、その場所の記録を消す */
export async function clearFails(db: D1Like | undefined, req: Request): Promise<void> {
  if (!db) return;
  await ensure(db);
  await db.batch([db.prepare('DELETE FROM login_fails WHERE who = ?').bind(await whoOf(req))]);
}

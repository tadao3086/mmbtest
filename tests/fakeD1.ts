// テスト用：Cloudflare D1 と同じ使い方ができる、端末内の SQLite（node:sqlite）
import { DatabaseSync } from 'node:sqlite';
import type { D1Like, D1Stmt } from '../src/server/ai';

export function fakeD1(): D1Like & { raw: DatabaseSync } {
  const raw = new DatabaseSync(':memory:');
  const stmt = (sql: string, args: unknown[] = []): D1Stmt & { exec(): unknown } => ({
    bind: (...v: unknown[]) => stmt(sql, v),
    first: async <T>() => ((raw.prepare(sql).get(...(args as never[])) as T) ?? null),
    all: async <T>() => ({ results: raw.prepare(sql).all(...(args as never[])) as T[] }),
    run: async () => raw.prepare(sql).run(...(args as never[])),
    exec: () => raw.prepare(sql).run(...(args as never[])),
  });
  return {
    raw,
    prepare: (sql: string) => stmt(sql),
    // D1 の batch は1回の処理（途中で失敗したら全部取り消し）
    batch: async (stmts: D1Stmt[]) => {
      raw.exec('BEGIN');
      try {
        const out = stmts.map((s) => (s as D1Stmt & { exec(): unknown }).exec());
        raw.exec('COMMIT');
        return out;
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      }
    },
  };
}

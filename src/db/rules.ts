// 制作ルール（任意）。共通（全作品）・作品ごと × すべての依頼・頼む内容ごと。
// 同じ項目名のルールが、ひとつの依頼に重なって当てはまるときは、どれを使うか本人に確認する（勝手に選ばない）。
import { db, newId, now } from './db';
import type { ProposalKind, Rule, RulePurpose, TrashItem } from './types';
import { RULE_PURPOSE_LABEL } from './types';
import { applyRules } from '../lib/bundle';

export async function listRules(workId: string | null): Promise<Rule[]> {
  const all = (await (await db()).getAll('rules')) as Rule[];
  return all.filter((r) => (workId === null ? r.workId === null : r.workId === workId)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export interface RuleInput {
  purpose: RulePurpose;
  title: string;
  text: string;
  enabled?: boolean;
}

function check(i: RuleInput) {
  if (!i.title.trim()) throw new Error('項目名を入れてください（例：言葉づかい）。');
  if (!i.text.trim()) throw new Error('ルールの中身を入れてください。');
}

export async function addRule(workId: string | null, i: RuleInput): Promise<Rule> {
  check(i);
  const d = await db();
  if (workId && !(await d.get('works', workId))) throw new Error('作品が見つかりません。');
  const t = now();
  const r: Rule = { id: newId('rule'), workId, purpose: i.purpose, title: i.title.trim(), text: i.text.trim(), enabled: i.enabled ?? true, createdAt: t, updatedAt: t };
  await d.add('rules', r);
  return r;
}

export async function updateRule(id: string, i: Partial<RuleInput>): Promise<Rule> {
  const d = await db();
  const cur = (await d.get('rules', id)) as Rule | undefined;
  if (!cur) throw new Error('ルールが見つかりません。');
  const next: Rule = {
    ...cur,
    ...(i.purpose ? { purpose: i.purpose } : {}),
    ...(i.title !== undefined ? { title: i.title.trim() } : {}),
    ...(i.text !== undefined ? { text: i.text.trim() } : {}),
    ...(i.enabled !== undefined ? { enabled: i.enabled } : {}),
    updatedAt: now(),
  };
  check(next);
  await d.put('rules', next);
  return next;
}

export async function trashRule(id: string): Promise<void> {
  const d = await db();
  const tx = d.transaction(['rules', 'trash'], 'readwrite');
  const cur = (await tx.objectStore('rules').get(id)) as Rule | undefined;
  if (!cur) throw new Error('ルールが見つかりません。');
  const item: TrashItem = { id, store: 'rules', label: `制作ルール「${cur.title}」`, deletedAt: now(), record: cur };
  await tx.objectStore('trash').put(item);
  await tx.objectStore('rules').delete(id);
  await tx.done;
}

/** どこのルールか（表示用） */
export function ruleLevel(r: Rule): string {
  return `${r.workId ? 'この作品' : '共通'}・${RULE_PURPOSE_LABEL[r.purpose]}`;
}

export type { AppliedRules } from '../lib/bundle';

/**
 * ある作品の、ある依頼に当てはまるルール（使っていないものは除く）。
 * 同じ項目名が2つ以上当てはまったら conflicts に入れ、rules には入れない（本人が選ぶまで使わない）。
 */
export async function rulesFor(workId: string, purpose: ProposalKind | 'all') {
  return applyRules((await (await db()).getAll('rules')) as Rule[], workId, purpose);
}

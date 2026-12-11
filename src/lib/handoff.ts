// 引き継ぎ資料の組み立て（画面に依らない）。何を入れるかは頼む内容ごとの決まり＋本人の入れる／外す。
import { REQUEST_PURPOSE_LABEL, type RequestPurpose, type Rule } from '../db/types';

export interface HandoffOfficial {
  label: string;
  slot: string;
  id: string;
  no: number;
  content: string;
}
export interface HandoffCast {
  name: string;
  role: string;
  note: string;
  variantName: string | null;
  worldName: string | null;
  settings: { label: string; value: string; draft: boolean }[];
}
export interface HandoffData {
  requestId: string;
  workId: string;
  workTitle: string;
  episodeId: string | null;
  episodeNumber: number | null;
  episodeTitle: string;
  page: number | null;
  purpose: RequestPurpose;
  instruction: string;
  design: { theme: string; direction: string; longPlan: string };
  officials: HandoffOfficial[];
  baseVersionId: string | null;
  cast: HandoffCast[];
  castSnapshotAt: string | null;
  rules: Rule[];
  conflicts: { key: string; title: string; rules: Rule[] }[];
  foreshadows: { title: string; detail: string; status: string; where: string }[];
  timeline: { when: string; title: string; detail: string }[];
  memories: { title: string; text: string }[];
  decisions: { decided: { text: string; reason: string }[]; open: { text: string; reason: string }[]; rejected: { text: string; reason: string }[] };
  replyTemplate: string;
  extra?: string; // 頼む内容ごとの追加の説明（画像ネームの下書きの書き方など）
}

export type SectionKey = 'design' | 'official' | 'cast' | 'rules' | 'foreshadow' | 'timeline' | 'memory' | 'decisions';
export const SECTION_LABEL: Record<SectionKey, string> = {
  design: '作品の設計',
  official: '正式版（参照版）',
  cast: '登場キャラ',
  rules: '制作ルール',
  foreshadow: '伏線',
  timeline: '時系列',
  memory: '制作記憶（承認済み）',
  decisions: '決定事項',
};
export const SECTION_KEYS = Object.keys(SECTION_LABEL) as SectionKey[];

/** 頼む内容ごとに、最初から入れる項目 */
export function defaultOn(purpose: RequestPurpose, key: SectionKey): boolean {
  if (purpose === 'imagename' || purpose === 'namedraft') return key === 'official' || key === 'cast' || key === 'rules';
  return true;
}

export function isOn(purpose: RequestPurpose, sections: Record<string, boolean>, key: SectionKey): boolean {
  return sections[key] ?? defaultOn(purpose, key);
}

export function targetLabel(d: Pick<HandoffData, 'workTitle' | 'episodeNumber' | 'episodeTitle' | 'page'>): string {
  return [d.workTitle, d.episodeNumber !== null ? `第${d.episodeNumber}話${d.episodeTitle ? `「${d.episodeTitle}」` : ''}` : '', d.page ? `${d.page}ページ` : ''].filter(Boolean).join(' ');
}

const reasonOf = (r: string) => (r ? `（理由：${r}）` : '');

/** 各項目の文（空の項目は null） */
export function sectionText(d: HandoffData, key: SectionKey): string | null {
  switch (key) {
    case 'design': {
      const lines = [d.design.theme && `- テーマ：${d.design.theme}`, d.design.direction && `- 方向性：${d.design.direction}`, d.design.longPlan && `- 長期構成：\n${d.design.longPlan}`].filter(Boolean);
      return lines.length ? lines.join('\n') : null;
    }
    case 'official':
      return d.officials.length ? d.officials.map((o) => `### ${o.label}（正式版 第${o.no}版）\n${o.content.trim() || '（本文なし）'}`).join('\n\n') : null;
    case 'cast':
      return d.cast.length
        ? [
            d.castSnapshotAt ? `（CHARACTER BASE の写し：${d.castSnapshotAt.slice(0, 10)} 時点。（仮）は仮の設定）` : '',
            ...d.cast.map((c) =>
              [
                `### ${c.name}${c.role ? `（${c.role}）` : ''}`,
                c.variantName && `- 派生デザイン：${c.variantName}`,
                c.worldName && `- 世界線：${c.worldName}`,
                ...c.settings.map((s) => `- ${s.label}：${s.value.replace(/\n+/g, ' ')}${s.draft ? '（仮）' : ''}`),
                c.note && `- メモ：${c.note}`,
              ]
                .filter(Boolean)
                .join('\n'),
            ),
          ]
            .filter(Boolean)
            .join('\n\n')
        : null;
    case 'rules':
      return d.rules.length ? d.rules.map((r) => `- ${r.title}：${r.text.replace(/\n+/g, ' ')}`).join('\n') : null;
    case 'foreshadow':
      return d.foreshadows.length ? d.foreshadows.map((f) => `- ${f.title}（${f.status}${f.where ? `・${f.where}` : ''}）${f.detail ? `：${f.detail.replace(/\n+/g, ' ')}` : ''}`).join('\n') : null;
    case 'timeline':
      return d.timeline.length ? d.timeline.map((t) => `- ${t.when ? `${t.when}：` : ''}${t.title}${t.detail ? ` — ${t.detail.replace(/\n+/g, ' ')}` : ''}`).join('\n') : null;
    case 'memory':
      return d.memories.length ? d.memories.map((m) => `### ${m.title}\n${m.text}`).join('\n\n') : null;
    case 'decisions': {
      const parts: string[] = [];
      if (d.decisions.decided.length) parts.push('### 決まったこと\n' + d.decisions.decided.map((x) => `- ${x.text}${reasonOf(x.reason)}`).join('\n'));
      if (d.decisions.open.length) parts.push('### まだ決まっていないこと\n' + d.decisions.open.map((x) => `- ${x.text}`).join('\n'));
      if (d.decisions.rejected.length) parts.push('### やめた案（使わない）\n' + d.decisions.rejected.map((x) => `- ${x.text}${reasonOf(x.reason)}`).join('\n'));
      return parts.length ? parts.join('\n\n') : null;
    }
  }
}

/** 全文を組み立てる */
export function buildHandoff(d: HandoffData, sections: Record<string, boolean>): string {
  const out: string[] = [
    `# 制作依頼：${targetLabel(d)}（${REQUEST_PURPOSE_LABEL[d.purpose]}）`,
    'これは漫画制作の引き継ぎ資料です。下の正式版・設定・決定事項を前提にして作業してください。正式版を書き換えるのではなく、案として返してください。',
    '',
    '## 頼みたいこと',
    d.instruction.trim() || '（ここに頼みたいことを書いてください）',
  ];
  for (const k of SECTION_KEYS) {
    if (!isOn(d.purpose, sections, k)) continue;
    const t = sectionText(d, k);
    if (t) out.push('', `## ${SECTION_LABEL[k]}`, t);
  }
  if (d.extra) out.push('', d.extra);
  out.push('', '## 返し方', d.replyTemplate);
  return out.join('\n');
}

/** 秘密の値らしきもの（パスワード・APIキーなど）。見つかったら送る前に止める */
export function findSecrets(text: string): string[] {
  const pats: [RegExp, string][] = [
    [/sk-[A-Za-z0-9_-]{16,}/, 'APIキーらしき文字（sk-…）'],
    [/AKIA[0-9A-Z]{16}/, 'クラウドの鍵らしき文字（AKIA…）'],
    [/eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}/, 'ログインのトークンらしき文字（eyJ…）'],
    [/-----BEGIN [A-Z ]*PRIVATE KEY/, '秘密鍵'],
    [/APP_PASSWORD|service_role/i, 'アプリの秘密の設定名'],
    [/(パスワード|password|passwd|暗証番号)\s*[:：=]\s*\S+/i, 'パスワードらしき行'],
  ];
  return pats.filter(([re]) => re.test(text)).map(([, label]) => label);
}

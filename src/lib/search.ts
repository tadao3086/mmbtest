// まとめて検索。ひらがな/カタカナ・全角/半角・大文字/小文字の違いは同じものとして探す。
// 空白で区切ると「全部を含むもの」を探す。
export type DocType = 'memory' | 'rule' | 'decision' | 'work' | 'episode' | 'official' | 'proposal' | 'material' | 'inbox' | 'foreshadow' | 'timeline' | 'charref';
export const DOC_TYPE_LABEL: Record<DocType, string> = {
  decision: '決定事項',
  memory: '制作記憶',
  rule: '制作ルール',
  work: '作品',
  episode: '話',
  official: '正式版',
  proposal: 'AIの案',
  material: '資料',
  inbox: '受信箱',
  foreshadow: '伏線',
  timeline: '時系列',
  charref: 'キャラ',
};
/** 絞り込みの種類（いくつかの種類をまとめる） */
export const TYPE_GROUPS: { key: string; label: string; types: DocType[] }[] = [
  { key: 'all', label: '全種類', types: [] },
  { key: 'official', label: '正式版', types: ['official'] },
  { key: 'proposal', label: 'AIの案', types: ['proposal'] },
  { key: 'material', label: '資料・受信箱', types: ['material', 'inbox'] },
  { key: 'decision', label: '決定事項・記憶', types: ['decision', 'memory'] },
  { key: 'rule', label: '制作ルール', types: ['rule'] },
  { key: 'work', label: '作品・話', types: ['work', 'episode'] },
  { key: 'story', label: '伏線・時系列', types: ['foreshadow', 'timeline'] },
  { key: 'charref', label: 'キャラ', types: ['charref'] },
];
const ORDER: DocType[] = ['official', 'decision', 'memory', 'proposal', 'material', 'inbox', 'work', 'episode', 'foreshadow', 'timeline', 'charref', 'rule'];

export interface SearchDoc {
  id: string;
  type: DocType;
  title: string;
  where: string; // どこにあるか（作品 / 第◯話 / ◯ページ / どのAIの案か）
  text: string; // 探す対象の文
  href: string | null; // 押したときに開く画面（資料・受信箱は null：その場で開く）
  workId: string | null;
  updatedAt: string;
}

export interface Hit {
  doc: SearchDoc;
  snippet: { before: string; match: string; after: string };
}

/** 1文字ずつ揃える（位置を元の文に戻せるように、1文字→何文字になったかを覚える） */
function normChar(c: string): string {
  let n = c.normalize('NFKC').toLowerCase();
  n = n.replace(/[ァ-ヶ]/g, (k) => String.fromCharCode(k.charCodeAt(0) - 0x60));
  return n;
}
export function normalize(s: string): string {
  let out = '';
  for (const c of s) out += normChar(c);
  return out;
}
function normalizeWithMap(s: string): { n: string; map: number[] } {
  let n = '';
  const map: number[] = []; // 揃えた文の位置 → 元の文の位置
  let i = 0;
  for (const c of s) {
    const nc = normChar(c);
    for (let k = 0; k < nc.length; k++) map.push(i);
    n += nc;
    i += c.length;
  }
  map.push(i);
  return { n, map };
}

export function terms(q: string): string[] {
  return normalize(q)
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

export function searchDocs(docs: SearchDoc[], query: string, opts: { workId?: string; group?: string; limit?: number } = {}): Hit[] {
  const ts = terms(query);
  if (!ts.length) return [];
  const types = TYPE_GROUPS.find((g) => g.key === opts.group)?.types ?? [];
  const hits: Hit[] = [];
  for (const doc of docs) {
    if (opts.workId && doc.workId !== opts.workId) continue;
    if (types.length && !types.includes(doc.type)) continue;
    const all = normalize(`${doc.title}\n${doc.where}\n${doc.text}`);
    if (!ts.every((t) => all.includes(t))) continue;
    // 前後の文：本文の中で最初に見つかった言葉のまわり（本文に無ければ本文の始め）
    const body = doc.text;
    const { n, map } = normalizeWithMap(body);
    let pos = -1;
    let len = 0;
    for (const t of ts) {
      const p = n.indexOf(t);
      if (p >= 0 && (pos < 0 || p < pos)) {
        pos = p;
        len = t.length;
      }
    }
    let snippet = { before: '', match: '', after: body.slice(0, 80) + (body.length > 80 ? '…' : '') };
    if (pos >= 0) {
      const s = map[pos];
      const e = map[pos + len];
      const from = Math.max(0, s - 30);
      snippet = { before: (from > 0 ? '…' : '') + body.slice(from, s), match: body.slice(s, e), after: body.slice(e, e + 60) + (e + 60 < body.length ? '…' : '') };
    }
    const flat = (x: string) => x.replace(/\s+/g, ' ');
    hits.push({ doc, snippet: { before: flat(snippet.before), match: flat(snippet.match), after: flat(snippet.after) } });
  }
  hits.sort((a, b) => ORDER.indexOf(a.doc.type) - ORDER.indexOf(b.doc.type) || b.doc.updatedAt.localeCompare(a.doc.updatedAt));
  return opts.limit ? hits.slice(0, opts.limit) : hits;
}

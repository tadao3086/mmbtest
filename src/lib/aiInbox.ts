// サーバー（直接連携）の受信箱の1件を、アプリの受信箱に入れる文にする（見出しつき。振り分けは今までどおりアプリで確かめる）
export interface ServerInboxItem {
  id: string;
  ai: string;
  work_id: string;
  kind: string;
  episode_id: string | null;
  page: number | null;
  title: string;
  body: string;
  base_version_id: string | null;
  created_at: string;
}

const clean = (s: string) => s.replace(/[\r\n]+/g, ' ').trim();

export function serverItemToText(x: ServerInboxItem): string {
  const lines = ['---', 'schemaVersion: 1', `workId: ${clean(x.work_id)}`];
  if (x.episode_id) lines.push(`episodeId: ${clean(x.episode_id)}`);
  if (x.page) lines.push(`page: ${Number(x.page)}`);
  lines.push(`kind: ${clean(x.kind)}`);
  if (x.base_version_id) lines.push(`baseVersionId: ${clean(x.base_version_id)}`);
  if (x.title.trim()) lines.push(`title: ${clean(x.title).slice(0, 100)}`);
  lines.push(`sourceAI: ${clean(x.ai)}`, '---');
  // 本文の中の「---」で始まる行が見出しと取り違えられないよう、先頭に空白を入れる
  return lines.join('\n') + '\n' + x.body.replace(/^---/gm, ' ---');
}

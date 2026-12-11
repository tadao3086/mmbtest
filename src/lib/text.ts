// 文の扱い（画面に依らない）
/** 段落に分ける（空行で区切る。空行が無ければ行ごと） */
export function paragraphs(text: string): string[] {
  const t = text.replace(/\r\n/g, '\n').trim();
  if (!t) return [];
  const byBlank = t.split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean);
  return byBlank.length > 1 ? byBlank : t.split('\n').map((x) => x.trim()).filter(Boolean);
}


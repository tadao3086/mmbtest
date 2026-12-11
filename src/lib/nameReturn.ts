// MANGA BLOCKINGから「MANGA MASTER BASE へ送るファイル」（format mmb-name-return）を読む。
// 中身：全ページの「ページ全体の画像ネームPNG（data URL）」と「ChatGPTに貼る文章」。
// ここでは読むだけ（画面にもデータベースにも依らない）。取り込みは db/nameImport.ts。
export const RETURN_FORMAT = 'mmb-name-return';
const MAX_PAGE_IMAGE = 20 * 1024 * 1024;

export interface ReturnPage {
  page: number;
  image: Blob;
  text: string;
}
export interface ReturnFile {
  projectName: string;
  appVersion: string;
  pages: ReturnPage[];
}

function dataUrlToBlob(u: string): Blob | null {
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(u);
  if (!m) return null;
  const bin = atob(m[2].replace(/\s+/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: m[1] });
}

export function parseReturnFile(text: string): ReturnFile {
  let raw: any;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('ファイルの形が正しくありません（JSON ではありません）。');
  }
  if (raw?.format !== RETURN_FORMAT) {
    if (raw?.app === 'manga-name-tool' && raw?.project) throw new Error('これはMANGA BLOCKINGの「バックアップ（作品ファイル）」です。書き出し画面の「MANGA MASTER BASE へ送るファイルを作る」で作ったファイルを選んでください。');
    throw new Error('MANGA BLOCKINGの「MANGA MASTER BASE へ送るファイル」ではありません。');
  }
  if (raw.version !== 1) throw new Error('このファイルは新しい形式です。MANGA MASTER BASE を新しい版にしてから取り込んでください。');
  if (!Array.isArray(raw.pages) || raw.pages.length === 0) throw new Error('ページが入っていません。');
  const pages: ReturnPage[] = [];
  const seen = new Set<number>();
  for (const p of raw.pages) {
    const no = Number(p?.page);
    if (!Number.isInteger(no) || no < 1) throw new Error('ページ番号が正しくありません。');
    if (seen.has(no)) throw new Error(`${no}ページが2回入っています。`);
    seen.add(no);
    const image = typeof p.image === 'string' ? dataUrlToBlob(p.image) : null;
    if (!image) throw new Error(`${no}ページの画像が読めません。`);
    if (image.size > MAX_PAGE_IMAGE) throw new Error(`${no}ページの画像が大きすぎます（20MBまで）。`);
    pages.push({ page: no, image, text: typeof p.text === 'string' ? p.text : '' });
  }
  return { projectName: String(raw.project?.name ?? ''), appVersion: String(raw.appVersion ?? ''), pages: pages.sort((a, b) => a.page - b.page) };
}

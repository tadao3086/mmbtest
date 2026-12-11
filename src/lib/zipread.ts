// ZIPから必要なファイルだけを読む（全体をメモリに載せない。画像の多い大きなZIPでもiPhoneで読めるように）
// 対応：無圧縮（0）と Deflate（8）。追加のパッケージは使わず、ブラウザ標準の DecompressionStream を使う。

export class ZipError extends Error {}

export interface Entry {
  name: string;
  method: number;
  compressedSize: number;
  size: number;
  localOffset: number;
}

async function bytes(file: Blob, start: number, end: number): Promise<DataView> {
  return new DataView(await file.slice(start, end).arrayBuffer());
}

/** 中央ディレクトリ（ZIPの目次）を読む */
export async function listEntries(file: Blob): Promise<Entry[]> {
  if (file.size < 22) throw new ZipError('ZIPファイルではありません。');
  const tailLen = Math.min(file.size, 22 + 65535);
  const tail = await bytes(file, file.size - tailLen, file.size);
  let eocd = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) {
    if (tail.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ZipError('ZIPファイルではないか、壊れています。');
  const count = tail.getUint16(eocd + 10, true);
  const cdSize = tail.getUint32(eocd + 12, true);
  const cdOffset = tail.getUint32(eocd + 16, true);
  if (cdOffset === 0xffffffff || count === 0xffff) throw new ZipError('この大きさのZIP（ZIP64）には対応していません。');
  if (cdOffset + cdSize > file.size) throw new ZipError('ZIPファイルが壊れています（途中で切れている可能性があります）。');
  const cd = await bytes(file, cdOffset, cdOffset + cdSize);
  const dec = new TextDecoder();
  const out: Entry[] = [];
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > cd.byteLength || cd.getUint32(p, true) !== 0x02014b50) throw new ZipError('ZIPの目次が壊れています。');
    const method = cd.getUint16(p + 10, true);
    const compressedSize = cd.getUint32(p + 20, true);
    const size = cd.getUint32(p + 24, true);
    const nameLen = cd.getUint16(p + 28, true);
    const extraLen = cd.getUint16(p + 30, true);
    const commentLen = cd.getUint16(p + 32, true);
    const localOffset = cd.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nameLen));
    out.push({ name, method, compressedSize, size, localOffset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

/** 1つのファイルを文字として読む */
export async function readText(file: Blob, entry: Entry, maxBytes: number): Promise<string> {
  if (entry.size > maxBytes) throw new ZipError(`${entry.name} が大きすぎます（${Math.round(maxBytes / 1024 / 1024)}MBまで）。`);
  const lh = await bytes(file, entry.localOffset, entry.localOffset + 30);
  if (lh.getUint32(0, true) !== 0x04034b50) throw new ZipError('ZIPの中身が壊れています。');
  const start = entry.localOffset + 30 + lh.getUint16(26, true) + lh.getUint16(28, true);
  const raw = file.slice(start, start + entry.compressedSize);
  let data: ArrayBuffer;
  if (entry.method === 0) data = await raw.arrayBuffer();
  else if (entry.method === 8) {
    if (typeof DecompressionStream === 'undefined') throw new ZipError('このブラウザはZIPの展開に対応していません。iPhoneのiOSを更新してください。');
    data = await new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer();
  } else throw new ZipError(`対応していない圧縮方式です（${entry.method}）。`);
  if (data.byteLength !== entry.size) throw new ZipError(`${entry.name} を正しく読めませんでした。`);
  return new TextDecoder('utf-8', { fatal: true }).decode(data);
}

/** 1つのファイルを中身のまま（Blob）で取り出す。無圧縮・Deflate の両方に対応 */
export async function readBlob(file: Blob, entry: Entry, type = ''): Promise<Blob> {
  const lh = await bytes(file, entry.localOffset, entry.localOffset + 30);
  if (lh.getUint32(0, true) !== 0x04034b50) throw new ZipError('ZIPの中身が壊れています。');
  const start = entry.localOffset + 30 + lh.getUint16(26, true) + lh.getUint16(28, true);
  const raw = file.slice(start, start + entry.compressedSize);
  if (entry.method === 0) return new Blob([await raw.arrayBuffer()], { type });
  if (entry.method === 8) {
    const buf = await new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer();
    return new Blob([buf], { type });
  }
  throw new ZipError(`対応していない圧縮方式です（${entry.method}）。`);
}

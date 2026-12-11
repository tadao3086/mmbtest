// 画像は「Blob のまま」ではなく「元のデータ（ArrayBuffer）＋種類」で端末に保存する。
// iPhone の Safari（ホーム画面のアプリ）では、IndexedDB に保存した Blob が、あとで読めなくなる（画像が「?」になる）ことがあるため。
// 表示するときは、その場で Blob に戻す（作った Blob は使い回す）。
export interface StoredImage {
  type: string;
  size: number;
  bytes: ArrayBuffer;
}

export function isStoredImage(v: unknown): v is StoredImage {
  return !!v && typeof v === 'object' && (v as StoredImage).bytes instanceof ArrayBuffer && typeof (v as StoredImage).type === 'string';
}

export async function toStoredImage(b: Blob): Promise<StoredImage> {
  const bytes = await b.arrayBuffer();
  return { type: b.type || 'image/png', size: bytes.byteLength, bytes };
}

const cache = new WeakMap<ArrayBuffer, Blob>();
export function imageBlob(img: StoredImage | Blob): Blob {
  if (img instanceof Blob) return img;
  let b = cache.get(img.bytes);
  if (!b) {
    b = new Blob([img.bytes], { type: img.type });
    cache.set(img.bytes, b);
  }
  return b;
}

// 完成原稿の絵を、iPhoneの中で縮めてから保存するための処理（画面で使う。サーバーには送らない）。
// ChatGPT などの絵は1枚が数MBあるので、見比べに十分な大きさ・画質の JPEG にする。
// 縮められなかったとき（古い端末・壊れた画像など）は、元の画像をそのまま使う。

/** 長い辺を何pxまでにするか。マンガ1ページを拡大してセリフが読める大きさ */
export const SHRINK_MAX_SIDE = 2400;
/** JPEG の画質（0〜1） */
export const SHRINK_QUALITY = 0.85;

export interface ShrinkResult {
  blob: Blob;
  shrunk: boolean; // 縮めたか（false＝元のまま）
  width: number;
  height: number;
}

/** 縮めたあとの大きさ（長い辺を maxSide に合わせる。小さい絵は大きくしない） */
export function fitSize(width: number, height: number, maxSide = SHRINK_MAX_SIDE): { width: number; height: number } {
  const long = Math.max(width, height);
  if (long <= maxSide) return { width, height };
  const r = maxSide / long;
  return { width: Math.max(1, Math.round(width * r)), height: Math.max(1, Math.round(height * r)) };
}

export async function shrinkImage(file: Blob, maxSide = SHRINK_MAX_SIDE, quality = SHRINK_QUALITY): Promise<ShrinkResult> {
  let bmp: ImageBitmap | null = null;
  try {
    bmp = await createImageBitmap(file);
    const { width, height } = fitSize(bmp.width, bmp.height, maxSide);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return { blob: file, shrunk: false, width: bmp.width, height: bmp.height };
    // 透明な部分は白にする（JPEG は透明を持てず、黒くなるのを防ぐ）
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, 0, 0, width, height);
    const out = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', quality));
    // 縮めても小さくならないなら、元のまま使う
    if (!out || out.size >= file.size) return { blob: file, shrunk: false, width: bmp.width, height: bmp.height };
    return { blob: out, shrunk: true, width, height };
  } catch {
    return { blob: file, shrunk: false, width: 0, height: 0 };
  } finally {
    bmp?.close();
  }
}

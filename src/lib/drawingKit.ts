// 作画用に書き出す文章の組み立て（画面に依存しない。テストでも使う）
import { stripReplyHeaders } from './intake';

/**
 * 標準の作画指示文。作品の作画指示文も、MANGA BLOCKINGの「ChatGPTに貼る文章」も無いときに使う。
 * MANGA BLOCKINGの共通作画指示文と同じ考え方（画像ネームどおりの構図・参照画像の画風・白黒の完成原稿・セリフはテキストネームから）。
 */
export const STANDARD_DRAWING_GUIDE = [
  '添付資料を使い、マンガの完成原稿を1ページ描いてください。日本の漫画の読み順（右上から左下、各段は右から左）に沿って描きます。',
  '添付の「画像ネーム」は下描きの設計図です。設計図のまま描き直すのではなく、完成した漫画のページとして描き込んでください。',
  'コマ割り、人物・吹き出しの配置、構図は「画像ネーム」を優先してください。',
  '【画風】絵柄・線のタッチ・顔立ち・頭身は、添付の「キャラクター参照画像」のイラストの画風に合わせてください。写実的な絵柄や、別の画風にしないでください。',
  '【仕上げ】白黒の漫画原稿として仕上げてください（墨のペン線、ベタ、スクリーントーン、必要な背景の描き込み）。参照画像がカラーでも、仕上がりは白黒にしてください。',
  '【キャラの見た目】髪の色と形、耳、服などは参照画像のとおりに描いてください。名前から見た目・年齢・性別を想像しないでください。',
  'キャラクターの容姿・髪型・基本衣装は「キャラクター参照画像」を優先し、セリフ、感情、表情、行動の詳細、効果音、集中線などの演出は「テキストネーム」に従ってください。',
  '吹き出しに入れるセリフはテキストネームから選び、縦書きで入れてください。テキストネームにない文字や、名前・説明の文字は描き込まないでください。',
].join('\n');

/** ChatGPT などに「画像ネームを作らせる」ためのプロンプトか（作画＝完成原稿の指示には使えない） */
export function isNamePrompt(text: string): boolean {
  if (/補助情報シート/.test(text)) return false; // MANGA BLOCKINGの「ChatGPTに貼る文章」は作画の指示
  return /画像ネーム/.test(text) && /(生成してください|設計図|完成漫画ではなく|吹き出しの中は空白|吹き出しの中は空欄)/.test(text);
}

export type InstructionFrom = 'page' | 'work' | 'standard';

/**
 * AIへの指示文はどれを使うか。
 * 1. そのページで採用した画像ネームの文章（MANGA BLOCKINGの「ChatGPTに貼る文章」＝共通作画指示文＋補助情報シート）
 *    ただし「画像ネームを作るためのプロンプト」なら作画には使わない（使うと、もう一度画像ネームが描かれてしまう）
 * 2. 作品の作画指示文（予備）
 * 3. 標準の作画指示文
 */
export function pickInstructions(imageNameText: string, workGuide: string): { text: string; from: InstructionFrom; skippedNamePrompt: boolean } {
  const page = stripReplyHeaders(imageNameText).trim();
  const skipped = !!page && isNamePrompt(page);
  if (page && !skipped) return { text: page, from: 'page', skippedNamePrompt: false };
  if (workGuide.trim()) return { text: workGuide.trim(), from: 'work', skippedNamePrompt: skipped };
  return { text: STANDARD_DRAWING_GUIDE, from: 'standard', skippedNamePrompt: skipped };
}

/** 作画用に書き出す文章：AIへの指示文 → テキストネーム（MANGA BLOCKINGと同じ順。画像は別に添付）。返事の見出しは外す。
 * left：今回の書き出しから外したもの（指示文が外したものを前提にしていても、AIが迷わないように一言添える） */
export function buildDrawingText(
  epNo: number,
  page: number,
  guide: string,
  textname: string,
  hasImage: boolean,
  left: { textname?: boolean; image?: boolean } = {},
  refs: { memo: string }[] = [],
): string {
  const tn = stripReplyHeaders(textname).trim();
  return [
    guide,
    tn && `【テキストネーム】第${epNo}話 ${page}ページ\n${tn}`,
    hasImage && '※画像ネームの画像を添付しています。コマ割り・人物の配置はこの画像どおりにしてください。',
    left.image && '※今回は画像ネームの画像を添付していません。コマ割り・人物の配置・構図は、テキストネームの指示から決めてください。',
    left.textname && '※今回はテキストネームを付けていません。吹き出しは空白のままにし、文字は描き込まないでください。',
    refs.length > 0 &&
      [
        `※参考画像を${refs.length}枚添付しています（ファイル名が「参考」で始まる画像）。図解や資料は、参考画像のとおり正確に描いてください。`,
        ...refs.map((r, i) => (r.memo.trim() ? `・参考${i + 1}：${r.memo.trim()}` : '')).filter(Boolean),
      ].join('\n'),
  ]
    .filter(Boolean)
    .join('\n\n');
}

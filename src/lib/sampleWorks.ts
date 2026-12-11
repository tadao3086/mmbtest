// ============================================================
// 3アプリ共通のサンプル作品（0.45.0。CHARACTER BASE 1.6.0・MANGA BLOCKING と同じ作品・キャラ）
//  A「空とぶ配達便（サンプル）」第1話「正午の速達便」4ページ：ソラ（見習い配達員）・ジン（速達便のエース）
//  B「てんてこ舞い（サンプル）」第1話 1ページ：ナツ（いつも忙しい）・ハル（ツッコミ）
// キャラは見た目の特徴を決めない「顔無し」。ストーリーとテキストネームを正式版（採用済み）として入れる。
// 作品に isSample を付け、「サンプルを消す」で作品ごと（話・案・正式版・採用の記録も）まとめて消す。
// ============================================================
import { db, now } from '../db/db';
import { createEpisode, setProposalStatus, addProposal } from '../db/manga';
import { createWork, updateWork } from '../db/repo';
import type { Work } from '../db/types';

const AI = 'サンプル';

interface SampleWork {
  title: string;
  theme: string;
  episode: { title: string; pages: string[]; story: string };
}

export const SAMPLE_WORKS: SampleWork[] = [
  {
    title: '空とぶ配達便（サンプル）',
    theme: '速さだけでなく、道を知ることの大切さ',
    episode: {
      title: '正午の速達便',
      story: [
        '空飛ぶ自転車で荷物を届ける町。見習い配達員のソラは、「時計台のおばあさんへ、正午までに」という速達を受けて飛び立つ。',
        '空で追いついてきたのは、速達便のエース・ジン。「その荷物、俺なら5分で届く」と勝負を持ちかけられ、2人は同時に加速する。',
        '行く手には雷雲。ジンは最短ルートで雲を突っ切り、雷が苦手なソラは、集めてきた地図を思い出して風の通り道の裏道へ回る。',
        '正午の鐘と同時に、先に時計台へ着いたのはソラ。ずぶぬれで遅れてきたジンは「道を知ってるやつが速い、か」とつぶやき、少しだけ笑う。（架空のサンプルです）',
      ].join('\n\n'),
      pages: [
        [
          '■1コマ目（いちばん上の横長のコマ）',
          '絵：朝の空と町を見下ろす。空を走る自転車が小さく見える。',
          'ナレーション「空飛ぶ自転車の配達便がある町。」',
          '',
          '■2コマ目',
          '絵：配達所の前。ソラが自転車にまたがり、荷物を受け取る。',
          'ナレーション「時計台のおばあさんへ。正午までの速達。」',
          'ソラ「まかせて、ぜったい間に合わせるから！」',
          '',
          '■3コマ目（大きめ）',
          '絵：ソラが空へ飛び立つ。下から見上げる角度（あおり）。',
          'ソラ「お届けものでーす！」',
        ].join('\n'),
        [
          '■1コマ目',
          '絵：空を走るソラ。横にジンがすっと並ぶ。',
          'ジン「その荷物、俺なら5分で届く。」',
          '',
          '■2コマ目',
          '絵：ソラがむっとしてジンを見る。',
          'ソラ「なにそれ、勝負ってこと？」',
          '',
          '■3コマ目',
          '絵：ジンは前を向いたまま。',
          'ジン「最速以外に意味はない。」',
          '',
          '■4コマ目（いちばん下の横長のコマ）',
          '絵：2人が同時に加速する。',
          'ソラ「負けないよっ！」',
        ].join('\n'),
        [
          '■1コマ目（いちばん上の横長のコマ）',
          '絵：行く手に黒い雷雲。',
          '効果音：ゴロゴロ…',
          '',
          '■2コマ目',
          '絵：ジンが迷わず雲の中へ突っこむ。',
          'ジン「突っ切る。」',
          '',
          '■3コマ目',
          '絵：ソラが急ブレーキ。肩をすくめてひるむ。',
          'ソラ「か、雷はムリ…」',
          '',
          '■4コマ目',
          '絵：ソラが地図を思い出し、横の道へ大きく曲がる。',
          'ソラ「そうだ、風の通り道！」',
        ].join('\n'),
        [
          '■1コマ目（いちばん上の横長のコマ）',
          '絵：時計台。ソラが荷物を差し出す。',
          '効果音：ゴーン（正午の鐘）',
          'ソラ「お届けものでーす！」',
          '',
          '■2コマ目',
          '絵：ずぶぬれのジンが遅れて到着する。',
          'ジン「……道を知ってるやつが速い、か。」',
          '',
          '■3コマ目（いちばん下の横長のコマ）',
          '絵：ソラが笑ってジンに手を振る。ジンは少しだけ笑う。',
          'ソラ「次も負けないよ！」',
        ].join('\n'),
      ],
    },
  },
  {
    title: 'てんてこ舞い（サンプル）',
    theme: '言葉の聞き違いで笑える、1ページの会話ギャグ',
    episode: {
      title: '朝から',
      story:
        '忙しそうに現れたナツが「今日は朝からてんてこ舞いでして」とこぼす。予定でびっしりのスマホを見せられたハルは、なぜか舞台で舞うナツを思い浮かべ、「いつから、踊り子になったんですか⁉︎」とツッコむ。（架空のサンプルです）',
      pages: [
        [
          '■1コマ目（いちばん上の横長のコマ）',
          '絵：机でパソコンに向かうハル。ナツが頭をかきながらやって来る。',
          'ナツ「いやぁ、今日は朝から」',
          'ナツ「てんてこ舞いでして💦」',
          '',
          '■2コマ目（中の左・スマホのアップ）',
          '絵：ナツのスマホ。画面には予定がびっしり。',
          'ナツ「ほら、これ見てくださいよ」',
          '',
          '■3コマ目（中の右）',
          '絵：ナツがハルにスマホを見せる。',
          'ナツ「朝から5件もですよ…」',
          '',
          '■4コマ目（横長・吹き出しなし）',
          '絵：ハルの想像。舞台で扇を持って華やかに舞うナツ。',
          '',
          '■5コマ目（いちばん下の横長のコマ）',
          '絵：ハルがナツを指さして驚く。',
          'ハル「いつから、踊り子になったんですか⁉︎」',
          'ナツ「そっちの“舞い”じゃないです！」',
        ].join('\n'),
      ],
    },
  },
];

/** サンプル作品が入っているか */
export async function hasSampleWorks(): Promise<boolean> {
  return ((await (await db()).getAll('works')) as Work[]).some((w) => w.isSample);
}

/** サンプル作品2つを入れる（すでにあれば入れない）。入れた作品の数を返す */
export async function addSampleWorks(): Promise<number> {
  if (await hasSampleWorks()) return 0;
  for (const s of SAMPLE_WORKS) {
    const w = await createWork(s.title);
    await updateWork(w.id, { theme: s.theme, status: 'active' });
    const cur = (await (await db()).get('works', w.id)) as Work;
    await (await db()).put('works', { ...cur, isSample: true, updatedAt: now() });
    const ep = await createEpisode(w.id, { title: s.episode.title, pageCount: s.episode.pages.length, number: 1 });
    const story = await addProposal(ep.id, { kind: 'story', page: null, ai: AI, content: s.episode.story, memo: '架空のサンプルです' });
    await setProposalStatus(story.id, 'adopted');
    for (let i = 0; i < s.episode.pages.length; i++) {
      const tn = await addProposal(ep.id, { kind: 'textname', page: i + 1, ai: AI, content: s.episode.pages[i], memo: '架空のサンプルです' });
      await setProposalStatus(tn.id, 'adopted');
    }
  }
  return SAMPLE_WORKS.length;
}

/** サンプル作品を、話・案・正式版・採用の記録などごとまとめて消す（ごみ箱を通さない）。消した作品の数を返す */
export async function removeSampleWorks(): Promise<number> {
  const d = await db();
  const works = ((await d.getAll('works')) as Work[]).filter((w) => w.isSample);
  if (!works.length) return 0;
  const workIds = new Set(works.map((w) => w.id));
  const stores = ['episodes', 'candidates', 'adoptions', 'chapters', 'manuscripts', 'charRefs', 'pageRefs', 'aiPermissions', 'foreshadows', 'timeline', 'sources', 'decisions', 'rules', 'memories', 'requests'] as const;
  const tx = d.transaction(['works', ...stores], 'readwrite');
  const epIds = new Set(((await tx.objectStore('episodes').getAll()) as { id: string; workId: string }[]).filter((e) => workIds.has(e.workId)).map((e) => e.id));
  for (const name of stores) {
    const st = tx.objectStore(name);
    for (const r of (await st.getAll()) as { id: string; workId?: string; episodeId?: string }[]) {
      if ((r.workId && workIds.has(r.workId)) || (r.episodeId && epIds.has(r.episodeId))) await st.delete(r.id);
    }
  }
  for (const id of workIds) await tx.objectStore('works').delete(id);
  await tx.done;
  return works.length;
}

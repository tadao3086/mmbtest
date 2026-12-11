import type { StoredImage } from '../lib/storedImage';
// 保存データの形。形を変えたら DATA_FORMAT_VERSION を上げ、古いデータを読み替えて消えないようにする。
export const DATA_FORMAT_VERSION = 12; // v12：ページごとの作画用の参考画像（pageRefs、1ページ10枚まで） / v2：話と案 / v3：作品の設計・章 / v4：正式版（manuscripts）・正式版の印（話の official）・公開済み（話の published） / v5：部分採用の記録（原稿版の baseManuscriptId・mergedFrom・partialProposalIds） / v6：決定事項の種類・理由・出典・履歴、受信箱の不採用リストと決定事項への登録日時 / v7：制作ルール（rules）・制作記憶（memories） / v8：制作依頼（requests）、案の依頼ID・参照版 / v9：完成原稿（案の種類 finalart。画像つき・ページごと3枚まで、正式版の原稿は作らない） / v10：作品の作画指示文（drawingGuide） / v11：案の画像は Blob ではなく元のデータ（StoredImage）で保存（iPhone で画像が「?」になる対策。古い Blob は起動時に移し替え）。どれも無くても読める

/** すべての記録に共通する項目。id は固有ID（名前ではなくIDで参照する） */
export interface Base {
  id: string;
  createdAt: string;
  updatedAt: string;
}

export type WorkStatus = 'idea' | 'active' | 'paused' | 'done';
export const WORK_STATUS_LABEL: Record<WorkStatus, string> = {
  idea: '構想中',
  active: '制作中',
  paused: '休止中',
  done: '完結',
};

/** 作品（第1段階は名前・状態・次の作業のみ。テーマ・方向性などは第2段階で追加） */
export interface Work extends Base {
  title: string;
  status: WorkStatus;
  nextAction: string;
  theme?: string; // テーマ
  direction?: string; // 方向性
  longPlan?: string; // 長期構成
  drawingGuide?: string; // 作画指示文（ChatGPT などで清書するときに毎回付ける文。作品ごと）
  isSample?: boolean; // 3アプリ共通のサンプル作品（0.45.0〜）。「サンプルを消す」でまとめて消す
}

/** 章（任意）。削除しても話は消えず「章なし」に並ぶ */
export interface Chapter extends Base {
  workId: string;
  title: string;
  order: number;
}

/** 話 */
export interface Episode extends Base {
  workId: string;
  number: number; // 第何話
  title: string;
  pageCount: number;
  chapterId?: string | null; // 章（任意）
  synopsis?: string; // ひとことあらすじ（物語の流れの画面に並ぶ。2〜3行）
  climax?: boolean; // 山場の話
  flowImage?: StoredImage; // 物語の流れ「絵で見る」に出す、この話を表す1枚（任意）
  /** 正式版の印：枠（slotKey）→ いまの正式版（原稿版のID）。原稿の履歴とは分けて持つ */
  official?: Record<string, string>;
  /** 公開済み：公開した日時と、その時点の正式版（枠 → 原稿版のID）。公開後に直すと改稿として新しい版になる */
  published?: { at: string; versions: Record<string, string> } | null;
}

/** 正式版の原稿（版の履歴）。消さずに積み上げる */
export type ManuscriptReason = 'adopt' | 'edit' | 'restore' | 'revise' | 'merge';
export const REASON_LABEL: Record<ManuscriptReason, string> = { adopt: '採用', edit: '手直し', restore: '前の版に戻した', revise: '改稿（公開後の手直し）', merge: '部分採用（まとめ直し）' };
/** 部分採用で使った案と行 */
export interface MergedFrom {
  proposalId: string;
  ai: string;
  lines: string[]; // 選んだ行・段落（選んだときの文のまま）
}
export interface Manuscript extends Base {
  workId: string;
  episodeId: string;
  kind: ProposalKind;
  page: number | null;
  no: number; // 第何版（枠ごとに1から）
  content: string;
  reason: ManuscriptReason;
  sourceProposalId: string | null; // 元になった案（出典）
  sourceAi: string | null;
  restoredFromNo?: number; // どの版から戻したか
  baseManuscriptId?: string | null; // 部分採用：元にした正式版（無ければ案や白紙から）
  mergedFrom?: MergedFrom[]; // 部分採用：どの案のどの行を使ったか
  partialProposalIds?: string[]; // 一部を使った案（この版が正式版のあいだ「一部採用」と表示）。手直しの版にも引き継ぐ
}

/** 案の種類：ストーリーは話ごと、テキストネーム・画像ネーム・完成原稿はページごと */
export type ProposalKind = TextKind | 'finalart';
/** 文章で頼める種類（制作ルール・制作依頼に使う。完成原稿はAIに文章で頼むものではないので入れない） */
export type TextKind = 'story' | 'textname' | 'imagename';
export const KIND_LABEL: Record<ProposalKind, string> = { story: 'ストーリー', textname: 'テキストネーム', imagename: '画像ネーム', finalart: '完成原稿' };
/** 完成原稿（作画後の完成した絵）は1ページにつき何枚まで残せるか（2026-12-04 本人決定） */
export const MAX_FINALART_PER_PAGE = 3;
/** 文章の正式版（原稿の版）を作る種類か。完成原稿は画像そのものが成果物なので、採用しても文章の版は作らない */
export const hasTextVersions = (kind: ProposalKind) => kind !== 'finalart';

export type ProposalStatus = 'considering' | 'adopted' | 'rejected';
export const PSTATUS_LABEL: Record<ProposalStatus, string> = { considering: '検討中', adopted: '採用', rejected: '不採用' };

export const AI_LIST = ['ChatGPT', 'Claude', 'Gemini', 'Codex', 'Claude Code', '自分'] as const;
export const AI_SHORT: Record<string, string> = { ChatGPT: 'GPT', Claude: 'Claude', Gemini: 'Gemini', Codex: 'Codex', 'Claude Code': 'CC', 自分: '自分', 'MANGA BLOCKING': 'M.BLOCKING', 漫画制作支援ツール: 'M.BLOCKING' };

/** AIなどから来た案。原文はそのまま残す（出典） */
export interface Proposal extends Base {
  workId: string;
  episodeId: string;
  kind: ProposalKind;
  page: number | null; // ストーリーは null
  ai: string; // 依頼先（AI_LIST か自由入力）
  content: string; // 本文（画像ネームは画像生成に使ったプロンプト、完成原稿は空でよい）
  image?: StoredImage; // 画像ネームの生成画像（任意）／完成原稿の絵（必須）。Blob ではなく元のデータで保存（iPhone 対策）
  imageLost?: boolean; // 前の形式で保存した画像が、端末の中で読めなくなっていた（もう一度登録してもらう）
  memo: string;
  status: ProposalStatus;
  adoptedAt?: string;
  requestId?: string | null; // どの制作依頼への返事か（受信箱の見出しから）
  baseVersionId?: string | null; // AIが見て書いた正式版（参照版）
}

/** 採用の記録（いつ、どの案を、どこに採用したか。前の採用案も残す） */
export interface Adoption {
  id: string;
  episodeId: string;
  kind: ProposalKind;
  page: number | null;
  proposalId: string;
  previousId: string | null;
  at: string;
}

/**
 * キャラクター参照：作品（または話）に、CHARACTER BASE のキャラを「安定したID」で結ぶ。
 * 名前は表示のたびに最新の写しから引く。CHARACTER BASE 側で消えても、ここは消さない（連鎖削除しない）。
 */
export interface CharRef extends Base {
  workId: string;
  episodeId: string | null; // null＝作品の登場キャラ、値あり＝その話に出るキャラ
  characterId: string; // CHARACTER BASE のキャラID
  variantId: string | null; // 派生デザイン（任意）
  worldId: string | null; // 世界線（任意）
  role: string; // 役どころ（主人公・脇役など）
  note: string;
  nameAtLink: string; // 結んだときの名前（元が見つからないときの表示用）
  snapshotExportedAt: string; // 結んだときに参照していた写しの日時（どの版を見たか）
}

/** 伏線 */
export type ForeshadowStatus = 'planned' | 'planted' | 'resolved' | 'dropped';
export const FORESHADOW_STATUS_LABEL: Record<ForeshadowStatus, string> = { planned: '予定', planted: '張った', resolved: '回収済み', dropped: 'やめた' };
export interface Foreshadow extends Base {
  workId: string;
  title: string;
  detail: string;
  status: ForeshadowStatus;
  plantedEpisodeId: string | null; // 張った（張る）話
  plantedPage: number | null;
  resolveEpisodeId: string | null; // 回収する（した）話
  resolvePage: number | null;
  characterIds: string[]; // 関係するキャラ（CHARACTER BASE のID）
}

/** 時系列の出来事（作中の時間の順） */
export interface TimelineEvent extends Base {
  workId: string;
  order: number; // 作中の順番（小さいほど前）
  when: string; // 作中の時（例：4月・入学式の朝）
  title: string;
  detail: string;
  episodeIds: string[]; // 描かれる話
  characterIds: string[];
}

/** 受信箱に届いたもの（AIの出力1件）。原文はそのまま残す。登録しても「検討中の案」になるだけ */
export type InboxStatus = 'pending' | 'filed' | 'archived' | 'dismissed';
export const INBOX_STATUS_LABEL: Record<InboxStatus, string> = { pending: '確認待ち', filed: '案として登録済み', archived: '資料として保管', dismissed: '片付け済み' };
/** namedraft：画像ネームの下書き（設計メモ・1話分。MANGA BLOCKING用のファイルにして使う） */
export type InboxKind = ProposalKind | 'other' | 'namedraft';
export interface InboxItem extends Base {
  origin: 'inbox';
  raw: string; // 届いた原文（見出しも含めてそのまま）
  body: string; // 見出しを除いた本文
  fileName: string | null;
  sourceAi: string;
  title: string;
  workId?: string; // 振り分け先（決まっていなければ無し）
  episodeId?: string;
  page: number | null;
  kind: InboxKind | null;
  how: 'id' | 'name' | 'manual' | 'none'; // 振り分け先をどう決めたか
  problems: string[]; // 確認が必要な点
  declared: Record<string, string>; // 原文に書かれていた見出し（作品名・話数など）
  decisions: string[];
  openQuestions: string[];
  nextActions: string[];
  status: InboxStatus;
  filedProposalId: string | null;
  rejectedList?: string[]; // 本文の「不採用」の箇条書き（無くても読める）
  decisionsFiledAt?: string | null; // 決定事項に登録した日時
  memo?: string; // 資料庫でのひとことメモ（無くても読める）
  organized?: boolean; // 資料庫で「整理済み」にしたか（無ければ未整理）
}

/** 削除の一時保管。完全削除は本人の確認後のみ */
export interface TrashItem {
  id: string; // 元の記録のID
  store: StoreName;
  label: string;
  deletedAt: string;
  record: unknown;
}

/** 決定事項：決定・未決・不採用・次の作業（済み）。状態を変えると履歴に残る。ホームの「未解決事項」は open を数える */
export type DecisionStatus = 'decided' | 'open' | 'rejected' | 'next' | 'done';
export const DECISION_LABEL: Record<DecisionStatus, string> = { decided: '決定', open: '未決', rejected: '不採用', next: '次の作業', done: '済み' };
export interface DecisionHistory {
  at: string;
  from: DecisionStatus | null; // null＝登録したとき
  to: DecisionStatus;
  note?: string; // 理由・「内容を直した」など
}
export interface Decision extends Base {
  workId: string;
  status: DecisionStatus;
  text: string;
  reason?: string; // 理由
  episodeId?: string | null; // 関係する話（任意）
  source?: { inboxId?: string; ai?: string; title?: string } | null; // 出典（受信箱の原文など。無ければ手で追加）
  history?: DecisionHistory[];
}

/** 制作ルール（任意。無くても全部使える）。共通（全作品）か作品ごと × 全部の依頼か頼む内容ごと */
export type RulePurpose = 'all' | TextKind;
export const RULE_PURPOSE_LABEL: Record<RulePurpose, string> = { all: 'すべての依頼', story: 'ストーリーを頼むとき', textname: 'テキストネームを頼むとき', imagename: '画像ネームのプロンプトを頼むとき' };
export interface Rule extends Base {
  workId: string | null; // null＝全作品に共通
  purpose: RulePurpose;
  title: string; // 項目名（同じ項目名のルールが重なったら、どれを使うか確認する）
  text: string;
  enabled: boolean;
}

/** 制作記憶（作品ごと）：話し合いの要約など。本人が承認したものだけ引き継ぎに使う。直したら承認し直し */
export interface Memory extends Base {
  workId: string;
  title: string;
  text: string;
  episodeId?: string | null;
  approved: boolean;
  approvedAt?: string | null;
  source?: { inboxId?: string; ai?: string; title?: string } | null;
}

/** 制作依頼：AIに何を頼んだか。引き継ぎ資料を組み立て、送った文・参照した版を残す */
export type RequestPurpose = TextKind | 'free' | 'check' | 'namedraft';
export const REQUEST_PURPOSE_LABEL: Record<RequestPurpose, string> = { story: 'ストーリー', textname: 'テキストネーム', imagename: '画像ネームのプロンプト', free: 'そのほか（相談など）', check: '整合性の確認', namedraft: '画像ネームの下書き（1話分）' };
export interface ProductionRequest extends Base {
  workId: string;
  episodeId: string | null;
  page: number | null;
  purpose: RequestPurpose;
  ai: string; // 依頼先
  instruction: string; // 頼むこと
  sections: Record<string, boolean>; // 引き継ぎ資料の項目を入れる／外す（無ければ頼む内容ごとの決まり）
  ruleChoice: Record<string, string>; // 重なったルールの項目 → 使うルールのID（'none'＝どれも使わない）
  editedText: string | null; // 手で直した全文（null＝自動で組み立てたまま）
  status: 'draft' | 'sent';
  sentAt: string | null;
  sentText: string | null; // 送った（コピー・保存した）全文
  refVersions: { slot: string; id: string; no: number }[]; // 引き継ぎに入れた正式版（参照版）
}

/**
 * 保存する表（ストア）の一覧。仕様書のデータ設計案に合わせて最初から全部用意し、
 * 後の段階で表を足すための作り直しを避ける。
 */
export const STORES = [
  'works', // 作品
  'chapters', // 章（任意）
  'episodes', // 話
  'manuscripts', // 原稿版（履歴。正式版ポインタは話の側に持つ）
  'sources', // 原文資料（取り込んだ原文をそのまま保存）
  'candidates', // 候補
  'adoptions', // 採用記録
  'decisions', // 決定事項・未決・不採用
  'memories', // 制作記憶
  'foreshadows', // 伏線
  'timeline', // 時系列イベント
  'requests', // 制作依頼
  'rules', // 制作ルール
  'charSnapshots', // CHARACTER BASE から読み込んだ写し（読み取り専用）
  'charRefs', // キャラクター参照（作品・話 → キャラの安定ID）
  'pageRefs', // ページごとの作画用の参考画像（図解・資料など。ChatGPT に一緒に渡す）
  'aiPermissions', // AI権限
  'trash', // 削除の一時保管
  'meta', // アプリ情報（形式番号など）
] as const;
export type StoreName = (typeof STORES)[number];

export const STORE_LABEL: Record<StoreName, string> = {
  pageRefs: '作画用の参考画像',
  works: '作品',
  chapters: '章',
  episodes: '話',
  manuscripts: '原稿版',
  sources: '原文資料',
  candidates: '案（AIの案）',
  adoptions: '採用記録',
  decisions: '決定事項',
  memories: '制作記憶',
  foreshadows: '伏線',
  timeline: '時系列',
  requests: 'AIへの制作依頼',
  rules: '制作ルール',
  charSnapshots: 'キャラ参照の写し',
  charRefs: 'キャラクター参照',
  aiPermissions: 'AI権限',
  trash: '一時保管',
  meta: 'アプリ情報',
};

/** ページごとの作画用の参考画像（図解・資料・小物の写真など）。完成原稿を描かせるときに一緒に添付する */
export interface PageRef {
  id: string;
  workId: string;
  episodeId: string;
  page: number;
  image: StoredImage;
  memo: string; // 例：「3段目の図はこのとおりに描く」
  createdAt: string;
}

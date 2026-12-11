// 完成原稿（作画後の完成したページの絵）の画面。1ページ3枚まで登録し、見比べて1枚を採用する。
// 絵はこの端末の中にだけ保存する（Claude に見せる作品情報には入らない）。
import { useState } from 'react';
import { MAX_IMAGE_BYTES, addProposal, getEpisode, listAdoptions, listProposals, setProposalStatus, trashProposal, updateProposalMemo } from '../db/manga';
import { getWork } from '../db/repo';
import { getOfficial } from '../db/official';
import { AI_LIST, MAX_FINALART_PER_PAGE, type PageRef, type Proposal } from '../db/types';
import { MAX_PAGE_REFS, addPageRef, deletePageRef, listPageRefs, updatePageRefMemo } from '../db/pageRefs';
import { navigate } from '../lib/router';
import { Card, Confirm, Modal, fmtDate, toast, useAsync } from '../components/ui';
import { aiShort, useObjectUrl } from '../components/slot';
import { shrinkImage } from '../lib/shrink';
import { imageBlob } from '../lib/storedImage';
import { buildDrawingText, pickInstructions } from '../lib/drawingKit';
import { KindTabs } from './SlotView';

const mb = (n: number) => `${(n / 1024 / 1024).toFixed(n < 1024 * 1024 ? 2 : 1)}MB`;

export default function FinalArtView({ episodeId, page }: { episodeId: string; page: number }) {
  const { data, error, reload } = useAsync(async () => {
    const ep = await getEpisode(episodeId);
    if (!ep) return undefined;
    const [all, adoptions, work, text] = await Promise.all([listProposals(episodeId), listAdoptions(episodeId), getWork(ep.workId), getOfficial(episodeId, 'textname', page).catch(() => null)]);
    const mine = all.filter((p) => p.kind === 'finalart' && p.page === page);
    const nameImg = all.find((p) => p.kind === 'imagename' && p.page === page && p.status === 'adopted') ?? null;
    return {
      ep,
      mine,
      adoptions: adoptions.filter((a) => a.kind === 'finalart' && a.page === page),
      kit: { textname: text?.current?.content ?? '', nameImg, guide: work?.drawingGuide?.trim() ?? '' },
    };
  }, [episodeId, page]);
  const [adding, setAdding] = useState(false);
  const [big, setBig] = useState<Proposal | null>(null);
  const [deleting, setDeleting] = useState<Proposal | null>(null);
  const [editingMemo, setEditingMemo] = useState<Proposal | null>(null);

  if (error) return <p className="error">{error}</p>;
  if (data === null) return <p className="muted">読み込み中…</p>;
  if (!data)
    return (
      <div className="empty">
        <p>この話は見つかりません。</p>
        <button className="btn primary" onClick={() => navigate('/works', { replace: true })}>
          作品一覧へ
        </button>
      </div>
    );
  const { ep, mine, adoptions, kit } = data;
  if (page < 1 || page > ep.pageCount) return <p className="error">このページはありません（全{ep.pageCount}ページ）。</p>;
  const sorted = [...mine].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const adopted = sorted.find((p) => p.status === 'adopted') ?? null;
  const full = sorted.length >= MAX_FINALART_PER_PAGE;
  const no = (p: Proposal) => sorted.indexOf(p) + 1;

  const change = async (p: Proposal, adopt: boolean) => {
    try {
      await setProposalStatus(p.id, adopt ? 'adopted' : 'considering');
      toast(adopt ? `${no(p)}枚目を採用しました` : '検討中に戻しました');
      reload();
    } catch (e) {
      toast(String((e as Error).message), 'error');
    }
  };

  return (
    <div className="stack">
      <div className="ep-head">
        <button className="link-btn" onClick={() => navigate(`/episodes/${ep.id}`)}>
          第{ep.number}話に戻る
        </button>
        <h2 className="ep-title">
          第{ep.number}話 {page}ページ <span className="ep-sub">完成原稿</span>
        </h2>
        <div className="pager pager2">
          <button className="btn small" disabled={page <= 1} onClick={() => navigate(`/episodes/${ep.id}/p/${page - 1}/finalart`, { replace: true })}>
            ‹ {page - 1 >= 1 ? `${page - 1}p` : ''}
          </button>
          <button className="btn small" disabled={page >= ep.pageCount} onClick={() => navigate(`/episodes/${ep.id}/p/${page + 1}/finalart`, { replace: true })}>
            {page + 1 <= ep.pageCount ? `${page + 1}p` : ''} ›
          </button>
        </div>
        <KindTabs episodeId={ep.id} page={page} kind="finalart" />
      </div>

      <DrawingKit
        episodeId={ep.id}
        epNo={ep.number}
        page={page}
        textname={kit.textname}
        nameImg={kit.nameImg}
        guide={kit.guide}
        onGoText={() => navigate(`/episodes/${ep.id}/p/${page}/textname`)}
        onGoImage={() => navigate(`/episodes/${ep.id}/p/${page}/imagename`)}
        onGoWork={() => navigate(`/works/${ep.workId}`)}
      />

      <Card title="採用した完成原稿">
        {adopted ? (
          <div className="fa-adopted">
            <ArtImage p={adopted} onOpen={() => setBig(adopted)} />
            <p className="small">
              {no(adopted)}枚目・{adopted.ai}・{fmtDate(adopted.createdAt)}
            </p>
            {adopted.memo && <p className="small prose">{adopted.memo}</p>}
          </div>
        ) : (
          <p className="muted small">まだ採用した絵はありません。下の絵から「採用する」を押すと、ここに出ます。</p>
        )}
      </Card>

      <div className="section-row">
        <h3 className="section-label">
          登録した絵（{sorted.length}/{MAX_FINALART_PER_PAGE}）
        </h3>
      </div>
      <button className="btn primary wide" disabled={full} onClick={() => setAdding(true)}>
        ＋ 完成原稿の絵を登録
      </button>
      {full && <p className="muted small">{MAX_FINALART_PER_PAGE}枚までです。新しく登録するときは、いらない絵を削除してください。</p>}

      {sorted.length === 0 ? (
        <div className="missing muted small fa-empty">まだ絵がありません。ChatGPT などで描いた完成ページの絵を、写真から選んで登録してください。</div>
      ) : (
        <ul className="fa-grid">
          {sorted.map((p) => (
            <li key={p.id} className={p.status === 'adopted' ? 'fa-card prop-adopted' : 'fa-card'}>
              <div className="fa-top">
                <span className="fa-no">{no(p)}枚目</span>
                {p.status === 'adopted' ? <span className="chip chip-adopted">採用</span> : <span className="chip chip-considering">検討中</span>}
              </div>
              <ArtImage p={p} onOpen={() => setBig(p)} />
              <p className="small fa-meta">
                {aiShort(p.ai)}・{fmtDate(p.createdAt)}
              </p>
              {p.memo ? <p className="small fa-memo">{p.memo}</p> : <p className="small muted fa-memo">メモなし</p>}
              <div className="fa-btns">
                {p.status === 'adopted' ? (
                  <button className="btn small" onClick={() => change(p, false)}>
                    検討中に戻す
                  </button>
                ) : (
                  <button className="btn small primary" onClick={() => change(p, true)}>
                    採用する
                  </button>
                )}
                <button className="btn small" onClick={() => setEditingMemo(p)}>
                  メモ
                </button>
                <button className="btn small danger" aria-label={`${no(p)}枚目を削除`} onClick={() => setDeleting(p)}>
                  🗑 削除
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {adoptions.length > 0 && (
        <Card title="採用の履歴">
          <ul className="history">
            {adoptions.map((a) => {
              const p = sorted.find((x) => x.id === a.proposalId);
              return (
                <li key={a.id}>
                  <span className="muted small">{fmtDate(a.at)}</span> {p ? `${no(p)}枚目（${p.ai}）を採用` : '削除した絵を採用'}
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      <p className="muted small">完成原稿の絵はこの端末の中にだけ保存されます（Claude に見せる作品情報には入りません）。大事な絵は設定のバックアップで守れます。</p>

      {adding && (
        <AddArt
          where={`${page}ページ`}
          onClose={() => setAdding(false)}
          onAdd={async (input) => {
            await addProposal(ep.id, { kind: 'finalart', page, ai: input.ai, content: '', image: input.image, memo: input.memo });
            setAdding(false);
            toast('完成原稿を登録しました');
            reload();
          }}
        />
      )}
      {big && (
        <Modal title={`${no(big)}枚目（${big.ai}）`} onClose={() => setBig(null)}>
          <BigArt p={big} />
        </Modal>
      )}
      {editingMemo && (
        <MemoEdit
          p={editingMemo}
          title={`${no(editingMemo)}枚目のメモ`}
          onClose={() => setEditingMemo(null)}
          onSaved={() => (setEditingMemo(null), reload())}
        />
      )}
      {deleting && (
        <Confirm
          title={`${no(deleting)}枚目を削除しますか？`}
          message={<>一時保管に移します。設定の「一時保管」から元に戻せます（そのページが{MAX_FINALART_PER_PAGE}枚のときは戻せません）。</>}
          okLabel="削除する"
          danger
          onClose={() => setDeleting(null)}
          onOk={async () => {
            try {
              await trashProposal(deleting.id);
              toast('一時保管に移しました');
              setDeleting(null);
              reload();
            } catch (e) {
              toast(String((e as Error).message), 'error');
            }
          }}
        />
      )}
    </div>
  );
}

function ArtImage({ p, onOpen }: { p: Proposal; onOpen: () => void }) {
  const url = useObjectUrl(p.image);
  if (!url) return <div className="fa-noimg muted small">{p.imageLost ? '前の版で保存した絵が、この端末では読めなくなっていました。削除して、もう一度登録してください。' : '絵が読めません'}</div>;
  return (
    <button className="img-btn fa-img" onClick={onOpen} aria-label="絵を大きく見る" type="button">
      <img src={url} alt={`完成原稿（${p.ai}）`} loading="lazy" />
    </button>
  );
}

function BigArt({ p }: { p: Proposal }) {
  const url = useObjectUrl(p.image);
  return url ? <img className="big-img" src={url} alt={`完成原稿（${p.ai}）`} /> : null;
}

function MemoEdit({ p, title, onClose, onSaved }: { p: Proposal; title: string; onClose: () => void; onSaved: () => void }) {
  const [memo, setMemo] = useState(p.memo);
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={title} onClose={onClose}>
      <label className="field">
        <span className="field-label">ひとことメモ</span>
        <textarea className="input textarea" rows={3} value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="例：2回目・顔を直した版" />
      </label>
      <div className="row-btns">
        <button className="btn" onClick={onClose}>
          やめる
        </button>
        <button
          className="btn primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await updateProposalMemo(p.id, memo.trim());
              toast('メモを保存しました');
              onSaved();
            } catch (e) {
              toast(String((e as Error).message), 'error');
            } finally {
              setBusy(false);
            }
          }}
        >
          保存する
        </button>
      </div>
    </Modal>
  );
}

function AddArt({ where, onClose, onAdd }: { where: string; onClose: () => void; onAdd: (input: { ai: string; image: Blob; memo: string }) => Promise<void> }) {
  const [ai, setAi] = useState<string>('ChatGPT');
  const [other, setOther] = useState('');
  const [memo, setMemo] = useState('');
  const [image, setImage] = useState<Blob | undefined>();
  const [info, setInfo] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const preview = useObjectUrl(image);
  const aiName = ai === 'その他' ? other.trim() : ai;
  return (
    <Modal title={`${where}の完成原稿を登録`} onClose={onClose}>
      <div className="field">
        <span className="field-label">絵（写真から選ぶ）</span>
        <input
          className="input file"
          type="file"
          accept="image/*"
          aria-label="完成原稿の絵"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            setErr('');
            setInfo('');
            if (!f) return setImage(undefined);
            if (f.size > MAX_IMAGE_BYTES) return setErr('画像が大きすぎます（20MBまで）。');
            if (!f.type.startsWith('image/')) return setErr('画像ファイルを選んでください。');
            setPreparing(true);
            try {
              const r = await shrinkImage(f);
              setImage(r.blob);
              setInfo(r.shrunk ? `縮めて保存します（${mb(f.size)} → ${mb(r.blob.size)}）` : `そのまま保存します（${mb(f.size)}）`);
            } finally {
              setPreparing(false);
            }
          }}
        />
        {preparing && <p className="muted small">絵を準備しています…</p>}
        {preview && <img className="fa-preview" src={preview} alt="選んだ絵" />}
        {info && <p className="muted small">{info}</p>}
      </div>
      <div className="field">
        <span className="field-label">どのAIで描いた？</span>
        <div className="ai-picks" role="radiogroup" aria-label="AI">
          {[...AI_LIST, 'その他'].map((a) => (
            <button key={a} type="button" role="radio" aria-checked={ai === a} className={ai === a ? 'pick on' : 'pick'} onClick={() => (setAi(a), setErr(''))}>
              {a}
            </button>
          ))}
        </div>
        {ai === 'その他' && <input className="input" value={other} onChange={(e) => setOther(e.target.value)} placeholder="AIの名前" aria-label="AIの名前" />}
      </div>
      <label className="field">
        <span className="field-label">ひとことメモ（任意）</span>
        <textarea className="input textarea" rows={2} value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="例：2回目・顔を直した版" />
      </label>
      {err && <p className="error small">{err}</p>}
      <div className="row-btns">
        <button className="btn" onClick={onClose}>
          やめる
        </button>
        <button
          className="btn primary"
          disabled={busy || preparing}
          onClick={async () => {
            if (!image) return setErr('絵を選んでください。');
            if (!aiName) return setErr('どのAIで描いたか選んでください。');
            setBusy(true);
            try {
              await onAdd({ ai: aiName, image, memo });
            } catch (e) {
              setErr(String((e as Error).message));
            } finally {
              setBusy(false);
            }
          }}
        >
          登録する
        </button>
      </div>
    </Modal>
  );
}

async function copy(text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast(done);
  } catch {
    toast('コピーできませんでした', 'error');
  }
}

/** 画像を iPhone では共有シート（写真に保存・ChatGPT に送る）、Mac ではダウンロード */
/** 何枚かの画像をまとめて「保存・送る」（iPhone は共有シート、それ以外は1枚ずつ保存） */
async function shareFiles(files: File[]) {
  if (!files.length) return;
  const nav = navigator as Navigator & { canShare?: (d: unknown) => boolean };
  if (nav.canShare?.({ files }) && /iPhone|iPad|iPod/.test(navigator.userAgent)) {
    try {
      await navigator.share({ files });
      return;
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
    }
  }
  for (const f of files) await shareImage(f, f.name);
}

async function shareImage(blob: Blob, filename: string) {
  const file = new File([blob], filename, { type: blob.type || 'image/png' });
  const nav = navigator as Navigator & { canShare?: (d: unknown) => boolean };
  if (nav.canShare?.({ files: [file] }) && /iPhone|iPad|iPod/.test(navigator.userAgent)) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

const extOf = (b: Blob) => (b.type.includes('jpeg') ? 'jpg' : b.type.includes('webp') ? 'webp' : 'png');

function DrawingKit(props: {
  episodeId: string;
  epNo: number;
  page: number;
  textname: string;
  nameImg: Proposal | null;
  guide: string;
  onGoText: () => void;
  onGoImage: () => void;
  onGoWork: () => void;
}) {
  const { epNo, page, textname, nameImg } = props;
  const img = nameImg?.image;
  const ins = pickInstructions(nameImg?.content ?? '', props.guide);
  const guide = ins.text;
  const url = useObjectUrl(img);
  // 今回の書き出しから外したもの（正式版はそのまま。画面を離れると元に戻る）
  const [offText, setOffText] = useState(false);
  const [offImg, setOffImg] = useState(false);
  const [offGuide, setOffGuide] = useState(false);
  const useGuide = !!guide && !offGuide;
  const useText = !!textname && !offText;
  const useImg = !!img && !offImg;
  const ready = [useText, useImg, useGuide].filter(Boolean).length;
  const refs = useAsync(() => listPageRefs(props.episodeId, page), [props.episodeId, page]);
  const refList = refs.data ?? [];
  const all = buildDrawingText(epNo, page, useGuide ? guide : '', useText ? textname : '', useImg, { textname: !!textname && offText, image: !!img && offImg }, refList);
  const sendAll = async () => {
    const files: File[] = [];
    if (useImg && img) {
      const b = imageBlob(img);
      files.push(new File([b], `第${epNo}話_${page}p_画像ネーム.${extOf(b)}`, { type: b.type || 'image/png' }));
    }
    refList.forEach((r, i) => {
      const b = imageBlob(r.image);
      files.push(new File([b], `参考${i + 1}_第${epNo}話_${page}p.${extOf(b)}`, { type: b.type || 'image/png' }));
    });
    await shareFiles(files);
  };
  return (
    <Card title="作画用に書き出す">
      <p className="muted small">清書を ChatGPT などに頼むときの3点です（{ready}/3 そろっています）。</p>
      <ol className="kit">
        <li className="kit-item">
          <div className="kit-head">
            <span className="kit-name">① テキストネーム</span>
            {!textname ? <span className="chip chip-none">なし</span> : offText ? <span className="chip chip-none">今回は外す</span> : <span className="chip chip-adopted">採用版</span>}
          </div>
          {textname && offText ? (
            <KitLeftOut what="テキストネーム" note="まとめてコピーする文章に入りません。吹き出しは空白で描くよう、一言添えます。" onBack={() => setOffText(false)} />
          ) : textname ? (
            <>
              <pre className="kit-text">{textname}</pre>
              <div className="row-btns">
                <button className="btn small" onClick={() => copy(textname, 'テキストネームをコピーしました')}>
                  コピー
                </button>
                <button className="btn small danger" aria-label="テキストネームを書き出しから削除" title="書き出しから削除" onClick={() => setOffText(true)}>
                  🗑
                </button>
              </div>
            </>
          ) : (
            <p className="small muted">
              このページのテキストネームの正式版がありません。<button className="link-btn" onClick={props.onGoText}>テキストネームの画面へ</button>
            </p>
          )}
        </li>
        <li className="kit-item">
          <div className="kit-head">
            <span className="kit-name">② 画像ネームの画像</span>
            {!img ? <span className="chip chip-none">なし</span> : offImg ? <span className="chip chip-none">今回は外す</span> : <span className="chip chip-adopted">採用版</span>}
          </div>
          {img && offImg ? (
            <KitLeftOut what="画像ネームの画像" note="ChatGPT には画像を添付しません。コマ割りや構図はテキストネームから決めるよう、一言添えます。" onBack={() => setOffImg(false)} />
          ) : img && url ? (
            <>
              <img className="kit-img" src={url} alt="画像ネームの画像" />
              <div className="row-btns">
                <button className="btn small" onClick={() => shareImage(imageBlob(img), `第${epNo}話_${page}p_画像ネーム.${extOf(imageBlob(img))}`)}>
                  画像を保存・送る
                </button>
                <button className="btn small danger" aria-label="画像ネームの画像を書き出しから削除" title="書き出しから削除" onClick={() => setOffImg(true)}>
                  🗑
                </button>
              </div>
            </>
          ) : (
            <p className="small muted">
              {nameImg ? '採用した画像ネームに画像が付いていません。' : 'このページで採用した画像ネームがありません。'}画像付きの案を採用すると、ここに出ます。
              <button className="link-btn" onClick={props.onGoImage}>画像ネームの画面へ</button>
            </p>
          )}
        </li>
        <li className="kit-item">
          <div className="kit-head">
            <span className="kit-name">③ AIへの指示文</span>
            {guide && offGuide ? <span className="chip chip-none">今回は外す</span> : ins.from === 'page' ? <span className="chip chip-adopted">画像ネームの文</span> : ins.from === 'work' ? <span className="chip chip-considering">作品の作画指示文</span> : <span className="chip chip-considering">標準の作画指示文</span>}
          </div>
          {guide && offGuide ? (
            <KitLeftOut what="AIへの指示文" note="まとめてコピーする文章に入りません。指示文はご自分で書いて ChatGPT に送ってください。" onBack={() => setOffGuide(false)} />
          ) : guide ? (
            <>
              <pre className="kit-text">{guide}</pre>
              {ins.skippedNamePrompt && (
                <p className="small muted">このページの画像ネームの文章は「画像ネームを作るためのプロンプト」なので、作画には使いません（使うと、完成原稿ではなく画像ネームがもう一度描かれてしまいます）。</p>
              )}
              {ins.from === 'work' && <p className="small muted">作品の作画指示文を出しています。ページごとの補助情報シートは入っていません。</p>}
              {ins.from === 'standard' && (
                <p className="small muted">
                  アプリの標準の作画指示文を出しています。作品ごとに変えるときは<button className="link-btn" onClick={props.onGoWork}>作品の画面の作画指示文</button>に書いてください。
                </p>
              )}
              <div className="row-btns">
                <button className="btn small" onClick={() => copy(guide, 'AIへの指示文をコピーしました')}>
                  コピー
                </button>
                <button className="btn small danger" aria-label="AIへの指示文を書き出しから削除" title="書き出しから削除" onClick={() => setOffGuide(true)}>
                  🗑
                </button>
              </div>
            </>
          ) : (
            <p className="small muted">
              AIへの指示文がありません。画像ネームを登録するとき、MANGA BLOCKINGの「ChatGPTに貼る文章」を本文に貼ってください。
              <button className="link-btn" onClick={props.onGoImage}>画像ネームの画面へ</button>
            </p>
          )}
        </li>
        <li className="kit-item">
          <div className="kit-head">
            <span className="kit-name">④ 参考画像（このページ用）</span>
            <span className={refList.length ? 'chip chip-adopted' : 'chip chip-none'}>{refList.length ? `${refList.length}枚` : 'なし'}</span>
          </div>
          <p className="small muted">図解・資料・小物の写真など、正確に描いてほしいものを入れます（{MAX_PAGE_REFS}枚まで）。メモは、まとめてコピーする文章に入ります。</p>
          <PageRefList refs={refList} onChanged={refs.reload} />
          <PageRefAdd episodeId={props.episodeId} page={page} count={refList.length} onAdded={refs.reload} />
        </li>
      </ol>
      {(useImg || refList.length > 0) && (
        <button className="btn wide" onClick={sendAll}>
          🖼 画像をまとめて保存・送る（{[useImg && '画像ネーム', refList.length > 0 && `参考画像${refList.length}枚`].filter(Boolean).join('＋')}）
        </button>
      )}
      <button className="btn primary wide" disabled={!all} onClick={() => copy(all, '文章をまとめてコピーしました。画像と一緒に ChatGPT に送ってください')}>
        📋 文章をまとめてコピー（①＋③）
      </button>
      <p className="muted small">
        {useImg || refList.length ? `ChatGPT には、まとめてコピーした文章を貼り、${[useImg && '②の画像', refList.length > 0 && '④の参考画像'].filter(Boolean).join('と')}を添付して送ります。` : 'ChatGPT には、まとめてコピーした文章を貼って送ります。'}
        キャラの設定画も一緒に添付すると、絵が安定します。
      </p>
    </Card>
  );
}

/** 作画用の書き出しから外したもの（正式版は消えない。「戻す」で元どおり） */
function KitLeftOut({ what, note, onBack }: { what: string; note: string; onBack: () => void }) {
  return (
    <div className="kit-left">
      <p className="small">今回の書き出しから「{what}」を外しました。{note}</p>
      <p className="muted small">採用した正式版は消えていません。画面を離れると元に戻ります。</p>
      <button className="btn small" onClick={onBack}>
        ↩ 書き出しに戻す
      </button>
    </div>
  );
}

/** ④ 参考画像の一覧：メモの書き換えと削除 */
function PageRefList({ refs, onChanged }: { refs: PageRef[]; onChanged: () => void }) {
  const [deleting, setDeleting] = useState<PageRef | null>(null);
  if (!refs.length) return null;
  return (
    <>
      <ul className="ref-list">
        {refs.map((r, i) => (
          <li key={r.id} className="ref-item">
            <RefThumb r={r} label={`参考${i + 1}`} />
            <div className="ref-body">
              <span className="small" style={{ fontWeight: 800 }}>参考{i + 1}</span>
              <input
                className="input"
                defaultValue={r.memo}
                placeholder="メモ（例：3段目の図はこのとおりに）"
                aria-label={`参考${i + 1}のメモ`}
                onBlur={async (e) => {
                  if (e.target.value.trim() === r.memo) return;
                  try {
                    await updatePageRefMemo(r.id, e.target.value);
                    onChanged();
                  } catch (err) {
                    toast(String((err as Error).message), 'error');
                  }
                }}
              />
              <button className="btn small danger" aria-label={`参考${i + 1}を削除`} onClick={() => setDeleting(r)}>
                🗑 削除
              </button>
            </div>
          </li>
        ))}
      </ul>
      {deleting && (
        <Confirm
          title="この参考画像を削除しますか？"
          message="このページの参考画像から消えます。元に戻せません。"
          okLabel="削除する"
          danger
          onClose={() => setDeleting(null)}
          onOk={async () => {
            try {
              await deletePageRef(deleting.id);
              toast('参考画像を削除しました');
              onChanged();
            } catch (e) {
              toast(String((e as Error).message), 'error');
            } finally {
              setDeleting(null);
            }
          }}
        />
      )}
    </>
  );
}

function RefThumb({ r, label }: { r: PageRef; label: string }) {
  const url = useObjectUrl(r.image);
  return url ? <img className="ref-thumb" src={url} alt={label} /> : <div className="ref-thumb muted small">読めません</div>;
}

/** ④ 参考画像を足す（何枚かまとめて選べる。大きい画像は縮める） */
function PageRefAdd({ episodeId, page, count, onAdded }: { episodeId: string; page: number; count: number; onAdded: () => void }) {
  const [busy, setBusy] = useState(false);
  const left = MAX_PAGE_REFS - count;
  if (left <= 0) return <p className="muted small">{MAX_PAGE_REFS}枚までです。新しく足すときは、いらない画像を削除してください。</p>;
  return (
    <label className={busy ? 'btn small disabled' : 'btn small'}>
      {busy ? '登録しています…' : '＋ 参考画像を追加'}
      <input
        type="file"
        accept="image/*"
        multiple
        hidden
        disabled={busy}
        onChange={async (e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (!files.length) return;
          setBusy(true);
          let added = 0;
          try {
            for (const f of files.slice(0, left)) {
              const { blob } = await shrinkImage(f);
              await addPageRef(episodeId, page, blob);
              added++;
            }
            toast(files.length > left ? `${added}枚を追加しました（${MAX_PAGE_REFS}枚までなので、残りは入れていません）` : `${added}枚を追加しました`);
          } catch (err) {
            toast(String((err as Error).message), 'error');
          } finally {
            setBusy(false);
            onAdded();
          }
        }}
      />
    </label>
  );
}
